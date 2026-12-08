"""Export a film.html to an mp4.

Media goes through ffmpeg, pages through Chrome, and only what each needs:
  1. every video clip is cut out of its file once (hardware encode, cached by what it plays), the main track's
     pieces and black gaps are joined without re-encoding;
  2. every page clip (titles, stickers) is opened in Chrome (Playwright) and drawn frame by frame with
     window.film.frame(t), capturing only the area the page says it draws in (`film.box`), with transparency;
  3. one ffmpeg pass lays the pages and other pictures over the main track (first section on top) and the sound mix
     under it, levelled to -14 LUFS with true peak under -1 dB.

    python3 -m api.export <project> [-o out.mp4] [--range 10 25] [--preview]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from urllib.parse import quote

try:
    from api import film as F
except ImportError:
    import film as F  # type: ignore

FPS = 30
TARGET_LUFS = -14.0
EDGE_FADE = 0.03  # seconds of fade at every sound edge, so cuts do not click
CACHE = ".film/aicut-render"
GRADE_LUT = ".film/aicut-grade.cube"  # written by the editor's 风格参考 panel


@dataclass
class Piece:
    """A clip as it shows in the exported window: film time [at, at+len), file time from tin, at speed."""
    clip: F.Clip
    track: int
    at: float
    len: float
    tin: float


def window(f: F.Film, d: dict[str, float], t0: float, t1: float) -> list[Piece]:
    out = []
    for ti, c in f.clips():
        if "hidden" in f.sections[ti].attrs:
            continue
        L = c.length(d)
        a, b = max(c.at, t0), min(c.at + L, t1)
        if b - a < 1 / FPS / 2:
            continue
        out.append(Piece(c, ti, a - t0, b - a, c.tin + (a - c.at) * c.speed))
    return out


def run(cmd: list[str]) -> None:
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"{' '.join(cmd[:6])}…\n{r.stderr[-1500:]}")


def frames(x: float) -> int:
    return max(1, round(x * FPS))


# ---------------------------------------------------------------- pictures

class Out:
    def __init__(self, w: int, h: int, preview: bool):
        self.w, self.h = w, h
        self.preview = preview
        mp = w * h / 1e6
        if preview:
            self.venc = ["-c:v", "h264_videotoolbox", "-b:v", f"{max(4, int(mp * 5))}M", "-profile:v", "high"]
            self.mezz = self.venc
        else:
            self.venc = ["-c:v", "hevc_videotoolbox", "-b:v", f"{max(10, int(mp * 5.5))}M", "-tag:v", "hvc1"]
            self.mezz = ["-c:v", "hevc_videotoolbox", "-b:v", f"{max(20, int(mp * 10))}M", "-tag:v", "hvc1"]


def fit_filter(c: F.Clip, o: Out) -> str:
    style = c.attrs.get("style") or ""
    cover = "object-fit: cover" in style or "object-fit:cover" in style
    if cover:
        return f"scale={o.w}:{o.h}:force_original_aspect_ratio=increase:flags=lanczos,crop={o.w}:{o.h}"
    return (f"scale={o.w}:{o.h}:force_original_aspect_ratio=decrease:flags=lanczos,"
            f"pad={o.w}:{o.h}:(ow-iw)/2:(oh-ih)/2:color=black")


def segment(project: Path, p: Piece, o: Out) -> Path:
    """The picture of one piece, at the output size and frame rate, no sound. Cached by everything it depends on."""
    c = p.clip
    n = frames(p.len)
    lut = project / GRADE_LUT  # 风格参考's colour, when the person turned it on
    grade = f",lut3d=file='{lut}'" if lut.is_file() else ""
    key = json.dumps([c.src, round(p.tin, 4), n, c.speed, c.attrs.get("style"), o.w, o.h, o.preview, c.tag,
                      lut.stat().st_mtime if grade else None])
    out = project / CACHE / "seg" / (hashlib.sha1(key.encode()).hexdigest()[:16] + ".mp4")
    if out.is_file():
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    src = str(project / c.src)
    tmp = out.with_suffix(".part.mp4")
    if c.tag == "img":
        cmd = ["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", src, "-t", f"{n / FPS:.4f}",
               "-vf", f"{fit_filter(c, o)}{grade},fps={FPS},format=yuv420p,setsar=1", "-frames:v", str(n), "-an", *o.mezz, str(tmp)]
    else:
        span = n / FPS * c.speed + 0.5
        cmd = ["ffmpeg", "-v", "error", "-y", "-hwaccel", "videotoolbox", "-ss", f"{p.tin:.4f}", "-t", f"{span:.4f}", "-i", src,
               "-vf", f"setpts=(PTS-STARTPTS)/{c.speed},{fit_filter(c, o)}{grade},fps={FPS},format=yuv420p,setsar=1",
               "-frames:v", str(n), "-an", *o.mezz, "-g", str(FPS), str(tmp)]
    run(cmd)
    os.replace(tmp, out)
    return out


def black(project: Path, seconds: float, o: Out) -> Path:
    n = frames(seconds)
    out = project / CACHE / "seg" / f"black-{o.w}x{o.h}-{n}-{int(o.preview)}.mp4"
    if not out.is_file():
        out.parent.mkdir(parents=True, exist_ok=True)
        run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=black:s={o.w}x{o.h}:r={FPS}", "-frames:v", str(n),
             "-vf", "format=yuv420p,setsar=1", *o.mezz, "-g", str(FPS), str(out.with_suffix(".part.mp4"))])
        os.replace(out.with_suffix(".part.mp4"), out)
    return out


def base_track(project: Path, pieces: list[Piece], total: float, o: Out, work: Path, step: Callable[[str, float], None]) -> Path:
    """The main track end to end, gaps black, joined without re-encoding."""
    parts, t = [], 0
    for i, p in enumerate(sorted(pieces, key=lambda p: p.at)):
        start = frames(p.at) if p.at > 0 else 0
        if start > t:
            parts.append(black(project, (start - t) / FPS, o))
            t = start
        n = frames(p.len)
        parts.append(segment(project, Piece(p.clip, p.track, t / FPS, n / FPS, p.tin), o))
        t += n
        step("cutting the pictures", (i + 1) / len(pieces))
    if frames(total) > t:
        parts.append(black(project, (frames(total) - t) / FPS, o))
    lst = work / "base.txt"
    lst.write_text("".join(f"file '{p}'\n" for p in parts))
    out = work / "base.mp4"
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(out)])
    return out


# ---------------------------------------------------------------- pages

def serve(project: Path):
    """The project over http on a free local port, quietly, for as long as the pages are drawn."""
    import functools
    import threading
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *a):  # noqa: D401
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(project)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def rgba(png: Path) -> None:
    """Chrome saves a frame with no colour in it (a page still fully transparent, or only white) as grey+alpha. The
    overlay then reads every later, coloured frame of that page in the grey layout — the picture turns grey and its
    rows double up — so every frame is made 8-bit RGBA, all alike."""
    from PIL import Image
    with Image.open(png) as im:
        if im.mode == "RGBA":
            return
        im = im.convert("RGBA")
    im.save(png)


def page_frames(project: Path, pieces: list[Piece], f: F.Film, o: Out, work: Path, step: Callable[[str, float], None]) -> list[tuple[Piece, Path, int, int]]:
    """Each page piece drawn to a PNG sequence of the area it draws in: (piece, folder, x, y) in output pixels."""
    from playwright.sync_api import sync_playwright

    if not pieces:
        return []
    out = []
    k = o.w / f.width  # output pixels per stage pixel
    total = sum(frames(p.len) for p in pieces)
    done = 0
    server = serve(project)
    root = f"http://127.0.0.1:{server.server_address[1]}/"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--force-color-profile=srgb", "--disable-gpu-vsync"])
        ctx = browser.new_context(viewport={"width": f.width, "height": f.height}, device_scale_factor=k)
        ctx.add_init_script("window.filmHost = {version: '0.1', name: 'aicut-export'};")
        for i, p in enumerate(pieces):
            page = ctx.new_page()
            page.goto(root + quote(p.clip.src))  # over http: Chrome will not load a page's fonts from file://
            page.wait_for_function("() => window.film !== undefined", timeout=15000)
            page.evaluate("async () => { const r = window.film.ready; await (typeof r === 'function' ? r() : r); }")
            page.evaluate("c => { window.film.clip = c; }", {"from": p.clip.tin, "to": p.clip.tout})  # its stretch of the page's clock
            box = page.evaluate("() => window.film.box || null") or [0, 0, f.width, f.height]
            opaque = bool(page.evaluate("() => !!window.film.opaque"))  # covers its box: no alpha needed
            bx, by, bw, bh = [float(v) for v in box]
            bw, bh = min(bw, f.width - bx), min(bh, f.height - by)
            folder = work / f"page-{i:03d}"
            folder.mkdir()
            n = frames(p.len)
            for j in range(n):
                page.evaluate("async t => { await window.film.frame(t); }", p.tin + j / FPS)
                if opaque:
                    page.screenshot(path=str(folder / f"{j:05d}.jpg"), clip={"x": bx, "y": by, "width": bw, "height": bh},
                                    type="jpeg", quality=93, animations="disabled", caret="hide", scale="device")
                else:
                    page.screenshot(path=str(folder / f"{j:05d}.png"), clip={"x": bx, "y": by, "width": bw, "height": bh},
                                    omit_background=True, animations="disabled", caret="hide", scale="device")
                    rgba(folder / f"{j:05d}.png")
                done += 1
                if j % 10 == 0:
                    step("drawing titles and stickers", done / total)
            page.close()
            # where the person dragged the drawing in the editor (data-move="dx,dy", film pixels)
            try:
                mx, my = (float(v) for v in (p.clip.attrs.get("data-move") or "0,0").split(","))
            except ValueError:
                mx, my = 0.0, 0.0
            out.append((p, folder, round((bx + mx) * k), round((by + my) * k)))
        browser.close()
    server.shutdown()
    return out


# ---------------------------------------------------------------- sound

def has_audio(project: Path, src: str) -> bool:
    try:
        return F.probe(str(project / src))["audio"]
    except Exception:
        return False


def atempo(speed: float) -> str:
    parts, s = [], speed
    while s > 2:
        parts.append("atempo=2")
        s /= 2
    while s < 0.5:
        parts.append("atempo=0.5")
        s /= 0.5
    parts.append(f"atempo={s:.5f}")
    return ",".join(parts)


def mix(project: Path, pieces: list[Piece], total: float, work: Path, d: dict[str, float]) -> Path:
    """Every audible clip at its place and level, summed; returns a wav as long as the film window."""
    inputs, chains, labels = [], [], []
    # a video's sound is decoded once to a plain wav and every clip reads from that: opening a 4K video once per clip
    # (60+ times for a cut vlog) and seeking in each made one ffmpeg run take over half an hour
    sound_of: dict[str, Path] = {}

    def source(src: str) -> Path:
        if src not in sound_of:
            if Path(src).suffix.lower() in (".mov", ".mp4", ".m4v", ".mkv", ".webm"):
                wav = work / f"sound-{len(sound_of):02d}.wav"
                run(["ffmpeg", "-v", "error", "-y", "-i", str(project / src), "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "48000",
                     "-c:a", "pcm_s16le", str(wav)])
                sound_of[src] = wav
            else:
                sound_of[src] = project / src
        return sound_of[src]

    for p in pieces:
        c = p.clip
        if c.tag not in ("video", "audio") or c.volume <= 0 or not has_audio(project, c.src):
            continue
        k = len(inputs) // 6  # input index (each input takes 6 argv entries)
        inputs += ["-ss", f"{p.tin:.4f}", "-t", f"{p.len * c.speed + 0.05:.4f}", "-i", str(source(c.src))]
        fi, fo = c.fade()
        local0 = p.tin - c.tin  # seconds of the clip already gone at the window start (file time)
        L = p.len
        chain = [f"[{k}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS"]
        if c.speed != 1:
            chain.append(atempo(c.speed))
        chain.append(f"atrim=0:{L:.4f},asetpts=PTS-STARTPTS,volume={c.volume:.4f}")
        if fi > 0 and local0 / c.speed < fi:
            chain.append(f"afade=t=in:st=0:d={fi - local0 / c.speed:.3f}:curve=tri")
        full = c.length(d)
        if fo > 0 and full > 0:
            st = full - fo - local0 / c.speed
            if st < L:
                chain.append(f"afade=t=out:st={max(0, st):.3f}:d={fo:.3f}")
        chain.append(f"afade=t=in:st=0:d={EDGE_FADE},afade=t=out:st={max(0, L - EDGE_FADE):.4f}:d={EDGE_FADE}")
        ms = round(p.at * 1000)
        chain.append(f"adelay={ms}|{ms}")
        chains.append(",".join(chain) + f"[a{k}]")
        labels.append(f"[a{k}]")
    out = work / "mix.wav"
    if not labels:
        run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{total:.3f}", str(out)])
        return out
    graph = ";".join(chains) + f";{''.join(labels)}amix=inputs={len(labels)}:normalize=0:duration=longest,apad,atrim=0:{total:.4f}[m]"
    (work / "mix.graph").write_text(graph)
    run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex_script", str(work / "mix.graph"), "-map", "[m]",
         "-c:a", "pcm_s24le", str(out)])
    return out


def loudness_gain(wav: Path) -> float:
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(wav), "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    lufs = float(m[-1]) if m else TARGET_LUFS
    return TARGET_LUFS - lufs if lufs > -70 else 0.0


# ---------------------------------------------------------------- the whole

def export(project: Path, out: Path | None = None, t0: float = 0.0, t1: float | None = None, preview: bool = False,
           progress: Callable[[str, float], None] | None = None) -> Path:
    step = progress or (lambda s, x: None)
    started = time.time()
    f = F.parse((project / "film.html").read_text(encoding="utf-8"))
    d = F.durations(project, f)
    total_film = max((c.at + c.length(d) for _, c in f.clips()), default=0.0)
    t1 = total_film if t1 is None else min(t1, total_film)
    total = t1 - t0
    if total <= 0:
        raise ValueError("nothing to export in that range")
    scale = 0.5 if preview and f.width * f.height > 1920 * 1080 else 1.0
    o = Out(int(f.width * scale) // 2 * 2, int(f.height * scale) // 2 * 2, preview)
    pieces = window(f, d, t0, t1)
    mi = f.main
    work = project / CACHE / f"job-{int(time.time())}"
    work.mkdir(parents=True)

    main = [p for p in pieces if p.track == mi and p.clip.tag in ("video", "img")]
    others = [p for p in pieces if p.track != mi and p.clip.tag in ("video", "img")]
    pages = [p for p in pieces if p.clip.tag == "iframe"]
    base = base_track(project, main, total, o, work, step)
    over_segs = [(p, segment(project, p, o)) for p in others]
    drawn = page_frames(project, pages, f, o, work, step)
    step("mixing the sound", 0)
    wav = mix(project, pieces, total, work, d)
    gain = loudness_gain(wav)

    # paint order: later sections underneath, so overlay the lowest first
    layers = [(p.track, "seg", p, s) for p, s in over_segs] + [(p.track, "page", p, (fold, x, y)) for p, fold, x, y in drawn]
    layers.sort(key=lambda l: -l[0])
    inputs = ["-i", str(base)]
    graph, cur = [], "0:v"
    for n, (_, kind, p, what) in enumerate(layers, 1):
        if kind == "seg":
            inputs += ["-i", str(what)]
            x = y = 0
        else:
            fold, x, y = what
            ext = "jpg" if (fold / "00000.jpg").is_file() else "png"
            # a page's PNGs switch between rgb24 and rgba as it fades; without this ffmpeg rebuilds the graph mid-film
            # and every layer above loses its place (setpts restarts), so titles over it vanish
            inputs += ["-reinit_filter", "0", "-framerate", str(FPS), "-i", str(fold / f"%05d.{ext}")]
        graph.append(f"[{n}:v]setpts=PTS-STARTPTS+{frames(p.at) / FPS:.4f}/TB[l{n}]")
        graph.append(f"[{cur}][l{n}]overlay=x={x}:y={y}:eof_action=pass:format=auto[v{n}]")
        cur = f"v{n}"
    graph.append(f"[{cur}]format=yuv420p[vout]")
    ai = len(layers) + 1
    inputs += ["-i", str(wav)]
    graph.append(f"[{ai}:a]volume={gain:.2f}dB,alimiter=limit=0.89:level=false,aresample=48000[aout]")
    (work / "final.graph").write_text(";\n".join(graph))
    out = out or project / "exports" / f"{project.name}{'-preview' if preview else ''}-{time.strftime('%m%d-%H%M')}.mp4"
    out.parent.mkdir(parents=True, exist_ok=True)
    step("putting it together", 0)
    run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex_script", str(work / "final.graph"), "-map", "[vout]", "-map", "[aout]",
         *o.venc, "-c:a", "aac", "-b:a", "256k", "-frames:v", str(frames(total)), "-movflags", "+faststart",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", str(out)])
    shutil.rmtree(work, ignore_errors=True)
    step(f"done in {time.time() - started:.0f}s", 1)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="export film.html to mp4")
    ap.add_argument("project", type=Path)
    ap.add_argument("-o", "--out", type=Path)
    ap.add_argument("--range", nargs=2, type=float, metavar=("FROM", "TO"))
    ap.add_argument("--preview", action="store_true", help="half size for 4K films, h264")
    a = ap.parse_args()
    t0, t1 = a.range or (0.0, None)
    last = [""]

    def show(stage: str, x: float) -> None:
        if stage != last[0] or x >= 1:
            print(f"{stage} {x:.0%}", flush=True)
            last[0] = stage

    print(export(a.project.expanduser().resolve(), a.out, t0, t1, a.preview, show))


if __name__ == "__main__":
    main()
