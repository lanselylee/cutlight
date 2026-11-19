"""Read the person's notes on a film (made in the editor with N / 🏷 标注), placed on the film as it is now.

    python3 -m api.notes <project> [--all] [--json]

For every open note: where it is on the film now (its ends follow the clip they were made on), the seconds of the
source file, the tags, 👍/👎, the words, and what plays there now — effect pages, sounds, main clips — so the
change can be made without the moment being described again.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

try:
    from api import film as F
except ImportError:
    import film as F  # type: ignore


def time_of(f: F.Film, a: dict) -> float:
    if a.get("clip"):
        for _, c in f.clips():
            if c.id == a["clip"]:
                return c.at + float(a.get("offset", 0))
    return float(a["t"])


def playing(f: F.Film, d: dict[str, float], t0: float, t1: float) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for i, c in f.clips():
        if c.at < t1 - 1e-3 and c.at + c.length(d) > t0 + 1e-3:
            kind = "main" if i == f.main else (f.sections[i].attrs.get("data-aicut-fx") or f.sections[i].attrs.get("data-aicut") or f"track{i + 1}")
            out.setdefault(kind, []).append(c.id)
    return out


def read(project: Path, include_done: bool = False) -> list[dict]:
    path = project / ".film" / "aicut-notes.json"
    notes = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []
    f = F.parse((project / "film.html").read_text(encoding="utf-8"))
    d = F.durations(project, f)
    out = []
    for n in notes:
        if n.get("done") and not include_done:
            continue
        a, b = sorted((time_of(f, n["from"]), time_of(f, n["to"])))
        out.append({
            "id": n["id"], "film": [round(a, 2), round(b, 2)],
            "source": [n["from"].get("srcT"), n["to"].get("srcT")], "clips": [n["from"].get("clip"), n["to"].get("clip")],
            "tags": n.get("tags", []), "verdict": n.get("verdict"), "text": n.get("text", ""), "done": bool(n.get("done")),
            "now": playing(f, d, a, b), "then": n.get("about", []),
        })
    return sorted(out, key=lambda n: n["film"][0])


def fmt(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


def main() -> None:
    ap = argparse.ArgumentParser(description="the person's notes on a film")
    ap.add_argument("project", type=Path)
    ap.add_argument("--all", action="store_true", help="also notes marked done")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    notes = read(a.project.expanduser().resolve(), a.all)
    if a.json:
        print(json.dumps(notes, ensure_ascii=False, indent=1))
        return
    if not notes:
        print("no open notes")
    for n in notes:
        v = {"good": "👍", "bad": "👎"}.get(n["verdict"] or "", "")
        src = n["source"]
        srcs = f"  src {src[0]}–{src[1]}s" if src[0] is not None else ""
        print(f"[{n['id']}] {fmt(n['film'][0])}–{fmt(n['film'][1])}{srcs}  {v} {' '.join('#' + t for t in n['tags'])}{'  (done)' if n['done'] else ''}")
        if n["text"]:
            print(f"    “{n['text']}”")
        print("    now: " + "; ".join(f"{k}: {', '.join(v)}" for k, v in n["now"].items()))


if __name__ == "__main__":
    main()
