"""AICUT editor API: open, save and serve OpenFilm-format projects (a folder holding film.html).

Runs on its own so it does not touch the template API:  uvicorn api.editor:app --port 8001 --reload
The Next.js app reaches it same-origin through the /editor-api rewrite (pages in iframes must be same-origin
so the preview can call their window.film.frame(t)).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

from fastapi import APIRouter, Body, FastAPI, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse

try:
    from api import analysis, habit_model
except ImportError:  # run from inside api/
    import analysis  # type: ignore
    import habit_model  # type: ignore

PROJECTS_ROOT = Path(os.environ.get("AICUT_PROJECTS", Path.home() / "Movies" / "OpenFilm" / "Projects"))
HISTORY_DIR = ".film/aicut-history"
PROXY_DIR = ".film/aicut-proxy"
PROXY_HEIGHT = 540
VIDEO_EXT = {".mov", ".mp4", ".m4v", ".mkv", ".webm"}

router = APIRouter(prefix="/api/editor")


def project_dir(name: str) -> Path:
    root = PROJECTS_ROOT.resolve()
    p = (root / name).resolve()
    if p.parent != root or not (p / "film.html").is_file():
        raise HTTPException(404, f"no project {name!r}")
    return p


def inside(base: Path, rel: str) -> Path:
    p = (base / rel).resolve()
    if base.resolve() not in p.parents and p != base.resolve():
        raise HTTPException(403, "outside the project")
    return p


@router.get("/projects")
def list_projects() -> list[dict]:
    out = []
    if PROJECTS_ROOT.is_dir():
        for p in sorted(PROJECTS_ROOT.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            f = p / "film.html"
            if f.is_file():
                out.append({"name": p.name, "modified": f.stat().st_mtime})
    return out


@router.get("/{name}/film", response_class=PlainTextResponse)
def read_film(name: str) -> str:
    return (project_dir(name) / "film.html").read_text(encoding="utf-8")


@router.put("/{name}/film")
def write_film(name: str, html: str = Body(..., media_type="text/html")) -> dict:
    """Atomic write; the version it replaces goes to .film/aicut-history/<time>.html."""
    p = project_dir(name)
    if "<body" not in html or "</html>" not in html:
        raise HTTPException(400, "not a film.html")
    film = p / "film.html"
    hist = p / HISTORY_DIR
    hist.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(film, hist / f"{stamp}.html")
    tmp = film.with_suffix(".html.tmp")
    tmp.write_text(html, encoding="utf-8")
    os.replace(tmp, film)
    return {"saved": True, "backup": f"{HISTORY_DIR}/{stamp}.html"}


@router.get("/{name}/files/{path:path}")
def project_file(name: str, path: str) -> FileResponse:
    """Any file of the project (media, pages, fonts). Starlette answers Range requests, so video seeks."""
    f = inside(project_dir(name), path)
    if not f.is_file():
        raise HTTPException(404, path)
    return FileResponse(f)


@router.post("/{name}/log")
def append_log(name: str, event: dict = Body(...)) -> dict:
    """One edit operation, appended to .film/aicut-log.jsonl: the record the habit suggestions learn from."""
    p = project_dir(name)
    event = {"time": time.time(), **event}
    with open(p / ".film" / "aicut-log.jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps(event, ensure_ascii=False) + "\n")
    return {"ok": True}


# ---------------------------------------------------------------- notes (the person's tags and comments)

NOTES = ".film/aicut-notes.json"


@router.get("/{name}/notes")
def read_notes(name: str) -> list[dict]:
    f = project_dir(name) / NOTES
    return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else []


@router.put("/{name}/notes")
def write_notes(name: str, notes: list[dict] = Body(...)) -> dict:
    """The whole list, written atomically; the AI reads it with `python3 -m api.notes <project>`."""
    f = project_dir(name) / NOTES
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(notes, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, f)
    return {"saved": len(notes)}


# ---------------------------------------------------------------- export

_export_jobs: dict[str, dict] = {}


@router.post("/{name}/export")
def start_export(name: str, opts: dict = Body(default={})) -> dict:
    """Render the saved film.html to exports/<name>-<time>.mp4 in the background; poll GET for progress."""
    try:
        from api import export as X
    except ImportError:
        import export as X  # type: ignore
    p = project_dir(name)
    if _export_jobs.get(name, {}).get("running"):
        return {"job": _export_jobs[name]}
    job = {"running": True, "stage": "starting", "progress": 0.0, "out": None, "error": None, "started": time.time()}
    _export_jobs[name] = job

    def step(stage: str, x: float) -> None:
        job["stage"], job["progress"] = stage, round(x, 3)

    def run() -> None:
        try:
            out = X.export(p, preview=bool(opts.get("preview")), progress=step)
            job["out"] = str(out.relative_to(p))
        except Exception as e:
            job["error"] = str(e)[-800:]
        finally:
            job["running"] = False
            job["seconds"] = round(time.time() - job["started"])

    threading.Thread(target=run, daemon=True).start()
    return {"job": job}


@router.get("/{name}/export")
def export_status(name: str) -> dict:
    project_dir(name)
    return {"job": _export_jobs.get(name)}


@router.post("/{name}/reveal")
def reveal(name: str, path: str = Body(..., embed=True)) -> dict:
    """Show an exported file in Finder."""
    f = inside(project_dir(name), path)
    if not f.is_file():
        raise HTTPException(404, path)
    subprocess.run(["open", "-R", str(f)], check=False)
    return {"ok": True}


# ---------------------------------------------------------------- sound: denoise, voice/music split

try:
    from api import audio as AU
except ImportError:
    import audio as AU  # type: ignore


@router.post("/{name}/audio/clean")
def audio_clean(name: str, req: dict = Body(...)) -> dict:
    """A denoised copy of a whole source file; made once per mode and strength, then served from the cache."""
    p = project_dir(name)
    inside(p, req["src"])
    try:
        return {"path": AU.clean(p, req["src"], req.get("mode", "voice"), int(req.get("strength", 60)))}
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(500, str(e))


_sep_jobs: dict[str, dict] = {}


@router.get("/{name}/audio/separate")
def audio_separated(name: str) -> dict:
    p = project_dir(name)
    srcs = media_in((p / "film.html").read_text(encoding="utf-8"))
    ready = {s: r for s in srcs if (r := AU.separated(p, s))}
    return {"ready": ready, "job": _sep_jobs.get(name)}


@router.post("/{name}/audio/separate")
def audio_separate(name: str, req: dict = Body(...)) -> dict:
    p = project_dir(name)
    if _sep_jobs.get(name, {}).get("running"):
        return audio_separated(name)
    todo = [s for s in req.get("srcs", []) if not AU.separated(p, inside(p, s) and s)]
    job = {"running": True, "done": 0, "total": len(todo), "current": None, "error": None}
    _sep_jobs[name] = job

    def run() -> None:
        try:
            if todo and (why := AU.demucs_ready()):
                raise RuntimeError(why)
            for s in todo:
                job["current"] = s
                AU.separate(p, s)
                job["done"] += 1
        except Exception as e:
            job["error"] = str(e)[-600:]
        finally:
            job["running"] = False
            job["current"] = None

    threading.Thread(target=run, daemon=True).start()
    return audio_separated(name)


# ---------------------------------------------------------------- proxies

_jobs: dict[str, dict] = {}


def media_in(html: str) -> list[str]:
    return sorted({m.group(1) for m in re.finditer(r'<video\b[^>]*\bsrc="([^"#]+)', html)})


def proxy_path(p: Path, src: str) -> Path:
    return p / PROXY_DIR / (src.replace("/", "__") + ".mp4")


def make_proxy(src: Path, dst: Path) -> None:
    """Small H.264 with a keyframe every 10 frames: cheap to decode and quick to seek, so cuts do not flash."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".part.mp4")
    cmd = ["ffmpeg", "-v", "error", "-y", "-hwaccel", "videotoolbox", "-i", str(src),
           "-vf", f"scale=-2:{PROXY_HEIGHT}", "-c:v", "h264_videotoolbox", "-b:v", "3M", "-g", "10",
           "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(tmp)]
    subprocess.run(cmd, check=True)
    os.replace(tmp, dst)


@router.get("/{name}/proxies")
def proxies(name: str) -> dict:
    p = project_dir(name)
    srcs = media_in((p / "film.html").read_text(encoding="utf-8"))
    ready = {s: f"{PROXY_DIR}/{proxy_path(p, s).name}" for s in srcs if proxy_path(p, s).is_file()}
    return {"ready": ready, "missing": [s for s in srcs if s not in ready], "job": _jobs.get(name)}


@router.post("/{name}/proxies")
def build_proxies(name: str) -> dict:
    p = project_dir(name)
    if _jobs.get(name, {}).get("running"):
        return {"job": _jobs[name]}
    todo = [s for s in media_in((p / "film.html").read_text(encoding="utf-8")) if not proxy_path(p, s).is_file()]
    job = {"running": True, "done": 0, "total": len(todo), "current": None, "error": None}
    _jobs[name] = job

    def run() -> None:
        try:
            for s in todo:
                job["current"] = s
                make_proxy(inside(p, s), proxy_path(p, s))
                job["done"] += 1
        except Exception as e:  # reported to the page, which keeps using the originals
            job["error"] = str(e)
        finally:
            job["running"] = False
            job["current"] = None

    threading.Thread(target=run, daemon=True).start()
    return {"job": job}


# ---------------------------------------------------------------- analysis (speech + picture) for suggestions

ANALYSIS_DIR = ".film/aicut-analysis"
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


def secrets() -> dict:
    """Keys from AICUT's .env (GEMINI_API_KEY for content labels), passed to the analysis only."""
    out = {}
    if ENV_FILE.is_file():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            k, sep, v = line.partition("=")
            if sep and k.strip() == "GEMINI_API_KEY" and v.strip():
                out[k.strip()] = v.strip().strip('"').strip("'")
    return out
_analysis_jobs: dict[str, dict] = {}


def analysis_path(p: Path, src: str) -> Path:
    return p / ANALYSIS_DIR / (src.replace("/", "__") + ".json")


@router.get("/{name}/analysis")
def get_analysis(name: str) -> dict:
    p = project_dir(name)
    srcs = media_in((p / "film.html").read_text(encoding="utf-8"))
    out = {}
    for s in srcs:
        f = analysis_path(p, s)
        if f.is_file():
            data = json.loads(f.read_text(encoding="utf-8"))
            if data.get("version") == analysis.VERSION:
                out[s] = data
    return {"features": out, "missing": [s for s in srcs if s not in out], "job": _analysis_jobs.get(name)}


@router.post("/{name}/analysis")
def build_analysis(name: str) -> dict:
    p = project_dir(name)
    if _analysis_jobs.get(name, {}).get("running"):
        return {"job": _analysis_jobs[name]}
    todo = get_analysis(name)["missing"]
    job = {"running": True, "done": 0, "total": len(todo), "current": None, "error": None}
    _analysis_jobs[name] = job

    def run() -> None:
        try:
            for s in todo:
                job["current"] = s
                data = analysis.analyse(inside(p, s), proxy_path(p, s), env=secrets())
                f = analysis_path(p, s)
                f.parent.mkdir(parents=True, exist_ok=True)
                f.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                job["done"] += 1
        except Exception as e:
            job["error"] = str(e)[-500:]
        finally:
            job["running"] = False
            job["current"] = None

    threading.Thread(target=run, daemon=True).start()
    return {"job": job}


@router.get("/{name}/log")
def read_log(name: str) -> list[dict]:
    f = project_dir(name) / ".film" / "aicut-log.jsonl"
    return [json.loads(l) for l in f.read_text(encoding="utf-8").splitlines() if l.strip()] if f.is_file() else []


@router.get("/habits")
def habits() -> dict:
    """Every suggestion taken or passed over, in every project: how often each rule was right."""
    stats: dict[str, dict] = {}
    if PROJECTS_ROOT.is_dir():
        for f in PROJECTS_ROOT.glob("*/.film/aicut-log.jsonl"):
            for line in f.read_text(encoding="utf-8").splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("op") != "suggestion":
                    continue
                s = stats.setdefault(e.get("rule", "?"), {"accepted": 0, "ignored": 0})
                s["accepted" if e.get("accepted") else "ignored"] += 1
    return stats


@router.get("/{name}/cutmap")
def cutmap(name: str) -> dict:
    """For each main clip of the film: how likely the user is to cut each half second, and why; plus what the
    model learned and how it did on rounds it was not trained on."""
    import numpy as np

    p = project_dir(name)
    rs = habit_model.all_rounds(PROJECTS_ROOT)
    if len(rs) < 1:
        return {"clips": {}, "model": None, "evaluation": []}
    m = habit_model.Model().fit(np.vstack([r[1] for r in rs]), np.concatenate([r[2] for r in rs]))
    feats = habit_model.project_features(p)
    per: dict[str, list] = {}
    for c, t, x in habit_model.film_samples((p / "film.html").read_text(encoding="utf-8"), feats):
        per.setdefault(c.id, [c, []])[1].append(x)
    clips = {}
    for cid, (c, xs) in per.items():
        X = np.array(xs)
        prob = m.predict(X)
        clips[cid] = {"start": c.tin, "step": feats[c.src]["step"], "p": np.round(prob, 3).tolist(),
                      "why": [m.reasons(x) if q >= 0.5 else [] for x, q in zip(X, prob)]}
    order = np.argsort(-m.w)
    return {
        "clips": clips,
        "model": {"rounds": [n for n, _, _ in rs], "seconds": sum(len(y) for _, _, y in rs) / 2,
                  "toward_cut": [[habit_model.WHY[habit_model.USED[i]], round(float(m.w[i]), 2)] for i in order if m.w[i] > 0],
                  "toward_keep": [[habit_model.WHY[habit_model.USED[i]], round(float(m.w[i]), 2)] for i in order[::-1] if m.w[i] < 0]},
        "evaluation": habit_model.evaluate(rs),
    }


app = FastAPI(title="AICUT editor API")
app.include_router(router)
