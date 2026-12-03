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


def proxy_fresh(p: Path, src: str) -> bool:
    """A proxy counts only if it is newer than its source: a source replaced in place (a beauty pass, a re-export)
    must not keep playing its old picture."""
    q = proxy_path(p, src)
    try:
        return q.is_file() and q.stat().st_mtime >= inside(p, src).stat().st_mtime
    except (OSError, HTTPException):
        return False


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
    ready = {s: f"{PROXY_DIR}/{proxy_path(p, s).name}" for s in srcs if proxy_fresh(p, s)}
    # the proxy's age, for the page to put on its URL: a rebuilt proxy (same name) must not come from the browser cache
    versions = {s: int(proxy_path(p, s).stat().st_mtime) for s in ready}
    return {"ready": ready, "versions": versions, "missing": [s for s in srcs if s not in ready], "job": _jobs.get(name)}


@router.post("/{name}/proxies")
def build_proxies(name: str) -> dict:
    p = project_dir(name)
    if _jobs.get(name, {}).get("running"):
        return {"job": _jobs[name]}
    todo = [s for s in media_in((p / "film.html").read_text(encoding="utf-8")) if not proxy_fresh(p, s)]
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



# ---------------------------------------------------------------- 美颜: sliders, a still to judge them, the full pass

try:
    from api import beauty as BE
except ImportError:
    import beauty as BE  # type: ignore

_beauty_jobs: dict[str, dict] = {}


def _beauty_params(req: dict, p: Path) -> "BE.Params":
    prm = BE.load_params(p)
    for k in ("slim", "eyes", "smooth", "white", "ref", "circles", "folds", "fill", "dehaze", "clear"):
        if k in req:
            setattr(prm, k, float(min(100, max(0, float(req[k])))))
    return prm


@router.get("/{name}/beauty")
def beauty_state(name: str) -> dict:
    p = project_dir(name)
    f = p / BE.SETTINGS
    d = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    prm = BE.load_params(p)
    ref = p / ".film" / "aicut-beauty-ref.json"
    return {"params": {k: getattr(prm, k) for k in ("slim", "eyes", "smooth", "white", "ref", "circles", "folds", "fill", "dehaze", "clear")}, "applied": d.get("applied"),
            "job": _beauty_jobs.get(name), "ref": json.loads(ref.read_text(encoding="utf-8")) if ref.is_file() else None}


@router.post("/{name}/beauty/ref")
def beauty_ref(name: str, req: dict = Body(...)) -> dict:
    """照参考图: {orig, edited} as data URLs (the untouched photo and the person's retouched copy of it). Learns the
    face reshape between them and keeps it for the 「照参考图」 slider; answers with the state plus a check image."""
    import base64
    try:
        from api import beauty_ref as BR
    except ImportError:
        import beauty_ref as BR  # type: ignore
    p = project_dir(name)
    d = p / ".film" / "beauty-ref"
    d.mkdir(parents=True, exist_ok=True)
    paths = []
    for k in ("orig", "edited"):
        url = str(req.get(k) or "")
        if "," not in url:
            raise HTTPException(400, f"缺少照片：{k}")
        head, data = url.split(",", 1)
        ext = ".png" if "png" in head else ".jpg"
        f = d / f"{k}{ext}"
        f.write_bytes(base64.b64decode(data))
        paths.append(f)
    try:
        res = BR.fit(paths[0], paths[1])
    except ValueError as e:
        raise HTTPException(400, str(e))
    BR.save(p, res, paths[0].relative_to(p), paths[1].relative_to(p))
    BR.check_image(res, p / ".film" / "beauty-samples" / "ref-check.jpg")
    return {**beauty_state(name), "check": ".film/beauty-samples/ref-check.jpg", "v": int(time.time() * 1000)}


@router.post("/{name}/beauty/preview")
def beauty_preview(name: str, req: dict = Body(...)) -> dict:
    """Before | after of the face at footage second `t`, with the sliders as they are now (not saved)."""
    p = project_dir(name)
    prm = _beauty_params(req, p)
    out = p / ".film" / "beauty-samples" / "preview.jpg"
    try:
        r = BE.preview(p, float(req["t"]), prm, out)
    except Exception as e:  # a frame that cannot be read: say so in the panel
        raise HTTPException(500, str(e)[-400:])
    return {**r, "path": f".film/beauty-samples/preview.jpg", "v": int(time.time() * 1000)}


@router.post("/{name}/beauty/apply")
def beauty_apply(name: str, req: dict = Body(...)) -> dict:
    """Saves the sliders and redoes the whole footage in the background (minutes); the page polls GET .../beauty."""
    p = project_dir(name)
    if _beauty_jobs.get(name, {}).get("running"):
        return beauty_state(name)
    prm = _beauty_params(req, p)
    BE.save_params(p, prm)
    job = {"running": True, "done": 0, "total": 0, "error": None, "started": time.time(), "finished": None}
    _beauty_jobs[name] = job

    def progress(n: int, total: int) -> None:
        job["done"], job["total"] = n, total

    def run() -> None:
        try:
            res = BE.run(p, prm, progress)
            # the film plays the beauty copy: point any clip still on the original at it
            orig = BE.original_of(p).relative_to(p).as_posix()
            film = p / "film.html"
            html = film.read_text(encoding="utf-8")
            if f'src="{orig}"' in html:
                film.write_text(html.replace(f'src="{orig}"', f'src="{res["out"]}"'), encoding="utf-8")
        except Exception as e:
            job["error"] = str(e)[-600:]
        finally:
            job["running"] = False
            job["finished"] = time.time()

    threading.Thread(target=run, daemon=True).start()
    return beauty_state(name)


# ---------------------------------------------------------------- 文字: a page's own settings (text, size, font, look)

PAGE_SPEC = re.compile(r"<script>window\.([A-Z]+) = (\{.*?\});</script>", re.S)


def _page_file(p: Path, src: str) -> Path:
    f = (p / src).resolve()
    if p.resolve() not in f.parents or f.suffix != ".html" or not f.is_file():
        raise HTTPException(404, "no such page")
    return f


@router.get("/{name}/page")
def page_spec(name: str, src: str) -> dict:
    """The settings a page was written with (window.TITLE / SUB / ... = {...})."""
    f = _page_file(project_dir(name), src)
    m = PAGE_SPEC.search(f.read_text(encoding="utf-8"))
    if not m:
        raise HTTPException(400, "这个效果没有可改的设置")
    return {"var": m.group(1), "spec": json.loads(m.group(2))}


@router.post("/{name}/page")
def page_save(name: str, req: dict = Body(...)) -> dict:
    """{src, spec}: rewrites the page with new settings, and keeps them in .film/aicut-fx.json too (same id), so a
    later rebuild of the effects does not undo them. Answers with a version for the editor to reload the page."""
    p = project_dir(name)
    f = _page_file(p, str(req["src"]))
    html = f.read_text(encoding="utf-8")
    m = PAGE_SPEC.search(html)
    if not m:
        raise HTTPException(400, "这个效果没有可改的设置")
    spec = req["spec"]
    body = json.dumps(spec, ensure_ascii=False)
    f.write_text(html[:m.start()] + f"<script>window.{m.group(1)} = {body};</script>" + html[m.end():], encoding="utf-8")
    plan = p / ".film" / "aicut-fx.json"
    pid = f.stem
    if plan.is_file() and f.parent.name == "fx":
        d = json.loads(plan.read_text(encoding="utf-8"))
        for e in d.get("titles", []):
            if e.get("id") == pid:
                for k, v in spec.items():
                    if isinstance(v, str) and v.startswith("../"):
                        continue  # paths in a page are from fx/; the plan keeps project paths
                    e[k] = v
        plan.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"ok": True, "v": int(time.time() * 1000)}


# ---------------------------------------------------------------- 识别字幕 (speech → subtitle lines, 字幕样式 library)

try:
    from api import captions as CAP
except ImportError:
    import captions as CAP  # type: ignore

_caption_jobs: dict[str, dict] = {}


@router.get("/{name}/captions")
def captions_state(name: str) -> dict:
    p = project_dir(name)
    return {**CAP.load(p), "styles": CAP.styles(), "job": _caption_jobs.get(name)}


@router.post("/{name}/captions/recognize")
def captions_recognize(name: str) -> dict:
    """Recognise the voice in the background (about half a minute); the page polls GET .../captions."""
    p = project_dir(name)
    if _caption_jobs.get(name, {}).get("running"):
        return captions_state(name)
    job = {"running": True, "error": None, "started": time.time(), "finished": None}
    _caption_jobs[name] = job

    def run() -> None:
        try:
            CAP.recognize(p, fix=True, env=secrets())
        except subprocess.CalledProcessError as e:
            job["error"] = (e.stderr or str(e))[-600:]
        except Exception as e:
            job["error"] = str(e)[-600:]
        finally:
            job["running"] = False
            job["finished"] = time.time()

    threading.Thread(target=run, daemon=True).start()
    return captions_state(name)


@router.post("/{name}/captions/pages")
def captions_pages(name: str, req: dict = Body(...)) -> dict:
    """{lines?, style?, size?, y?, replace?}: saves them and writes one page per line; answers with the pages (footage
    seconds) for the editor to lay on the film."""
    p = project_dir(name)
    d = CAP.load(p)
    for k in ("lines", "style", "size", "y", "replace"):
        if k in req:
            d[k] = req[k]
    CAP.save(p, d)
    return {"src": d.get("src"), "pages": CAP.write_pages(p, d)}


app = FastAPI(title="AICUT editor API")
app.include_router(router)
