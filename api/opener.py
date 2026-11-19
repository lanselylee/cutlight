"""A cold open cut to the beat, put in front of the film.

Plan: `<project>/.film/aicut-opener.json`

    {"from": "assets/rough.MOV",                         # the file the shots come from (default: the main one)
     "music": {"from": "assets/rough.MOV", "in": 48.51, "out": 60.0},   # a stretch of sound to cut on
     "intro": [{"in": 81.0, "len": 3.2}],                # quiet shots before the music, under an ambience
     "shots": [{"in": 23.15, "beats": 2}, ...],          # each lasts `beats` beats of the music
                                                         # "hold": n  then freezes its last frame for n beats
                                                         #   ("freeze_at": t  freezes that second instead)
     "title": {"in": 44.4}}                              # the last shot, from the beat after the shots to the end

Shots play muted; the music is its own clip (`op-music`), attached to the first beat shot. Clips are `op-intro-N`,
`op-01`… (a freeze after a shot is the still `op-01-hold`, its frame saved to assets/freeze/) and `op-title`, so effects
can anchor to them. Running it again replaces the opener it made before and
moves everything else on the film by the change in its length.

    python3 -m api.opener <project>
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

try:
    from api import film as F
except ImportError:
    import film as F  # type: ignore


def beats(audio: Path) -> list[float]:
    import librosa

    y, sr = librosa.load(str(audio), sr=22050, mono=True)
    _, b = librosa.beat.beat_track(y=y, sr=sr, units="time", trim=False)
    return [float(x) for x in b]


def grid(bs: list[float], length: float) -> list[float]:
    """Beat times from 0 (the music is cut on a beat) to the end, gaps filled at the median beat."""
    if len(bs) < 2:
        raise ValueError("no steady beat in the music")
    step = sorted(b - a for a, b in zip(bs, bs[1:]))[len(bs) // 2]
    first = bs[0] - step * round(bs[0] / step)  # where beat 0 falls, near 0
    out = [round(first + k * step, 3) for k in range(int(length / step) + 2)]
    # snap to the detected beats where they are close, so drift in the track is followed
    snapped = []
    for t in out:
        near = min(bs, key=lambda b: abs(b - t))
        snapped.append(round(near if abs(near - t) < step * 0.2 else t, 3))
    return [max(0.0, t) for t in snapped if t < length]


def freeze(project: Path, src: str, t: float, name: str) -> str:
    """The frame at t of src as a still in assets/freeze/ (a freeze frame is a picture held, so it is an <img> clip)."""
    rel = f"assets/freeze/{name}.jpg"
    (project / "assets" / "freeze").mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.4f}", "-i", str(project / src), "-frames:v", "1", "-q:v", "2",
                    str(project / rel)], check=True)
    return rel


def r3(x: float) -> float:
    return round(x, 3)


def build(project: Path) -> dict:
    plan = json.loads((project / ".film" / "aicut-opener.json").read_text(encoding="utf-8"))
    html = (project / "film.html").read_text(encoding="utf-8")
    f = F.parse(html)
    mi = f.main
    main = f.sections[mi]
    old = [c for c in main.clips if c.id.startswith("op-")]
    for c in old:  # stills of an earlier opener
        if c.tag == "img" and c.src.startswith("assets/freeze/"):
            (project / c.src).unlink(missing_ok=True)
    rest = [c for c in main.clips if not c.id.startswith("op-")]
    old_len = rest[0].at if rest else 0.0
    src = plan.get("from") or rest[0].src

    m = plan["music"]
    music_rel = "assets/opener-music.m4a"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(m["in"]), "-t", str(m["out"] - m["in"]), "-i", str(project / m.get("from", src)),
                    "-vn", "-c:a", "aac", "-b:a", "256k", str(project / music_rel)], check=True)
    music_len = F.probe(str(project / music_rel))["duration"]
    g = grid(beats(project / music_rel), music_len)

    clips: list[F.Clip] = []
    at = 0.0
    for i, s in enumerate(plan.get("intro", []), 1):
        clips.append(F.Clip("video", f"op-intro-{i}", src, s["in"], r3(s["in"] + s["len"]), r3(at), 1.0, {"muted": None}))
        at += s["len"]
    music_at = at
    k = 0
    fps = F.probe(str(project / src)).get("fps", 30)
    for i, s in enumerate(plan["shots"], 1):
        a, b = g[k], g[min(k + s["beats"], len(g) - 1)]
        clips.append(F.Clip("video", f"op-{i:02d}", src, s["in"], r3(s["in"] + b - a), r3(music_at + a), 1.0, {"muted": None}))
        k += s["beats"]
        if s.get("hold"):
            at_t = s.get("freeze_at", s["in"] + (b - a) - 1 / fps)  # a sharper frame can be named
            still = freeze(project, src, at_t, f"op-{i:02d}")
            h0, h1 = g[k], g[min(k + s["hold"], len(g) - 1)]
            clips.append(F.Clip("img", f"op-{i:02d}-hold", still, 0.0, r3(h1 - h0), r3(music_at + h0), 1.0, {}))
            k += s["hold"]
    title_len = music_len - g[k]
    t = plan["title"]
    clips.append(F.Clip("video", "op-title", src, t["in"], r3(t["in"] + title_len), r3(music_at + g[k]), 1.0, {"muted": None}))
    new_len = music_at + music_len
    shift = new_len - old_len

    # the main track: opener, then the film laid end to end after it
    t0 = new_len
    for c in rest:
        c.at = r3(t0)
        t0 += c.length()
    first_beat = clips[len(plan.get("intro", []))].id
    music_fade = plan["music"].get("fade_in", 0)
    music = F.Clip("audio", "op-music", music_rel, 0.0, None, r3(music_at), 1.0,
                   {"data-attach": f"{first_beat}@0", **({"overrides": json.dumps([{"fade": [music_fade, 0]}])} if music_fade else {})})

    replace: dict[int, F.Section | None] = {mi: F.Section(main.attrs, clips + rest, main.span)}
    for i, s in enumerate(f.sections):
        if i == mi:
            continue
        if s.attrs.get("data-aicut-fx") == "opener":
            replace[i] = None
            continue
        if s.attrs.get("data-aicut-fx") in ("titles", "doodles", "sounds"):
            continue  # rebuilt from the effects plan
        moved = [F.Clip(c.tag, c.id, c.src, c.tin, c.tout, r3(c.at + shift), c.speed, c.attrs) for c in s.clips]
        replace[i] = F.Section(s.attrs, moved, s.span)
    out = F.with_sections(f, replace, append=[F.Section({"data-aicut-fx": "opener"}, [music], (0, 0))])
    tmp = project / "film.html.tmp"
    tmp.write_text(out, encoding="utf-8")
    os.replace(tmp, project / "film.html")
    return {"length": r3(new_len), "beat": r3(g[1] - g[0]), "title_at": r3(music_at + g[k]),
            "clips": [(c.id, c.at, r3(c.length())) for c in clips], "replaced": len(old)}


def main() -> None:
    ap = argparse.ArgumentParser(description="cut a beat-synced cold open in front of the film")
    ap.add_argument("project", type=Path)
    a = ap.parse_args()
    print(json.dumps(build(a.project.expanduser().resolve()), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
