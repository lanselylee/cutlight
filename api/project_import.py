"""Start a project from a video: the folder, the file linked into assets/, and a film.html whose main track is the
video cut at its shot changes, so each shot can be deleted or trimmed on its own.

    python3 -m api.project_import ~/Desktop/视频/rough.MOV --name anchorage
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
from pathlib import Path

try:
    from api import film as F
except ImportError:  # run from inside api/
    import film as F  # type: ignore

MIN_SHOT = 0.4  # seconds; changes closer than this are one flash or a fast pan, not two shots


def shot_changes(video: Path, threshold: float = 0.3) -> list[float]:
    """Times where the picture changes shot (ffmpeg's scene score on a small decode)."""
    cmd = ["ffmpeg", "-hide_banner", "-hwaccel", "videotoolbox", "-i", str(video), "-an",
           "-vf", f"scale=160:-2,select='gt(scene,{threshold})',metadata=print", "-f", "null", "-"]
    r = subprocess.run(cmd, capture_output=True, text=True)
    return [float(m.group(1)) for m in re.finditer(r"pts_time:([\d.]+)", r.stderr)]


def shots(times: list[float], duration: float, fps: float = 30) -> list[tuple[float, float]]:
    """[start, end) of every shot, cuts snapped to frames, shots shorter than MIN_SHOT merged into the one before."""
    cuts = [0.0]
    for t in sorted(times):
        t = round(t * fps) / fps
        if t - cuts[-1] >= MIN_SHOT and duration - t >= MIN_SHOT:
            cuts.append(t)
    cuts.append(duration)
    return [(round(a, 3), round(b, 3)) for a, b in zip(cuts, cuts[1:])]


def link_or_copy(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(src, dst)
    except OSError:
        shutil.copy2(src, dst)


def new_project(video: Path, name: str, root: Path, split: bool = True) -> Path:
    video = video.expanduser().resolve()
    if not video.is_file():
        raise FileNotFoundError(video)
    if not re.fullmatch(r"[\w\-一-鿿]+", name):
        raise ValueError("project name: letters, digits, - and _ only")
    p = root / name
    if (p / "film.html").exists():
        raise FileExistsError(p)
    asset = f"assets/{re.sub(r'[^A-Za-z0-9._-]', '_', video.name)}"
    link_or_copy(video, p / asset)
    (p / ".film").mkdir(parents=True, exist_ok=True)
    info = F.probe(str(p / asset))
    dur = info["duration"]
    spans = shots(shot_changes(p / asset), dur, info.get("fps", 30)) if split else [(0.0, round(dur, 3))]
    clips, at = [], 0.0
    for i, (a, b) in enumerate(spans, 1):
        clips.append(F.Clip("video", f"s{i:02d}", asset, a, b, at))
        at += b - a
    main = F.Section({"data-aicut": "main"}, clips, (0, 0))
    (p / "film.html").write_text(F.new_film_html(info["width"], info["height"], [main], name), encoding="utf-8")
    return p


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("video", type=Path)
    ap.add_argument("--name", required=True)
    ap.add_argument("--whole", action="store_true", help="one clip, no cutting at shot changes")
    ap.add_argument("--root", type=Path, default=Path(os.environ.get("AICUT_PROJECTS", Path.home() / "Movies" / "OpenFilm" / "Projects")))
    a = ap.parse_args()
    p = new_project(a.video, a.name, a.root, split=not a.whole)
    print(p)


if __name__ == "__main__":
    main()
