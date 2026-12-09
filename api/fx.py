"""Effects on a film from a plan: titles, doodle stickers and sound effects, each anchored to the picture.

The plan is `<project>/.film/aicut-fx.json`:

    {"titles":  [{"id": "t-name", "clip": "op-11", "offset": 0, "dur": 2.6, "kind": "knockout", ...title.js spec}],
     "profiles": [{"id": "p-nova", "clip": "op-01-hold", "dur": 2.6, "image": "assets/freeze/op-01.jpg",
                   "role": "STARRING · 主演", "name": "NOVA", "lines": [...]}],
     "doodles": [{"id": "d-soup", "src": 1.2, "dur": 2.4, "shade": "light", "items": [...doodle.js items]}],
     "sounds":  [{"id": "x-pop", "src": 1.2, "sound": "pop", "peak": -14}]}

Each entry is anchored either to a moment of the main video (`src`: seconds in the file the main track plays,
found in whichever main clip still shows that second) or to a clip (`clip` + `offset`). So after the person cuts
the film, running this again puts every effect back on its picture, and drops the ones whose picture is gone.
Pages are written to fx/, sounds copied to assets/sfx/, and the sections `data-aicut-fx="titles|doodles|sounds"`
are rebuilt; nothing else in film.html is touched.

    python3 -m api.fx <project>
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

try:
    from api import film as F
except ImportError:
    import film as F  # type: ignore

REPO = Path(__file__).resolve().parent.parent
EFFECTS = REPO / "effects"
SOUNDS = REPO / "asset_library" / "sfx"
FONTS = {  # family used by the pages -> (system collection, face index)
    "HanziPen": ("/System/Library/AssetsV2/com_apple_MobileAsset_Font7/*/AssetData/Hanzipen.ttc", 2),  # SC Bold
    "AicutDisplay": ("/System/Library/Fonts/Supplemental/Futura.ttc", 4),  # Futura Condensed ExtraBold
    "AicutSans": ("/System/Library/Fonts/Avenir Next.ttc", 5),  # Avenir Next Medium
    "AicutSerif": ("/System/Library/Fonts/Supplemental/Songti.ttc", 3),  # Songti SC Light, film titles in Chinese
    "AicutDidot": ("/System/Library/Fonts/Supplemental/Didot.ttc", 0),  # Didot, film titles in Latin
    "AicutBubble": ("/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf", None),  # inflated glass letters
    "AicutRound": ("/System/Library/AssetsV2/com_apple_MobileAsset_Font7/*/AssetData/Yuanti.ttc", 2),  # Yuanti SC Bold, variety telops
    "AicutRoundSoft": ("/System/Library/AssetsV2/com_apple_MobileAsset_Font7/*/AssetData/Yuanti.ttc", 0),  # Yuanti SC Regular, plain white captions
}
LIB = "_aicut"  # where a project keeps its copy of the effect scripts and fonts


# ---------------------------------------------------------------- fonts and scripts into the project

def ensure_fonts(dst: Path) -> None:
    """Fonts are the Mac's own, so they are taken from the system into the project, never kept in the repo."""
    from glob import glob
    from fontTools.ttLib import TTCollection

    dst.mkdir(parents=True, exist_ok=True)
    for fam, (pattern, idx) in FONTS.items():
        out = dst / f"{fam}.ttf"
        if out.is_file():
            continue
        found = sorted(glob(pattern))
        if not found:
            raise FileNotFoundError(f"font for {fam}: {pattern}")
        if idx is None:  # a single-face file, copied as it is
            shutil.copyfile(found[0], out)
            continue
        TTCollection(found[0]).fonts[idx].save(str(out))


def install_lib(project: Path) -> None:
    lib = project / LIB
    lib.mkdir(exist_ok=True)
    for js in EFFECTS.glob("*.js"):
        shutil.copy2(js, lib / js.name)
    ensure_fonts(lib / "fonts")


PAGE = """<!doctype html>
<html><head><meta charset="utf-8">
<style>
@font-face {{ font-family: "HanziPen"; src: url("../{lib}/fonts/HanziPen.ttf"); }}
@font-face {{ font-family: "AicutDisplay"; src: url("../{lib}/fonts/AicutDisplay.ttf"); }}
@font-face {{ font-family: "AicutSans"; src: url("../{lib}/fonts/AicutSans.ttf"); }}
@font-face {{ font-family: "AicutSerif"; src: url("../{lib}/fonts/AicutSerif.ttf"); }}
@font-face {{ font-family: "AicutDidot"; src: url("../{lib}/fonts/AicutDidot.ttf"); }}
@font-face {{ font-family: "AicutRound"; src: url("../{lib}/fonts/AicutRound.ttf"); }}
@font-face {{ font-family: "AicutRoundSoft"; src: url("../{lib}/fonts/AicutRoundSoft.ttf"); }}
@font-face {{ font-family: "AicutBubble"; src: url("../{lib}/fonts/AicutBubble.ttf"); }}
html, body {{ margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }}
</style></head>
<body>
<script>window.{var} = {spec};</script>
<script src="../{lib}/{script}"></script>
</body></html>
"""


def write_page(project: Path, pid: str, var: str, script: str, spec: dict) -> str:
    rel = f"fx/{pid}.html"
    (project / "fx").mkdir(exist_ok=True)
    (project / rel).write_text(PAGE.format(lib=LIB, var=var, script=script, spec=json.dumps(spec, ensure_ascii=False)), encoding="utf-8")
    return rel


# ---------------------------------------------------------------- sounds

def sound_library() -> dict[str, dict]:
    return json.loads((SOUNDS / "library.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=128)
def peak_db(path: str) -> float:
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", path, "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
    m = re.search(r"max_volume: (-?[\d.]+) dB", r.stderr)
    return float(m.group(1)) if m else 0.0


# ---------------------------------------------------------------- anchoring

def main_clips(f: F.Film) -> list[F.Clip]:
    return [c for c in f.sections[f.main].clips if c.tag in ("video", "img")]


def anchor(entry: dict, f: F.Film, d: dict[str, float]) -> tuple[str, float, float] | None:
    """(clip id, offset into it, film time) for an entry, or None when its picture is no longer in the film."""
    main = main_clips(f)
    if "clip" in entry:
        c = next((c for c in main if c.id == entry["clip"]), None)
        if c is None:
            return None
        off = float(entry.get("offset", 0))
        return c.id, off, c.at + off
    s = float(entry["src"])
    for c in main:  # opener clips replay moments of the film; the anchor is the moment in the film proper
        if c.id.startswith("op-"):
            continue
        end = c.tout if c.tout is not None else d.get(c.src, 0)
        if c.tin - 1e-3 <= s < end - 1e-3:
            off = (s - c.tin) / (c.speed or 1)
            return c.id, off, c.at + off
    return None


def r3(x: float) -> float:
    return round(x, 3)


def lanes(kind: str, clips: list[F.Clip], d: dict[str, float]) -> list[F.Section]:
    """A track's clips may not overlap (film.html), so overlapping ones go on extra tracks of the same kind."""
    rows: list[list[F.Clip]] = []
    for c in sorted(clips, key=lambda c: c.at):
        for row in rows:
            if row[-1].at + row[-1].length(d) <= c.at + 1e-3:
                row.append(c)
                break
        else:
            rows.append([c])
    return [F.Section({"data-aicut-fx": kind}, row, (0, 0)) for row in rows]


def build(project: Path) -> dict:
    plan_file = project / ".film" / "aicut-fx.json"
    plan = json.loads(plan_file.read_text(encoding="utf-8"))
    html = (project / "film.html").read_text(encoding="utf-8")
    f = F.parse(html)
    d = F.durations(project, f)
    install_lib(project)
    for old in (project / "fx").glob("*.html") if (project / "fx").is_dir() else []:
        old.unlink()  # pages are generated; the plan is the source

    report = {"placed": 0, "dropped": []}
    # moves the person made in the editor (dragging a caption on the picture) survive a rebuild
    moved = {c.id: c.attrs["data-move"] for s in f.sections for c in s.clips if c.attrs.get("data-move")}

    def clip_for(entry: dict, tag: str, src: str, length: float | None, extra: dict) -> F.Clip | None:
        a = anchor(entry, f, d)
        if a is None:
            report["dropped"].append(entry["id"])
            return None
        cid, off, at = a
        report["placed"] += 1
        attrs = {"data-attach": f"{cid}@{r3(off)}", **extra}
        if entry["id"] in moved and tag == "iframe":
            attrs["data-move"] = moved[entry["id"]]
        return F.Clip(tag, entry["id"], src, 0.0, r3(length) if length is not None else None, r3(at), 1.0, attrs)

    titles, doodles, sounds = [], [], []
    for e in plan.get("titles", []):  # title.js, or another effect script with the same contract ("script": "variety.js")
        spec = {k: v for k, v in e.items() if k not in ("id", "src", "clip", "offset", "script")}
        for key in ("image", "photo", "photo2", "avatar"):  # pages live in fx/, project paths are from the project folder
            if key in spec:
                spec[key] = "../" + spec[key]
        rel = write_page(project, e["id"], "TITLE", e.get("script", "title.js"), spec)
        c = clip_for(e, "iframe", rel, e["dur"], {})
        if c:
            titles.append(c)
    for e in plan.get("profiles", []):  # character cards over a freeze frame (effects/profile.js)
        spec = {k: v for k, v in e.items() if k not in ("id", "src", "clip", "offset")}
        spec["image"] = "../" + e["image"]  # pages live in fx/, project paths are from the project folder
        rel = write_page(project, e["id"], "PROFILE", "profile.js", spec)
        c = clip_for(e, "iframe", rel, e["dur"], {})
        if c:
            titles.append(c)
    for e in plan.get("doodles", []):
        spec = {"dur": e["dur"], "shade": e.get("shade", "light"), "items": e["items"]}
        rel = write_page(project, e["id"], "DOODLE", "doodle.js", spec)
        c = clip_for(e, "iframe", rel, e["dur"], {})
        if c:
            doodles.append(c)
    lib = sound_library()
    for e in plan.get("sounds", []):
        info = lib[e["sound"]]
        src_file = SOUNDS / info["file"]
        rel = f"assets/sfx/{info['file']}"
        (project / "assets" / "sfx").mkdir(parents=True, exist_ok=True)
        if not (project / rel).is_file():
            shutil.copy2(src_file, project / rel)
        # level by peak: each sound's loudest moment lands at `peak` dBFS (sounds are short; LUFS needs 400 ms)
        gain_db = float(e.get("peak", info.get("peak", -14))) - peak_db(str(src_file))
        vol = round(10 ** (gain_db / 20), 3)
        start = float(e.get("lead", info.get("lead", 0)))  # sounds whose hit is late in the file start early
        entry = dict(e)
        if "src" in entry:
            entry["src"] = float(entry["src"])
        extra = {"volume": f"{vol:g}"}
        if e.get("fade"):
            extra["overrides"] = json.dumps([{"fade": e["fade"]}])
        c = clip_for(entry, "audio", rel, e.get("len"), extra)
        if c:
            c.at = r3(max(0.0, c.at - start))
            under = next((m for m in main_clips(f) if m.at - 1e-3 <= c.at < m.at + m.length(d) - 1e-3), None)
            if under is not None:  # an early start belongs to the clip it starts in (offsets are never negative)
                c.attrs["data-attach"] = f"{under.id}@{r3(c.at - under.at)}"
            sounds.append(c)

    # rebuild our sections; titles on top of everything, doodles under them, sounds at the bottom
    f = F.parse(html)
    replace: dict[int, F.Section | None] = {}
    for i, s in enumerate(f.sections):
        if s.attrs.get("data-aicut-fx") in ("titles", "doodles", "sounds"):
            replace[i] = None
    sd = {c.src: F.probe(str(project / c.src))["duration"] for c in sounds}
    top = lanes("titles", titles, {}) + lanes("doodles", doodles, {})
    bottom = lanes("sounds", sounds, sd)
    out = F.with_sections(f, replace, prepend=top, append=bottom)
    tmp = project / "film.html.tmp"
    tmp.write_text(out, encoding="utf-8")
    os.replace(tmp, project / "film.html")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="rebuild titles, doodles and sounds from .film/aicut-fx.json")
    ap.add_argument("project", type=Path)
    a = ap.parse_args()
    print(json.dumps(build(a.project.expanduser().resolve()), ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
