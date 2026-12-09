"""Lay the main track out again from a cut list: which stretches of the footage to keep, in what order, how fast.

Plan: `<project>/.film/aicut-cut.json`

    {"from": "assets/rough.MOV",                       # the footage (default: the file the main track plays now)
     "pieces": [
       {"id": "op-black", "black": 3.07},              # black frame for that many seconds
       {"id": "op-01", "in": 549.8, "len": 2.64, "mute": true},
       {"in": 0, "out": 111.6},                        # a stretch as it is (sound on)
       {"in": 240.5, "out": 296, "speed": 10},         # a time-lapse: faster than 1 is always muted
       {"in": 296.7, "out": 298.7, "src": "assets/other.MOV"}]}

Pieces without an id are named c01, c02… in order, so effects and music can anchor to them (`clip`) or to a second of
the footage they show (`src`). Only the main track is rewritten; run `api.fx` and `api.music` after it so effects
and music follow the new cut.

    python3 -m api.recut <project>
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

BLACK = "assets/black.png"


def r3(x: float) -> float:
    return round(x, 3)


def black_still(project: Path, w: int, h: int) -> str:
    out = project / BLACK
    if not out.is_file():
        out.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}", "-frames:v", "1", str(out)],
                       check=True)
    return BLACK


def clips_from_plan(project: Path, plan: dict, default_src: str, size: tuple[int, int]) -> list[F.Clip]:
    clips: list[F.Clip] = []
    at, n = 0.0, 0
    seen: set[str] = set()
    for p in plan["pieces"]:
        if "id" in p:
            cid = p["id"]
        else:
            n += 1
            cid = f"c{n:02d}"
            while cid in seen:
                n += 1
                cid = f"c{n:02d}"
        if cid in seen:
            raise ValueError(f"two pieces are called {cid}")
        seen.add(cid)
        if "black" in p:
            clips.append(F.Clip("img", cid, black_still(project, *size), 0.0, r3(p["black"]), r3(at), 1.0, {}))
            at += p["black"]
            continue
        src = p.get("src", plan.get("from", default_src))
        a = float(p["in"])
        b = float(p["out"]) if "out" in p else a + float(p["len"]) * float(p.get("speed", 1))
        speed = float(p.get("speed", 1))
        if b <= a:
            raise ValueError(f"{cid}: out {b} is not after in {a}")
        attrs: dict[str, str | None] = {}
        if p.get("mute") or speed > 1:
            attrs["muted"] = None
        elif "volume" in p:
            attrs["volume"] = f"{p['volume']:g}"
        if p.get("fade"):
            attrs["overrides"] = json.dumps([{"fade": p["fade"]}])
        c = F.Clip("video", cid, src, r3(a), r3(b), r3(at), speed, attrs)
        clips.append(c)
        at += c.length()
    return clips


def build(project: Path) -> dict:
    plan = json.loads((project / ".film" / "aicut-cut.json").read_text(encoding="utf-8"))
    html = (project / "film.html").read_text(encoding="utf-8")
    f = F.parse(html)
    mi = f.main
    main = f.sections[mi]
    default_src = next((c.src for c in main.clips if c.tag == "video"), "")
    clips = clips_from_plan(project, plan, default_src, (f.width, f.height))
    out = F.with_sections(f, {mi: F.Section(main.attrs, clips, main.span)})
    tmp = project / "film.html.tmp"
    tmp.write_text(out, encoding="utf-8")
    os.replace(tmp, project / "film.html")
    end = clips[-1].at + clips[-1].length() if clips else 0.0
    return {"clips": len(clips), "length": r3(end), "was": len(main.clips)}


def main() -> None:
    ap = argparse.ArgumentParser(description="lay the main track out again from .film/aicut-cut.json")
    ap.add_argument("project", type=Path)
    a = ap.parse_args()
    print(json.dumps(build(a.project.expanduser().resolve()), ensure_ascii=False))


if __name__ == "__main__":
    main()
