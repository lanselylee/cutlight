"""风格参考: learn an editing style from a video the person likes, as a style card, without keeping its content.

    python3 -m api.style_ref <video> [--cards DIR] [--keep]

What is learned, and how:
  - 剪辑节奏: cuts are found on a tiny grey copy (10 frames a second, 64×36): a frame that differs a lot from the one
    before, and more than its neighbours do, is a cut. Shot lengths give the average, and a 16-bar profile over the video.
    When the video has a beat, the share of cuts within 0.1 s of one is how much it cuts on the beat.
  - 转场: around each cut, a frame much brighter than both sides is a white flash; a change spread over 0.4 s or more
    (each step moderate, start and end very different) is a dissolve; the rest are hard cuts.
  - 调色: pixels from a dozen frames give the colour profile (Lab statistics, the same one ai_video_editor.color_grade
    matches footage to) and five palette colours.
  - 字幕样式: four frames go to Gemini (when GEMINI_API_KEY is set), which describes the captions; the nearest of the
    editor's caption styles is picked, with the size and height on screen.
  - 音乐氛围: tempo, loudness, brightness and how busy the music is. The original music is never used: the same
    measures are taken of every track in asset_library/music (cached), and the closest ones are suggested.

The card (card.json, a thumbnail and the colour profile) goes in its own folder under the cards folder. The uploaded
video is deleted afterwards unless the person asks to keep it.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Callable

import numpy as np

REPO = Path(__file__).resolve().parent.parent
LIBRARY = REPO / "asset_library" / "music"
STYLES_FILE = REPO / "effects" / "subtitle-styles.json"
FEATURE_CACHE = Path.home() / ".cache" / "aicut" / "music-features.json"
FPS = 10
W, H = 64, 36
SR = 22050
STEPS = ["cuts", "transitions", "captions", "grade", "music", "match"]

Progress = Callable[[str], None]


# ---------------------------------------------------------------- media helpers

def duration_of(video: Path) -> float:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)],
                       capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def grey_frames(video: Path) -> np.ndarray:
    """(n, H, W) float32 luma, FPS frames a second."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(video), "-vf", f"fps={FPS},scale={W}:{H},format=gray",
                        "-f", "rawvideo", "-"], capture_output=True, check=True)
    a = np.frombuffer(r.stdout, dtype=np.uint8)
    return a[: a.size // (W * H) * (W * H)].reshape(-1, H, W).astype(np.float32)


def rgb_frames(video: Path, times: list[float], width: int = 160) -> list[np.ndarray]:
    out = []
    for t in times:
        r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1",
                            "-vf", f"scale={width}:-2", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True)
        if not r.stdout:
            continue
        h = len(r.stdout) // (width * 3)
        out.append(np.frombuffer(r.stdout[: h * width * 3], dtype=np.uint8).reshape(h, width, 3))
    return out


def mono(path: Path, start: float = 0.0, seconds: float | None = None) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-ss", f"{start:.2f}", "-i", str(path)]
    if seconds:
        cmd += ["-t", f"{seconds:.2f}"]
    r = subprocess.run(cmd + ["-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True)
    return np.frombuffer(r.stdout, dtype=np.float32)


# ---------------------------------------------------------------- cuts and transitions

def find_cuts(g: np.ndarray) -> tuple[list[dict], np.ndarray]:
    """Cuts as {i, kind} (frame index where the new shot starts), and the frame-to-frame change."""
    if len(g) < 3:
        return [], np.zeros(len(g))
    d = np.concatenate([[0.0], np.abs(np.diff(g, axis=0)).mean(axis=(1, 2))])
    med = float(np.median(d[1:])) + 1e-3
    luma = g.mean(axis=(1, 2))
    cuts: list[dict] = []
    hard = max(18.0, med * 4)
    i = 1
    while i < len(d):
        lo, hi = max(1, i - 2), min(len(d), i + 3)
        if d[i] >= hard and d[i] == d[lo:hi].max():
            # a white flash: brighter than a little before and after
            near = luma[max(0, i - 2): i + 3]
            before, after = luma[max(0, i - 5): max(1, i - 2)], luma[i + 3: i + 6]
            side = max(before.mean() if before.size else 0, after.mean() if after.size else 0)
            kind = "flash" if near.max() > 200 and near.max() - side > 40 else "hard"
            cuts.append({"i": i, "kind": kind})
            i += 3  # shots are at least 0.3 s
            continue
        i += 1
    # dissolves: a run of moderate change, no hard cut inside, start and end frames very different
    soft = max(4.0, med * 2)
    taken = {c["i"] for c in cuts}
    i = 1
    while i < len(d):
        if soft <= d[i] < hard:
            j = i
            while j + 1 < len(d) and soft <= d[j + 1] < hard:
                j += 1
            if j - i + 1 >= 4 and not any(i - 3 <= t <= j + 3 for t in taken):
                if np.abs(g[j] - g[max(0, i - 1)]).mean() > 25:
                    cuts.append({"i": (i + j) // 2, "kind": "dissolve"})
            i = j + 1
            continue
        i += 1
    cuts.sort(key=lambda c: c["i"])
    return cuts, d


def rhythm_of(cuts: list[dict], n: int, beats: np.ndarray) -> dict:
    edges = [0] + [c["i"] for c in cuts] + [n]
    shots = np.diff(edges) / FPS
    shots = shots[shots > 0]
    if shots.size == 0:
        shots = np.array([n / FPS])
    # 16 bars: the average shot length in each sixteenth of the video (shorter = faster)
    starts = np.array(edges[:-1]) / FPS
    total = n / FPS
    bars = []
    for k in range(16):
        a, b = total * k / 16, total * (k + 1) / 16
        inside = shots[(starts[: len(shots)] >= a) & (starts[: len(shots)] < b)]
        bars.append(float(inside.mean()) if inside.size else float(shots.mean()))
    third = max(1, len(shots) // 3)
    early, middle, late = shots[:third].mean(), shots[third: 2 * third].mean() if len(shots) > 2 else shots.mean(), shots[2 * third:].mean()
    if early < middle * 0.75:
        shape = "开头快、中段放慢"
    elif late < middle * 0.75:
        shape = "越到后面越快"
    elif early > middle * 1.3:
        shape = "开头慢慢铺垫，之后加快"
    else:
        shape = "节奏均匀"
    onbeat = None
    cut_t = np.array([c["i"] / FPS for c in cuts])
    if beats.size >= 8 and cut_t.size:
        onbeat = float(np.mean([np.min(np.abs(beats - t)) <= 0.1 for t in cut_t]))
    return {"shots": int(len(shots)), "avg": round(float(shots.mean()), 2), "median": round(float(np.median(shots)), 2),
            "p90": round(float(np.percentile(shots, 90)), 2), "bars": [round(b, 2) for b in bars], "shape": shape,
            "onbeat": None if onbeat is None else round(onbeat, 2)}


def transitions_of(cuts: list[dict]) -> dict:
    n = max(1, len(cuts))
    count = {k: sum(c["kind"] == k for c in cuts) for k in ("hard", "dissolve", "flash")}
    return {k: round(v / n, 2) for k, v in count.items()} | {"count": len(cuts)}


# ---------------------------------------------------------------- colour

def grade_of(frames: list[np.ndarray]) -> dict:
    from ai_video_editor.color_grade import _profile_from_pixels, rgb_to_lab

    px = np.concatenate([f.reshape(-1, 3) for f in frames]).astype(np.float64) / 255.0
    profile = _profile_from_pixels(px)
    # five palette colours: k-means on a sample, ordered light to dark
    rng = np.random.default_rng(0)
    s = px[rng.choice(len(px), min(len(px), 6000), replace=False)]
    lab = rgb_to_lab(s)
    centers = lab[rng.choice(len(lab), 5, replace=False)]
    for _ in range(12):
        lab_d = ((lab[:, None, :] - centers[None]) ** 2).sum(-1)
        own = lab_d.argmin(1)
        centers = np.array([lab[own == k].mean(0) if np.any(own == k) else centers[k] for k in range(5)])
    rgb = [s[own == k].mean(0) if np.any(own == k) else np.zeros(3) for k in range(5)]
    order = np.argsort([-c[0] for c in centers])
    palette = ["#%02x%02x%02x" % tuple(int(round(v * 255)) for v in rgb[k]) for k in order]
    words = []
    if profile["b_mean"] > 8:
        words.append("暖调")
    elif profile["b_mean"] < 0:
        words.append("冷调")
    chroma = float(np.hypot(profile["a_std"], profile["b_std"]))
    if chroma >= 20:
        words.append("色彩浓")
    elif chroma <= 10:
        words.append("色彩淡")
    if profile["l_std"] >= 28:
        words.append("高对比")
    elif profile["l_std"] <= 18:
        words.append("低对比")
    if profile["l_mean"] >= 60:
        words.append("明亮")
    elif profile["l_mean"] <= 35:
        words.append("偏暗")
    return {"palette": palette, "words": words or ["自然"], "profile": profile}


# ---------------------------------------------------------------- captions (Gemini)

CAPTION_PROMPT = """这几张图来自同一个短视频。请只描述画面里“字幕”（说话内容的文字，不是招牌、片头大标题或贴纸）的样式。
只返回一个 JSON 对象，不要别的文字：
{"has_captions": true/false,
 "fill": "#rrggbb 文字颜色",
 "stroke": "#rrggbb 描边颜色，没有描边就 null",
 "plate": "#rrggbb 文字后面的底色块，没有就 null",
 "font": "圆体 / 黑体 / 宋体衬线 / 手写 / 可爱卡通 之一",
 "center_y": 字幕中心在画面高度的位置，0 顶部 1 底部,
 "height": 一行字的高度占画面高度的比例,
 "motion": "静止 / 淡入 / 弹入 / 打字机 / 看不出 之一"}"""


def hex_rgb(h: str | None) -> np.ndarray | None:
    if not h or not re.fullmatch(r"#?[0-9a-fA-F]{6}", h.strip()):
        return None
    h = h.strip().lstrip("#")
    return np.array([int(h[i: i + 2], 16) for i in (0, 2, 4)], dtype=float)


def nearest_style(c: dict) -> str:
    """The editor's caption style closest to what was described."""
    styles = json.loads(STYLES_FILE.read_text(encoding="utf-8"))
    fill, stroke, plate = hex_rgb(c.get("fill")), hex_rgb(c.get("stroke")), hex_rgb(c.get("plate"))
    font = str(c.get("font") or "")

    def cost(s: dict) -> float:
        x = 0.0
        if fill is not None:
            x += np.linalg.norm(fill - hex_rgb(s["fill"])) / 441
        for mine, theirs in ((stroke, s.get("stroke")), (plate, s.get("plate"))):
            t = hex_rgb(theirs)
            if (mine is None) != (t is None):
                x += 0.8
            elif mine is not None:
                x += np.linalg.norm(mine - t) / 441
        x += 0.3 * (("衬线" in font) != (s["key"] == "serif")) + 0.3 * (("手写" in font) != (s["key"] == "diary"))
        return x

    return min(styles, key=cost)["key"]


def captions_of(video: Path, dur: float, env: dict) -> dict | None:
    key = env.get("GEMINI_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if not key:
        return {"error": "没有 GEMINI_API_KEY，读不了字幕样式"}
    from google import genai
    from google.genai import types

    parts = []
    for t in (0.25, 0.4, 0.6, 0.75):
        r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{dur * t:.2f}", "-i", str(video), "-frames:v", "1",
                            "-vf", "scale=720:-2", "-f", "image2", "-c:v", "mjpeg", "-"], capture_output=True)
        if r.stdout:
            parts.append(types.Part.from_bytes(data=r.stdout, mime_type="image/jpeg"))
    client = genai.Client(api_key=key, http_options=types.HttpOptions(timeout=30_000))  # ms; a slow answer must not hold the card
    for model in ("gemini-flash-latest", "gemini-flash-lite-latest"):
        try:
            text = client.models.generate_content(model=model, contents=[*parts, CAPTION_PROMPT]).text or ""
            c = json.loads(re.search(r"\{.*\}", text, re.S).group(0))
            break
        except Exception:
            continue
    else:
        return {"error": "字幕样式没读出来"}
    if not c.get("has_captions"):
        return None
    y = float(min(0.92, max(0.55, float(c.get("center_y") or 0.87))))
    size = int(min(80, max(36, round(float(c.get("height") or 0.05) * 1080))))
    return {"style": nearest_style(c), "y": round(y, 2), "size": size, "fill": c.get("fill"), "stroke": c.get("stroke"),
            "plate": c.get("plate"), "font": c.get("font"), "motion": c.get("motion")}


# ---------------------------------------------------------------- music

def music_features(y: np.ndarray) -> dict | None:
    """Tempo, loudness, brightness and busyness of a stretch of audio; None when it is (nearly) silent."""
    import librosa

    if y.size < SR * 3:
        return None
    rms = float(np.sqrt(np.mean(y ** 2)))
    if rms < 0.005:
        return None
    onset = librosa.onset.onset_strength(y=y, sr=SR)
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset, sr=SR, units="time")
    bpm = float(np.asarray(tempo).reshape(-1)[0]) if np.asarray(tempo).size else 0.0
    centroid = float(librosa.feature.spectral_centroid(y=y[: SR * 60], sr=SR).mean())
    peaks = librosa.onset.onset_detect(onset_envelope=onset, sr=SR, units="time")
    return {"bpm": round(bpm, 1), "db": round(20 * np.log10(rms), 1), "bright": round(centroid, 0),
            "busy": round(len(peaks) / (y.size / SR), 2), "beats": [round(float(b), 3) for b in beats]}


def mood_of(m: dict) -> str:
    if m["bpm"] < 85 and m["busy"] < 2.5:
        return "舒缓"
    if m["bpm"] >= 120 or m["busy"] >= 4.5:
        return "欢快"
    return "轻快"


def library_features() -> dict[str, dict]:
    """Measures of every library track, cached by file size and time."""
    cache = json.loads(FEATURE_CACHE.read_text(encoding="utf-8")) if FEATURE_CACHE.is_file() else {}
    out, changed = {}, False
    for f in sorted(LIBRARY.glob("*.mp3")):
        stamp = f"{f.stat().st_size}:{int(f.stat().st_mtime)}"
        hit = cache.get(f.stem)
        if not hit or hit.get("stamp") != stamp:
            dur = duration_of(f)
            m = music_features(mono(f, start=max(0.0, dur / 2 - 30), seconds=60))
            hit = {"stamp": stamp, **({k: v for k, v in m.items() if k != "beats"} if m else {})}
            cache[f.stem], changed = hit, True
        if "artist" not in hit:
            hit["artist"], changed = tags_of(f).get("artist", ""), True
        if "bpm" in hit:
            out[f.stem] = hit
    if changed:
        FEATURE_CACHE.parent.mkdir(parents=True, exist_ok=True)
        FEATURE_CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


def tags_of(f: Path) -> dict:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format_tags", "-of", "json", str(f)], capture_output=True, text=True)
    try:
        return {k.lower(): v for k, v in json.loads(r.stdout)["format"].get("tags", {}).items()}
    except (json.JSONDecodeError, KeyError):
        return {}


def credit_of(track: str) -> str | None:
    """The attribution line a CC BY track needs under the video; None when the file does not say who made it."""
    f = LIBRARY / f"{track}.mp3"
    t = tags_of(f) if f.is_file() else {}
    if t.get("artist") == "Kevin MacLeod":
        return (f'"{t.get("title", track)}" Kevin MacLeod (incompetech.com)\n'
                "Licensed under Creative Commons: By Attribution 4.0 License\nhttp://creativecommons.org/licenses/by/4.0/")
    return None


def match_tracks(m: dict, lib: dict[str, dict], n: int = 3) -> list[dict]:
    def dist(t: dict) -> float:
        bpm = min(abs(np.log2(t["bpm"] / m["bpm"]) - k) for k in (-1, 0, 1)) if t["bpm"] and m["bpm"] else 1  # half/double time count
        return (bpm / 0.15) ** 2 + ((t["db"] - m["db"]) / 8) ** 2 + ((t["bright"] - m["bright"]) / 1200) ** 2 + ((t["busy"] - m["busy"]) / 2) ** 2

    ranked = sorted(lib.items(), key=lambda kv: dist(kv[1]))[:n]
    return [{"track": k, "similar": round(float(np.exp(-dist(v) / 6)), 2), "bpm": v["bpm"], "artist": v.get("artist", "")} for k, v in ranked]


# ---------------------------------------------------------------- the card

def analyze(video: Path, cards: Path, env: dict | None = None, keep: bool = False, progress: Progress = lambda s: None,
            name: str | None = None) -> dict:
    env = env or {}
    cid = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    folder = cards / cid
    folder.mkdir(parents=True, exist_ok=True)
    dur = duration_of(video)

    progress("cuts")
    g = grey_frames(video)
    audio = mono(video)
    music = music_features(audio)
    beats = np.array(music["beats"]) if music else np.array([])
    cuts, _ = find_cuts(g)
    rhythm = rhythm_of(cuts, len(g), beats)

    progress("transitions")
    transitions = transitions_of(cuts)

    progress("captions")
    try:
        captions = captions_of(video, dur, env)
    except Exception as e:  # a network or quota problem must not lose the rest of the card
        captions = {"error": str(e)[-200:]}

    progress("grade")
    times = [dur * (k + 0.5) / 12 for k in range(12)]
    frames = rgb_frames(video, times)
    grade = grade_of(frames) if frames else None
    if grade:
        (folder / "profile.json").write_text(json.dumps({**grade["profile"], "name": cid}, indent=1), encoding="utf-8")
    thumb = rgb_frames(video, [dur * 0.3], width=320)
    if thumb:
        from PIL import Image
        Image.fromarray(thumb[0]).save(folder / "thumb.jpg", quality=82)

    progress("music")
    mood = None
    if music:
        mood = {"bpm": music["bpm"], "mood": mood_of(music), "db": music["db"], "bright": music["bright"], "busy": music["busy"]}

    progress("match")
    matches = match_tracks(music, library_features()) if music else []

    card = {"id": cid, "name": name or video.stem, "created": time.time(), "duration": round(dur, 2),
            "rhythm": rhythm, "transitions": transitions, "captions": captions,
            "grade": {k: v for k, v in grade.items() if k != "profile"} if grade else None,
            "music": mood, "matches": matches, "thumb": "thumb.jpg" if thumb else None,
            "kept": str(video) if keep else None}
    (folder / "card.json").write_text(json.dumps(card, ensure_ascii=False, indent=1), encoding="utf-8")
    if keep:
        shutil.copy2(video, folder / ("reference" + video.suffix.lower()))
        card["kept"] = "reference" + video.suffix.lower()
        (folder / "card.json").write_text(json.dumps(card, ensure_ascii=False, indent=1), encoding="utf-8")
    return card


def list_cards(cards: Path) -> list[dict]:
    out = []
    for f in sorted(cards.glob("*/card.json"), reverse=True):
        try:
            out.append(json.loads(f.read_text(encoding="utf-8")))
        except json.JSONDecodeError:
            continue
    return out


# ---------------------------------------------------------------- applying the colour

def grade_lut(card_dir: Path, footage: list[Path], out: Path, strength: float) -> dict:
    """A .cube that moves the project's footage toward the card's colours, plus a CSS filter that looks roughly
    like it for the preview (the export uses the LUT)."""
    from ai_video_editor.color_grade import _profile_from_pixels, _sample_pixels, build_match_lut, write_cube_lut

    target = json.loads((card_dir / "profile.json").read_text(encoding="utf-8"))
    px = np.concatenate([_sample_pixels(v, 4) for v in footage])
    source = _profile_from_pixels(px)
    k = max(0.0, min(1.0, strength))
    lut = build_match_lut(source, target, size=33, strength=k)
    write_cube_lut(lut, out, title="cutlight_style")
    contrast = 1 + (min(1.4, max(0.7, target["l_std"] / source["l_std"])) - 1) * k
    bright = 1 + max(-0.25, min(0.25, (target["l_mean"] - source["l_mean"]) / 100)) * k
    sat = 1 + (min(1.6, max(0.5, np.hypot(target["a_std"], target["b_std"]) / max(1e-3, np.hypot(source["a_std"], source["b_std"])))) - 1) * k
    warm = (target["b_mean"] - source["b_mean"]) * k
    css = f"brightness({bright:.3f}) contrast({contrast:.3f}) saturate({sat:.3f})"
    if warm > 1:
        css += f" sepia({min(0.35, warm / 40):.3f})"
    elif warm < -1:
        css += f" hue-rotate({max(-12, warm / 2):.1f}deg)"
    return {"css": css}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("video", type=Path)
    ap.add_argument("--cards", type=Path, default=Path.home() / "Movies" / "OpenFilm" / "StyleCards")
    ap.add_argument("--keep", action="store_true")
    a = ap.parse_args()
    card = analyze(a.video, a.cards, keep=a.keep, progress=lambda s: print("…", s))
    print(json.dumps(card, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
