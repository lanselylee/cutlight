from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Annotated, Callable

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from ai_video_editor.beat_grid import detect_beat_grid
from ai_video_editor.color_grade import build_lut_for_assets, describe_profile_look, learn_color_grade, write_cube_lut
from ai_video_editor.core import (
    VideoEditorError,
    classify_transitions,
    create_asset_manifest,
    create_opening_recipe_from_report,
    extract_template,
    import_text_layers_to_template,
    inspect_motion_segment,
    inspect_reference_video,
    inspect_text_layers,
    inspect_transition_points,
    load_dotenv,
    match_template_library,
    probe_video,
    project_dir,
    render_structured_template,
    template_dir,
)

load_dotenv()

AI_PROVIDERS = {"openai", "gemini"}


def _default_model_for_provider(provider: str) -> str:
    if provider == "gemini":
        return os.environ.get("AI_VIDEO_EDITOR_GEMINI_MODEL", "gemini-flash-latest")
    return os.environ.get("AI_VIDEO_EDITOR_OPENAI_MODEL", "gpt-4.1")


app = FastAPI(title="AICUT API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Color-Grade-Shift"],
)


VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv"}
FONT_EXTENSIONS = {".ttf", ".otf", ".ttc"}

_ANALYZE_STEPS: list[tuple[str, str]] = [
    ("transitions", "Detecting cuts and transition evidence..."),
    ("ai_inspect", "Calling AI to analyze the opening effect and on-screen materials..."),
    ("ai_motion", "Analyzing the opening segment's motion..."),
    ("recipe", "Building the opening effect recipe..."),
    ("ai_transitions", "Classifying each transition with AI..."),
    ("beat_grid", "Detecting the music beat grid..."),
    ("extract_template", "Extracting the template timeline and audio..."),
    ("color_grade", "Learning the color grade..."),
    ("ocr", "Reading on-screen text (OCR)..."),
    ("import_text", "Merging detected text into the template..."),
    ("match_library", "Matching against the effect library..."),
]
_ANALYZE_STEP_TOTAL = len(_ANALYZE_STEPS)
_ANALYZE_JOBS: dict[str, dict] = {}

ProgressCallback = Callable[[int, int, str, str], None]


def _analyze_pipeline(
    template_id: str,
    upload_path: Path,
    provider: str,
    resolved_model: str,
    on_progress: ProgressCallback | None = None,
) -> dict:
    def _step(index: int) -> None:
        if on_progress:
            step_id, message = _ANALYZE_STEPS[index - 1]
            on_progress(index, _ANALYZE_STEP_TOTAL, step_id, message)

    _step(1)
    transition_evidence = inspect_transition_points(upload_path)
    source_files = _run_ai_template_inputs(
        template_id, upload_path, transition_evidence, provider, resolved_model, step=_step
    )
    _step(7)
    extracted = extract_template(
        template_id,
        upload_path,
        source_files["inspection_report"],
        source_files["motion_report"],
        source_files["recipe"],
        source_files["transition_report"],
        source_files["beat_report"],
    )
    _step(8)
    color_profile = learn_color_grade(template_id, upload_path)
    _attach_color_profile(Path(extracted["template_path"]), color_profile["profile_path"])

    _step(9)
    text_analysis = inspect_text_layers(template_id, upload_path, max_frames=22, min_confidence=45.0)
    _step(10)
    imported_text = import_text_layers_to_template(
        Path(extracted["template_path"]),
        Path(text_analysis["report_path"]),
        min_confidence=58.0,
        enable_imported_layers=True,
    )
    template = json.loads(Path(extracted["template_path"]).read_text(encoding="utf-8"))
    _step(11)
    match = match_template_library(Path(extracted["template_path"]))

    return {
        "template_id": template_id,
        "template_path": extracted["template_path"],
        "template": template,
        "audio_health": _audio_health(upload_path),
        "text_analysis": text_analysis,
        "imported_text": imported_text,
        "transition_analysis": transition_evidence,
        "library_match": match,
        "ai_provider": provider,
        "ai_model": resolved_model,
        "color_profile": {
            "profile_path": color_profile["profile_path"],
            "look": describe_profile_look(color_profile["profile"]),
        },
    }


def _run_analyze_job(job_id: str, template_id: str, upload_path: Path, provider: str, resolved_model: str) -> None:
    def on_progress(step_index: int, step_total: int, step_id: str, message: str) -> None:
        _ANALYZE_JOBS[job_id].update(
            {
                "status": "running",
                "step_index": step_index,
                "step_total": step_total,
                "step_id": step_id,
                "message": message,
                # step_index is the step about to start, so base progress on steps
                # already completed (step_index - 1) — otherwise a slow final step
                # (e.g. match_template_library, which can take over a minute) would
                # show 100% while still visibly running.
                "progress": round((step_index - 1) / step_total * 100),
            }
        )

    try:
        result = _analyze_pipeline(template_id, upload_path, provider, resolved_model, on_progress=on_progress)
        _ANALYZE_JOBS[job_id].update({"status": "done", "result": result, "progress": 100})
    except VideoEditorError as exc:
        _ANALYZE_JOBS[job_id].update({"status": "error", "error": str(exc)})
    except Exception as exc:  # defensive: a background thread must never fail silently
        _ANALYZE_JOBS[job_id].update({"status": "error", "error": f"Unexpected error: {exc}"})


async def _start_analyze_upload(file: UploadFile, provider: str, model: str | None) -> tuple[str, Path, str, str]:
    if not _is_video_filename(file.filename):
        raise HTTPException(status_code=400, detail="Please upload a video file.")
    if provider not in AI_PROVIDERS:
        raise HTTPException(status_code=400, detail=f"provider must be one of {sorted(AI_PROVIDERS)}.")
    resolved_model = model or _default_model_for_provider(provider)

    template_id = _safe_id(f"{Path(file.filename or 'reference').stem}-{int(time.time())}")
    upload_path = _api_tmp_dir("uploads") / template_id / _safe_filename(file.filename or "reference.mp4")
    await _save_upload(file, upload_path)
    return template_id, upload_path, provider, resolved_model


@app.post("/api/analyze")
async def analyze_video(
    file: Annotated[UploadFile, File(...)],
    provider: Annotated[str, Form()] = os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
    model: Annotated[str | None, Form()] = None,
) -> dict:
    template_id, upload_path, provider, resolved_model = await _start_analyze_upload(file, provider, model)
    try:
        return _analyze_pipeline(template_id, upload_path, provider, resolved_model)
    except VideoEditorError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/analyze/start")
async def start_analyze_job(
    file: Annotated[UploadFile, File(...)],
    provider: Annotated[str, Form()] = os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
    model: Annotated[str | None, Form()] = None,
) -> dict:
    template_id, upload_path, provider, resolved_model = await _start_analyze_upload(file, provider, model)

    job_id = uuid.uuid4().hex
    _ANALYZE_JOBS[job_id] = {
        "status": "running",
        "step_index": 0,
        "step_total": _ANALYZE_STEP_TOTAL,
        "step_id": None,
        "message": "Starting...",
        "progress": 0,
        "result": None,
        "error": None,
    }
    asyncio.create_task(asyncio.to_thread(_run_analyze_job, job_id, template_id, upload_path, provider, resolved_model))
    return {"job_id": job_id}


@app.get("/api/analyze/status/{job_id}")
async def get_analyze_job_status(job_id: str) -> dict:
    job = _ANALYZE_JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Unknown job: {job_id}")
    return job


@app.post("/api/render")
async def render_video(
    template_id: Annotated[str, Form(...)],
    files: Annotated[list[UploadFile], File(...)],
    match_color: Annotated[bool, Form()] = True,
    color_strength: Annotated[float, Form()] = 1.0,
) -> FileResponse:
    color_strength = max(0.0, min(1.0, color_strength))
    safe_template_id = _safe_id(template_id)
    template_path = template_dir(safe_template_id) / "template.json"
    if not template_path.exists():
        raise HTTPException(status_code=404, detail=f"Template not found: {safe_template_id}")
    if not files:
        raise HTTPException(status_code=400, detail="Please upload at least one asset video.")

    assets_dir = _api_tmp_dir("assets") / safe_template_id / str(int(time.time()))
    assets_dir.mkdir(parents=True, exist_ok=True)
    for index, upload in enumerate(files, start=1):
        if not _is_video_filename(upload.filename):
            raise HTTPException(status_code=400, detail=f"Unsupported asset file: {upload.filename}")
        suffix = Path(upload.filename or "asset.mp4").suffix or ".mp4"
        filename = f"{index:02d}_{_safe_filename(Path(upload.filename or f'asset{suffix}').stem)}{suffix}"
        await _save_upload(upload, assets_dir / filename)

    output_path = project_dir() / "exports" / f"{safe_template_id}-{int(time.time())}.mp4"
    color_shift: dict | None = None
    try:
        manifest = create_asset_manifest(f"{safe_template_id}-api-assets", assets_dir)
        lut_path = None
        color_profile_path = json.loads(template_path.read_text(encoding="utf-8")).get("assets", {}).get("color_profile")
        if match_color and color_profile_path:
            asset_paths = [Path(asset["path"]) for asset in manifest.get("assets", [])]
            lut_result = build_lut_for_assets(color_profile_path, asset_paths, strength=color_strength)
            lut_path = write_cube_lut(lut_result["lut"], _api_tmp_dir("luts") / f"{safe_template_id}-{int(time.time())}.cube")
            color_shift = {**lut_result["shift"], "strength": color_strength}
        render_structured_template(template_path, Path(manifest["manifest_path"]), output_path, lut_path=lut_path)
    except VideoEditorError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    headers = {"X-Color-Grade-Shift": json.dumps(color_shift, ensure_ascii=True)} if color_shift else None
    return FileResponse(
        output_path,
        media_type="video/mp4",
        filename=output_path.name,
        headers=headers,
    )


@app.get("/api/template/{template_id}")
def get_template(template_id: str) -> dict:
    safe_template_id = _safe_id(template_id)
    template_path = template_dir(safe_template_id) / "template.json"
    if not template_path.exists():
        raise HTTPException(status_code=404, detail=f"Template not found: {safe_template_id}")
    return json.loads(template_path.read_text(encoding="utf-8"))


@app.get("/api/fonts")
def get_font_library() -> dict:
    library = _load_font_library()
    for preset in library.get("presets", []):
        font_path = _first_existing_font(preset.get("font_stack", []))
        preset["available"] = font_path is not None
        preset["resolved_font_path"] = str(font_path) if font_path else None
    return library


@app.get("/api/fonts/unmatched")
def get_unmatched_fonts() -> dict:
    items = _load_unmatched_font_items()
    visible_items = []
    for item in items:
        crop_path = Path(str(item.get("crop_path", ""))).expanduser()
        if not crop_path.exists():
            continue
        visible = dict(item)
        visible["crop_url"] = f"/api/fonts/unmatched/{item['id']}/crop"
        visible_items.append(visible)
    visible_items.sort(key=lambda item: float(item.get("created_at", 0)), reverse=True)
    return {"items": visible_items}


@app.get("/api/fonts/unmatched/{item_id}/crop")
def get_unmatched_font_crop(item_id: str) -> FileResponse:
    safe_item_id = _safe_id(item_id)
    item = next((item for item in _load_unmatched_font_items() if item.get("id") == safe_item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Unmatched font crop not found.")
    crop_path = Path(str(item.get("crop_path", ""))).expanduser().resolve()
    allowed_root = (project_dir() / "tmp" / "text_crops").resolve()
    if allowed_root not in crop_path.parents:
        raise HTTPException(status_code=400, detail="Invalid crop path.")
    if not crop_path.exists():
        raise HTTPException(status_code=404, detail="Unmatched font crop file no longer exists.")
    return FileResponse(crop_path, media_type="image/png", filename=crop_path.name)


@app.post("/api/fonts/import")
async def import_font(
    file: Annotated[UploadFile, File(...)],
    label: Annotated[str, Form(...)],
    category: Annotated[str, Form()] = "custom",
) -> dict:
    if not _is_font_filename(file.filename):
        raise HTTPException(status_code=400, detail="Please upload a .ttf, .otf, or .ttc font file.")
    safe_label = _safe_id(label)
    suffix = Path(file.filename or "font.ttf").suffix.lower()
    fonts_dir = project_dir() / "asset_library" / "fonts" / "user"
    destination = fonts_dir / f"{safe_label}{suffix}"
    await _save_upload(file, destination)

    library = _load_font_library()
    preset_id = f"user_{safe_label}"
    presets = library.setdefault("presets", [])
    presets = [preset for preset in presets if preset.get("id") != preset_id]
    preset = {
        "id": preset_id,
        "label": label.strip() or safe_label,
        "category": category.strip() or "custom",
        "notes": "User-imported font learned from unmatched template text.",
        "font_stack": [str(destination.relative_to(project_dir()))],
        "style_defaults": {
            "font_weight": 500,
            "shadow": True,
            "stroke_width": 0,
            "letter_spacing": 0,
        },
    }
    presets.append(preset)
    library["presets"] = presets
    _font_library_path().write_text(json.dumps(library, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"preset": preset, "library": get_font_library()}


@app.patch("/api/template/{template_id}/opening-params")
def update_template_opening_params(template_id: str, params: Annotated[dict, Body(...)]) -> dict:
    safe_template_id = _safe_id(template_id)
    template_path = template_dir(safe_template_id) / "template.json"
    if not template_path.exists():
        raise HTTPException(status_code=404, detail=f"Template not found: {safe_template_id}")

    template = json.loads(template_path.read_text(encoding="utf-8"))
    effects = template.setdefault("effects", [])
    opening_effect = next(
        (
            effect
            for effect in effects
            if effect.get("target_slot") == "opening_gallery_slide" and effect.get("type") == "perspective_slide"
        ),
        None,
    )
    if opening_effect is None:
        opening_effect = {
            "id": "opening_3d_gallery_slide",
            "type": "perspective_slide",
            "target_slot": "opening_gallery_slide",
            "start": 0.0,
            "end": _opening_slot_end(template),
            "params": {},
        }
        effects.append(opening_effect)

    current_params = opening_effect.setdefault("params", {})
    if not isinstance(current_params, dict):
        current_params = {}
        opening_effect["params"] = current_params
    _deep_merge_dict(current_params, _sanitize_opening_params(params))
    template_path.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return template


@app.get("/api/template/{template_id}/reference-video")
def get_template_reference_video(template_id: str) -> FileResponse:
    safe_template_id = _safe_id(template_id)
    template_path = template_dir(safe_template_id) / "template.json"
    if not template_path.exists():
        raise HTTPException(status_code=404, detail=f"Template not found: {safe_template_id}")
    template = json.loads(template_path.read_text(encoding="utf-8"))
    reference_video = Path(str(template.get("reference_video", ""))).expanduser()
    if not reference_video.exists():
        raise HTTPException(status_code=404, detail="Template reference video not found.")
    return FileResponse(reference_video, media_type="video/mp4", filename=reference_video.name)


def _attach_color_profile(template_path: Path, profile_path: str) -> None:
    template = json.loads(template_path.read_text(encoding="utf-8"))
    template.setdefault("assets", {})["color_profile"] = profile_path
    template_path.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def _run_ai_template_inputs(
    template_id: str,
    reference_video: Path,
    transition_evidence: dict,
    provider: str,
    model: str,
    step: Callable[[int], None] | None = None,
) -> dict[str, Path]:
    def _step(index: int) -> None:
        if step:
            step(index)

    metadata = probe_video(reference_video)
    duration = float(metadata["duration"])
    transition_times = transition_evidence.get("recommended_transition_times") or transition_evidence.get("transition_times") or []
    scene_cuts = [float(item) for item in transition_times if 0 < float(item) < duration]
    hard_cut = scene_cuts[0] if scene_cuts else min(3.39, duration)
    # dense_timestamps() (unlike analysis_timestamps()) samples all the way to end_time with
    # no safety margin, so an end_time flush against the real duration makes ffmpeg try to grab
    # a frame past the last decodable frame and fail. Keep a small buffer before the true end.
    hard_cut = min(hard_cut, max(duration - 0.15, 0.1))

    _step(2)
    inspection = inspect_reference_video(template_id, reference_video, model, provider)
    _step(3)
    motion = inspect_motion_segment(
        f"{template_id}-opening",
        reference_video,
        0.0,
        hard_cut,
        0.2,
        model,
        provider,
    )
    _step(4)
    recipe = create_opening_recipe_from_report(
        f"{template_id}-opening-gallery-slide",
        Path(motion["report_path"]),
    )
    _step(5)
    transitions = classify_transitions(
        f"{template_id}",
        reference_video,
        inspection.get("scene_cuts", []),
        model=model,
        provider=provider,
    )
    _step(6)
    try:
        beats = detect_beat_grid(template_id, reference_video)
        beat_report = Path(beats["report_path"])
    except VideoEditorError:
        beat_report = None

    return {
        "inspection_report": Path(inspection["report_path"]),
        "motion_report": Path(motion["report_path"]),
        "recipe": Path(recipe["recipe_path"]),
        "transition_report": Path(transitions["report_path"]),
        "beat_report": beat_report,
    }


async def _save_upload(upload: UploadFile, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("wb") as handle:
        shutil.copyfileobj(upload.file, handle)


def _api_tmp_dir(name: str) -> Path:
    path = project_dir() / "tmp" / "api" / name
    path.mkdir(parents=True, exist_ok=True)
    return path


def _is_video_filename(filename: str | None) -> bool:
    if not filename:
        return False
    return Path(filename).suffix.lower() in VIDEO_EXTENSIONS


def _is_font_filename(filename: str | None) -> bool:
    if not filename:
        return False
    return Path(filename).suffix.lower() in FONT_EXTENSIONS


def _safe_id(value: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", value.strip()).strip("-").lower() or "template"


def _safe_filename(value: str) -> str:
    safe = re.sub(r"[^a-zA-Z0-9_.-]+", "-", value.strip()).strip("-")
    return safe or "upload.mp4"


def _font_library_path() -> Path:
    return project_dir() / "asset_library" / "fonts" / "library.json"


def _load_font_library() -> dict:
    path = _font_library_path()
    if not path.exists():
        return {"version": 1, "presets": []}
    return json.loads(path.read_text(encoding="utf-8"))


def _first_existing_font(font_stack: list[str]) -> Path | None:
    for raw_path in font_stack:
        path = Path(str(raw_path)).expanduser()
        if not path.is_absolute():
            path = project_dir() / path
        if path.exists():
            return path
    return None


def _load_unmatched_font_items() -> list[dict]:
    path = project_dir() / "tmp" / "font_unmatched" / "index.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def _opening_slot_end(template: dict) -> float:
    for slot in template.get("slots", []):
        if slot.get("id") == "opening_gallery_slide":
            return round(float(slot.get("end", 0) or 0), 2)
    return 0.0


def _sanitize_opening_params(params: dict) -> dict:
    allowed = {
        "brightness",
        "contrast",
        "motion_curve",
        "motion_power",
        "quad_end",
        "quad_start",
        "source_pan_end",
        "source_pan_start",
        "source_scale",
        "vignette",
        "vignette_strength",
    }
    return {key: value for key, value in params.items() if key in allowed}


def _deep_merge_dict(base: dict, updates: dict) -> dict:
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _deep_merge_dict(base[key], value)
        else:
            base[key] = value
    return base


def _audio_health(video_path: Path) -> dict:
    try:
        completed = subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-i",
                str(video_path),
                "-af",
                "volumedetect",
                "-f",
                "null",
                "-",
            ],
            cwd=project_dir(),
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {"has_audio": False, "is_silent": True, "mean_volume_db": None, "max_volume_db": None}

    output = completed.stderr + completed.stdout
    mean_match = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", output)
    max_match = re.search(r"max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", output)
    mean_volume = float(mean_match.group(1)) if mean_match else None
    max_volume = float(max_match.group(1)) if max_match else None
    has_audio = "Audio:" in output or mean_volume is not None or max_volume is not None
    is_silent = not has_audio or max_volume is None or max_volume <= -60.0
    return {
        "has_audio": has_audio,
        "is_silent": is_silent,
        "mean_volume_db": mean_volume,
        "max_volume_db": max_volume,
    }
