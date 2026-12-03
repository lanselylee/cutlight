"""Music under the film from a list of cues, each held to the picture it plays under.

Plan: `<project>/.film/aicut-music.json`

    {"cues": [
      {"id": "m-open", "track": "Lightless Dawn",            # asset_library/music/<track>.mp3 (or a project path)
       "start": {"clip": "op-black"},                        # where it starts: a clip (+ "offset"), or a second of the
       "end": {"src": 16.5},                                 #   footage ("src"); {"clip": id, "end": true} = that clip's end
       "in": 0.0,                                            # seconds into the track at the start
       "lufs": -20,                                          # how loud the music is on its own (default -20)
       "fade_in": 0, "fade_out": 3,
       "duck": [{"from": {"src": 112.6}, "to": {"src": 139}, "lufs": -32}]}]}   # quieter under talking

A cue is cut into pieces at its ducks; neighbouring pieces overlap by XF seconds and cross-fade, so the level glides
instead of stepping. Pieces are `<id>-1`, `<id>-2`… on `data-aicut-fx="music"` tracks (overlaps go on extra tracks),
attached to the picture under them. Running it again after a re-cut puts every cue back on its picture; a cue whose
start or end is no longer in the film is dropped and reported.

    python3 -m api.music <project>
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

try:
    from api import film as F
    from api.fx import anchor, lanes, main_clips
except ImportError:
    import film as F  # type: ignore
    from fx import anchor, lanes, main_clips  # type: ignore

REPO = Path(__file__).resolve().parent.parent
LIBRARY = REPO / "asset_library" / "music"
XF = 0.8  # seconds two pieces of one cue overlap when the level changes


def r3(x: float) -> float:
    return round(x, 3)


@lru_cache(maxsize=64)
def loudness(path: str) -> float:
    """Integrated loudness (LUFS) of a whole file."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    return float(m[-1]) if m else -16.0


def track_file(project: Path, track: str) -> str:
    """The cue's track as a path inside the project (library tracks are copied to assets/music/)."""
    if (project / track).is_file():
        return track
    src = LIBRARY / f"{track}.mp3"
    if not src.is_file():
        raise FileNotFoundError(f"music track {track!r}: not in {LIBRARY}")
    rel = f"assets/music/{src.name}"
    (project / "assets" / "music").mkdir(parents=True, exist_ok=True)
    if not (project / rel).is_file():
        shutil.copy2(src, project / rel)
    return rel


def when(point: dict, f: F.Film, d: dict[str, float]) -> float | None:
    """Film time of a cue point, or None when its picture is not in the film any more."""
    if point.get("end"):
        c = next((c for c in main_clips(f) if c.id == point["clip"]), None)
        return None if c is None else c.at + c.length(d) + float(point.get("offset", 0))
    a = anchor(point, f, d)
    return None if a is None else a[2]


def pieces(cue: dict, t0: float, t1: float, f: F.Film, d: dict[str, float]) -> list[tuple[float, float, float]]:
    """(start, end, lufs) stretches of a cue: its own level, and the duck levels where ducked."""
    base = float(cue.get("lufs", -20))
    marks: list[tuple[float, float, float]] = []
    for k in cue.get("duck", []):
        a, b = when(k["from"], f, d), when(k["to"], f, d)
        if a is None or b is None:
            continue
        a, b = max(a, t0), min(b, t1)
        if b - a > XF:
            marks.append((a, b, float(k.get("lufs", base - 12))))
    marks.sort()
    out, t = [], t0
    for a, b, lv in marks:
        if a > t + 1e-3:
            out.append((t, a, base))
        out.append((max(a, t), b, lv))
        t = b
    if t1 > t + 1e-3:
        out.append((t, t1, base))
    return out


def build(project: Path) -> dict:
    plan = json.loads((project / ".film" / "aicut-music.json").read_text(encoding="utf-8"))
    html = (project / "film.html").read_text(encoding="utf-8")
    f = F.parse(html)
    d = F.durations(project, f)
    main = main_clips(f)
    report: dict = {"placed": [], "dropped": []}
    clips: list[F.Clip] = []
    for cue in plan.get("cues", []):
        t0, t1 = when(cue["start"], f, d), when(cue["end"], f, d)
        if t0 is None or t1 is None or t1 <= t0:
            report["dropped"].append(cue["id"])
            continue
        rel = track_file(project, cue["track"])
        tlen = F.probe(str(project / rel))["duration"]
        gain0 = -loudness(str(project / rel))
        tin0 = float(cue.get("in", 0))
        if tin0 + (t1 - t0) > tlen:  # the track is shorter than the picture: end where the track ends
            t1 = t0 + tlen - tin0
        ps = pieces(cue, t0, t1, f, d)
        fi, fo = float(cue.get("fade_in", 0)), float(cue.get("fade_out", 0))
        for i, (a, b, lv) in enumerate(ps):
            first, last = i == 0, i == len(ps) - 1
            a2 = a if first else a - XF / 2
            b2 = b if last else b + XF / 2
            fade = [fi if first else XF, fo if last else XF]
            vol = 10 ** ((gain0 + lv) / 20)
            under = next((m for m in main if m.at - 1e-3 <= a2 < m.at + m.length(d) - 1e-3), main[0])
            tin = tin0 + (a2 - t0)
            attrs = {"volume": f"{min(vol, 4.0):.3f}", "data-attach": f"{under.id}@{r3(a2 - under.at)}",
                     "overrides": json.dumps([{"fade": [r3(fade[0]), r3(fade[1])]}])}
            clips.append(F.Clip("audio", f"{cue['id']}-{i + 1}", rel, r3(tin), r3(tin + b2 - a2), r3(a2), 1.0, attrs))
        report["placed"].append({"id": cue["id"], "from": r3(t0), "to": r3(t1), "pieces": len(ps)})

    replace = {i: None for i, s in enumerate(f.sections) if s.attrs.get("data-aicut-fx") == "music"}
    out = F.with_sections(f, replace, append=lanes("music", clips, {}))
    tmp = project / "film.html.tmp"
    tmp.write_text(out, encoding="utf-8")
    os.replace(tmp, project / "film.html")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="rebuild the music tracks from .film/aicut-music.json")
    ap.add_argument("project", type=Path)
    a = ap.parse_args()
    print(json.dumps(build(a.project.expanduser().resolve()), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
