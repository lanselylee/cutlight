"""cutlight: one command for every Cutlight tool, so any agent (Claude Code, Codex, Gemini CLI, Cursor…) or a person
in a terminal can edit a film. The editor at localhost:3000/edit/<project> watches film.html and loads each change.

    cutlight projects                              # the projects there are
    cutlight show <project> [--json]               # every track and clip: what plays where (read this first)
    cutlight new <video> --name <project>          # start a project from a video, cut at its shot changes
    cutlight style <project> <video> [--keep]      # learn a liked video's style; it becomes the project's reference
    cutlight grade <project> <0-100>               # colour the footage toward the reference (0 = off)
    cutlight bgm <project> <file | library track> [--volume 0.3]   # one track under the whole film
    cutlight bgm <project> --off
    cutlight recut|fx|music|opener|captions|notes|beauty|export <project> [...]   # the tools below, as they are

The tools each read a plan in <project>/.film/ and rewrite only their own part of film.html (see AGENTS.md):
recut (main track from a cut list), fx (titles, doodles, sound effects), music (cues held to the picture), opener
(a cold open cut to the beat), captions (subtitles from speech), notes (the person's notes from the editor), beauty,
export (mp4). <project> is a name under the projects folder or a path.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import runpy
import shutil
import signal
import sys
from pathlib import Path

try:
    from api import film as F
except ImportError:  # run from inside api/
    import film as F  # type: ignore

PROJECTS_ROOT = Path(os.environ.get("AICUT_PROJECTS", Path.home() / "Movies" / "OpenFilm" / "Projects"))
TOOLS = {"new": "project_import", "recut": "recut", "fx": "fx", "music": "music", "opener": "opener",
         "captions": "captions", "notes": "notes", "beauty": "beauty", "beauty-ref": "beauty_ref", "export": "export"}
BGM = "style-music"  # the section the editor's 背景音乐 and 风格参考 use: <section data-aicut-fx="style-music">


def project_path(arg: str) -> Path:
    p = Path(arg).expanduser()
    if (p / "film.html").is_file():
        return p.resolve()
    if (PROJECTS_ROOT / arg / "film.html").is_file():
        return PROJECTS_ROOT / arg
    sys.exit(f"no project {arg!r} (not a folder with film.html, nor one under {PROJECTS_ROOT})")


def fmt(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


# ---------------------------------------------------------------- projects, show

def cmd_projects(_: argparse.Namespace) -> None:
    if not PROJECTS_ROOT.is_dir():
        return
    for p in sorted(PROJECTS_ROOT.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
        if (p / "film.html").is_file():
            print(p.name)


def film_facts(project: Path) -> dict:
    f = F.parse((project / "film.html").read_text(encoding="utf-8"))
    d = F.durations(project, f)
    tracks = []
    for i, s in enumerate(f.sections):
        kind = "main" if i == f.main else (s.attrs.get("data-aicut-fx") or "track")
        clips = []
        for c in s.clips:
            n = c.length(d)
            clips.append({"id": c.id, "tag": c.tag, "src": c.src, "in": round(c.tin, 3),
                          "out": round(c.tin + n * c.speed, 3), "at": round(c.at, 3), "length": round(n, 3),
                          **({"speed": c.speed} if c.speed != 1 else {}), **({"muted": True} if c.muted else {}),
                          **({"volume": c.volume} if not c.muted and c.volume != 1 else {}),
                          **({"attach": c.attrs["data-attach"]} if c.attrs.get("data-attach") else {})})
        tracks.append({"index": i, "kind": kind, "clips": clips})
    total = max((c["at"] + c["length"] for t in tracks for c in t["clips"]), default=0.0)
    return {"project": project.name, "size": [f.width, f.height], "length": round(total, 3), "tracks": tracks}


def cmd_show(a: argparse.Namespace) -> None:
    facts = film_facts(project_path(a.project))
    if a.json:
        print(json.dumps(facts, ensure_ascii=False, indent=1))
        return
    w, h = facts["size"]
    print(f"{facts['project']}  {w}×{h}  {fmt(facts['length'])}  (track 0 is drawn on top)")
    for t in facts["tracks"]:
        print(f"\n[{t['index']}] {t['kind']}  ({len(t['clips'])} clips)")
        for c in t["clips"]:
            extra = " ".join(x for x in [f"{c['speed']}×" if "speed" in c else "", "muted" if c.get("muted") else "",
                                         f"vol {c['volume']}" if "volume" in c else "",
                                         f"attached to {c['attach']}" if "attach" in c else ""] if x)
            print(f"  {fmt(c['at'])}–{fmt(c['at'] + c['length'])}  {c['id']:<14} {c['tag']:<6} "
                  f"{c['src']} [{c['in']}–{c['out']}] {extra}".rstrip())


# ---------------------------------------------------------------- style reference

def editor():
    """The editor API's functions, called directly (no server needed)."""
    try:
        from api import editor as E
    except ImportError:
        import editor as E  # type: ignore
    return E


def cmd_style(a: argparse.Namespace) -> None:
    project = project_path(a.project)
    E = editor()
    card = E.SR.analyze(Path(a.video).expanduser(), E.CARDS, env=E.secrets(), keep=a.keep, name=Path(a.video).stem,
                        progress=lambda s: print("…", s, file=sys.stderr))
    st = E._style_settings(project)
    st["card"] = card["id"]
    (project / E.STYLE).write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
    r, tr = card["rhythm"], card["transitions"]
    print(f"card {card['id']} is now {project.name}'s reference\n")
    print(f"pace: {r['shots']} shots, {r['avg']} s on average (median {r['median']}, 90% under {r['p90']}); {r['shape']}"
          + (f"; {round(r['onbeat'] * 100)}% of cuts on the beat" if r.get("onbeat") is not None else ""))
    print(f"transitions ({tr['count']} cuts): {round(tr['hard'] * 100)}% hard, {round(tr['dissolve'] * 100)}% dissolve, "
          f"{round(tr['flash'] * 100)}% white flash")
    cap = card.get("captions") or {}
    print("captions: " + (f"style {cap['style']}, size {cap.get('size')}, at {cap.get('y')} of the height"
                          if "style" in cap else cap.get("error", "none found")))
    if card.get("grade"):
        print(f"colour: {' '.join(card['grade']['palette'])}  ({'、'.join(card['grade']['words'])})")
    if card.get("music"):
        print(f"music: {card['music']['bpm']} bpm, {card['music']['mood']}")
    for m in card.get("matches", []):
        print(f"  similar library track: {m['track']!r}  ({round(m['similar'] * 100)}%, {m['bpm']} bpm)")
    print(f"\nfull card: {E.CARDS / card['id'] / 'card.json'}")


def cmd_grade(a: argparse.Namespace) -> None:
    project = project_path(a.project)
    st = editor().style_grade(project.name, {"strength": a.strength}) if project.parent == PROJECTS_ROOT else None
    if st is None:
        sys.exit("grade works on projects under the projects folder")
    print(f"grade: {st['grade']['css']}" if st.get("grade") else "grade off")


# ---------------------------------------------------------------- background music

def cmd_bgm(a: argparse.Namespace) -> None:
    project = project_path(a.project)
    html = (project / "film.html").read_text(encoding="utf-8")
    f = F.parse(html)
    at = f.find("data-aicut-fx", BGM)
    if a.off:
        if at is None:
            print("no background music")
            return
        (project / "film.html").write_text(F.with_sections(f, {at: None}), encoding="utf-8")
        print("background music removed")
        return
    if not a.track:
        sys.exit("bgm: give a file or a library track name, or --off")
    credit = None
    src_file = Path(a.track).expanduser()
    if src_file.is_file():
        folder = project / "assets" / "music"
        folder.mkdir(parents=True, exist_ok=True)
        if project in src_file.resolve().parents:
            rel = src_file.resolve().relative_to(project).as_posix()
        else:
            stem = re.sub(r"[^\w\-. ]+", "_", src_file.stem).strip(" .") or "music"
            out, i = folder / f"{stem}{src_file.suffix.lower()}", 2
            while out.exists():
                out, i = folder / f"{stem}-{i}{src_file.suffix.lower()}", i + 1
            shutil.copy2(src_file, out)
            rel = out.relative_to(project).as_posix()
    else:
        try:
            from api import music as MU, style_ref as SR
        except ImportError:
            import music as MU  # type: ignore
            import style_ref as SR  # type: ignore
        try:
            rel = MU.track_file(project, a.track)
        except FileNotFoundError as e:
            sys.exit(str(e))
        credit = SR.credit_of(a.track)
    seconds = F.probe(str(project / rel))["duration"]
    total = film_facts(project)["length"]
    if at is not None:  # the old one does not count toward the film's length
        others = [c.at + c.length(F.durations(project, f)) for i, s in enumerate(f.sections) if i != at for c in s.clips]
        total = max(others, default=total)
    clip = F.Clip("audio", "style-music", rel, 0.0, round(min(seconds, total), 3), 0.0, 1.0,
                  {"volume": F.num(a.volume), "overrides": json.dumps([{"fade": [1, 3]}])})
    sec = F.Section({"data-aicut-fx": BGM}, [clip], (0, 0))
    new = F.with_sections(f, {at: sec}) if at is not None else F.with_sections(f, {}, append=[sec])
    (project / "film.html").write_text(new, encoding="utf-8")
    print(f"background music: {rel}, {fmt(min(seconds, total))} at volume {a.volume}, fading in 1 s and out 3 s")
    if credit:
        print(f"put this in the video's description:\n{credit}")


# ---------------------------------------------------------------- the other tools, as they are

def run_tool(name: str, args: list[str]) -> None:
    if args and name != "new" and not args[0].startswith("-"):
        args = [str(project_path(args[0]))] + args[1:]
    sys.argv = [f"cutlight {name}", *args]
    runpy.run_module(f"api.{TOOLS[name]}", run_name="__main__", alter_sys=True)


def main() -> None:
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # `cutlight show x | head` ends quietly
    if len(sys.argv) > 1 and sys.argv[1] in TOOLS:
        run_tool(sys.argv[1], sys.argv[2:])
        return
    ap = argparse.ArgumentParser(prog="cutlight", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("projects").set_defaults(fn=cmd_projects)
    s = sub.add_parser("show")
    s.add_argument("project")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_show)
    s = sub.add_parser("style")
    s.add_argument("project")
    s.add_argument("video")
    s.add_argument("--keep", action="store_true", help="keep a copy of the reference video with its card")
    s.set_defaults(fn=cmd_style)
    s = sub.add_parser("grade")
    s.add_argument("project")
    s.add_argument("strength", type=float)
    s.set_defaults(fn=cmd_grade)
    s = sub.add_parser("bgm")
    s.add_argument("project")
    s.add_argument("track", nargs="?")
    s.add_argument("--volume", type=float, default=0.3)
    s.add_argument("--off", action="store_true")
    s.set_defaults(fn=cmd_bgm)
    for t in TOOLS:
        sub.add_parser(t, help=f"python3 -m api.{TOOLS[t]} …")
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
