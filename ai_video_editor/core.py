from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any


VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"}


class VideoEditorError(RuntimeError):
    pass


@dataclass
class OpeningRule:
    type: str = "typewriter_text"
    text: str = "spend the day with me"
    duration: float = 2.4
    font_size: int = 54


@dataclass
class CuttingRule:
    average_shot_duration: float = 1.8
    beat_sync: bool = True
    max_output_duration: float = 30.0
    keep_first_scene: bool = True


@dataclass
class TransitionRule:
    type: str = "fade"
    duration: float = 0.18


@dataclass
class StyleProfile:
    name: str
    category: str = "vlog"
    reference_video: str | None = None
    description: str = ""
    opening: OpeningRule = field(default_factory=OpeningRule)
    cutting: CuttingRule = field(default_factory=CuttingRule)
    transition: TransitionRule = field(default_factory=TransitionRule)
    color_filter: str = "eq=contrast=1.04:saturation=1.08:brightness=0.02"
    output_aspect: str = "9:16"
    learned_metrics: dict[str, Any] = field(default_factory=dict)


def project_dir() -> Path:
    return Path(__file__).resolve().parents[1]


def load_dotenv(path: Path | None = None) -> None:
    env_path = path or project_dir() / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


def styles_dir() -> Path:
    path = project_dir() / "styles"
    path.mkdir(parents=True, exist_ok=True)
    return path


def reports_dir() -> Path:
    path = project_dir() / "reports"
    path.mkdir(parents=True, exist_ok=True)
    return path


def recipes_dir() -> Path:
    path = project_dir() / "recipes"
    path.mkdir(parents=True, exist_ok=True)
    return path


def manifests_dir() -> Path:
    path = project_dir() / "manifests"
    path.mkdir(parents=True, exist_ok=True)
    return path


def templates_dir() -> Path:
    path = project_dir() / "templates"
    path.mkdir(parents=True, exist_ok=True)
    return path


def style_path(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Style name cannot be empty.")
    return styles_dir() / f"{safe_name}.json"


def report_path(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Report name cannot be empty.")
    return reports_dir() / f"{safe_name}.json"


def recipe_path(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Recipe name cannot be empty.")
    return recipes_dir() / f"{safe_name}.json"


def manifest_path(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Manifest name cannot be empty.")
    return manifests_dir() / f"{safe_name}.json"


def template_dir(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Template name cannot be empty.")
    return templates_dir() / safe_name


def require_binary(binary: str) -> None:
    if not shutil.which(binary):
        raise VideoEditorError(f"Missing required binary: {binary}")


def ffmpeg_has_filter(name: str) -> bool:
    require_binary("ffmpeg")
    proc = run(["ffmpeg", "-hide_banner", "-filters"])
    return any(line.split()[1:2] == [name] for line in proc.stdout.splitlines())


def run(command: list[str]) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(command, text=True, capture_output=True)
    if proc.returncode != 0:
        raise VideoEditorError(proc.stderr.strip() or proc.stdout.strip())
    return proc


def probe_video(video_path: Path) -> dict[str, Any]:
    require_binary("ffprobe")
    data = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(video_path),
        ]
    )
    parsed = json.loads(data.stdout)
    video_stream = next((s for s in parsed["streams"] if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in parsed["streams"] if s.get("codec_type") == "audio"), None)
    if not video_stream:
        raise VideoEditorError(f"No video stream found in {video_path}")

    duration = float(parsed.get("format", {}).get("duration") or video_stream.get("duration") or 0)
    width = int(video_stream.get("width", 0))
    height = int(video_stream.get("height", 0))
    return {
        "duration": duration,
        "width": width,
        "height": height,
        "aspect_ratio": f"{width}:{height}" if width and height else "unknown",
        "has_audio": audio_stream is not None,
        "video_codec": video_stream.get("codec_name"),
        "audio_codec": audio_stream.get("codec_name") if audio_stream else None,
    }


def detect_scene_cuts(video_path: Path, threshold: float = 0.34) -> list[float]:
    require_binary("ffmpeg")
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(video_path),
            "-filter:v",
            f"select='gt(scene,{threshold})',showinfo",
            "-f",
            "null",
            "-",
        ],
        text=True,
        capture_output=True,
    )
    output = proc.stderr + proc.stdout
    cuts = sorted({float(match.group(1)) for match in re.finditer(r"pts_time:([0-9.]+)", output)})
    return cuts


def learn_style(
    name: str,
    reference_video: Path,
    category: str,
    opening_text: str,
    max_output_duration: float,
    use_ai: bool = False,
    model: str = "gpt-4.1",
) -> StyleProfile:
    load_dotenv()
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    if reference_video.suffix.lower() not in VIDEO_EXTENSIONS:
        raise VideoEditorError(f"Unsupported reference video extension: {reference_video.suffix}")

    metadata = probe_video(reference_video)
    cuts = detect_scene_cuts(reference_video)
    shot_durations = _shot_durations(metadata["duration"], cuts)
    average_shot = _clamp(_median(shot_durations) if shot_durations else 1.8, 0.7, 4.0)
    output_aspect = "9:16" if metadata["height"] >= metadata["width"] else "16:9"

    ai_result: dict[str, Any] | None = None
    if use_ai:
        from ai_video_editor.providers import analyze_style_with_openai

        frame_paths = extract_reference_frames(reference_video, metadata["duration"])
        try:
            ai_result = analyze_style_with_openai(
                name=name,
                category=category,
                opening_text=opening_text,
                max_output_duration=max_output_duration,
                metadata=metadata,
                scene_cuts=cuts,
                shot_durations=shot_durations,
                frame_paths=frame_paths,
                model=model,
            )
        finally:
            for frame_path in frame_paths:
                frame_path.unlink(missing_ok=True)

    profile = StyleProfile(
        name=name,
        category=ai_result.get("category", category) if ai_result else category,
        reference_video=str(reference_video),
        description=ai_result.get("description", f"Learned from {reference_video.name}.") if ai_result else f"Learned from {reference_video.name}.",
        opening=OpeningRule(**ai_result["opening"]) if ai_result else OpeningRule(text=opening_text),
        cutting=CuttingRule(
            **_merge_cutting(ai_result["cutting"], average_shot, max_output_duration)
        )
        if ai_result
        else CuttingRule(
            average_shot_duration=round(average_shot, 2),
            max_output_duration=max_output_duration,
        ),
        transition=TransitionRule(**ai_result["transition"]) if ai_result else TransitionRule(),
        color_filter=ai_result.get("color_filter", "eq=contrast=1.04:saturation=1.08:brightness=0.02")
        if ai_result
        else "eq=contrast=1.04:saturation=1.08:brightness=0.02",
        output_aspect=output_aspect,
        learned_metrics={
            "reference": metadata,
            "scene_cut_count": len(cuts),
            "scene_cuts_seconds": cuts[:80],
            "estimated_shot_durations": [round(x, 2) for x in shot_durations[:80]],
            "ai_enabled": use_ai,
            "ai_model": model if use_ai else None,
            "ai_notes": ai_result.get("notes", []) if ai_result else [],
        },
    )
    if ai_result:
        profile.output_aspect = ai_result.get("output_aspect", output_aspect)
    save_style(profile)
    return profile


def extract_reference_frames(video_path: Path, duration: float, count: int = 6) -> list[Path]:
    require_binary("ffmpeg")
    frame_dir = project_dir() / "tmp" / "frames"
    frame_dir.mkdir(parents=True, exist_ok=True)
    if duration <= 0:
        timestamps = [0]
    else:
        usable_count = max(1, count)
        step = duration / (usable_count + 1)
        timestamps = [round(step * (i + 1), 2) for i in range(usable_count)]

    paths: list[Path] = []
    for index, timestamp in enumerate(timestamps, start=1):
        path = frame_dir / f"{video_path.stem}-{index:02d}.jpg"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-ss",
                str(timestamp),
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-vf",
                "scale=512:-1",
                str(path),
            ]
        )
        paths.append(path)
    return paths


def inspect_reference_video(name: str, reference_video: Path, model: str = "gpt-4.1") -> dict[str, Any]:
    load_dotenv()
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    metadata = probe_video(reference_video)
    cuts = detect_scene_cuts(reference_video)
    timestamps = analysis_timestamps(metadata["duration"], cuts)
    frame_paths = extract_frames_at_timestamps(reference_video, timestamps, prefix=name)

    from ai_video_editor.providers import inspect_video_with_openai

    try:
        inspection = inspect_video_with_openai(
            metadata=metadata,
            scene_cuts=cuts,
            frame_paths=frame_paths,
            frame_timestamps=timestamps,
            model=model,
        )
    finally:
        for frame_path in frame_paths:
            frame_path.unlink(missing_ok=True)

    result = {
        "name": name,
        "reference_video": str(reference_video),
        "model": model,
        "metadata": metadata,
        "scene_cuts": cuts[:120],
        "sampled_timestamps": timestamps,
        "inspection": inspection,
    }
    path = report_path(name)
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    result["report_path"] = str(path)
    return result


def inspect_motion_segment(
    name: str,
    reference_video: Path,
    start_time: float,
    end_time: float,
    step: float = 0.2,
    model: str = "gpt-4.1",
) -> dict[str, Any]:
    load_dotenv()
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    if end_time <= start_time:
        raise VideoEditorError("end_time must be greater than start_time.")
    if step <= 0:
        raise VideoEditorError("step must be greater than 0.")

    metadata = probe_video(reference_video)
    duration = metadata["duration"]
    start = _clamp(start_time, 0, max(duration - 0.1, 0))
    end = _clamp(end_time, start + 0.1, duration)
    timestamps = dense_timestamps(start, end, step)
    frame_paths = extract_frames_at_timestamps(reference_video, timestamps, prefix=f"{name}-motion")

    from ai_video_editor.providers import inspect_motion_with_openai

    try:
        inspection = inspect_motion_with_openai(
            metadata=metadata,
            frame_paths=frame_paths,
            frame_timestamps=timestamps,
            start_time=start,
            end_time=end,
            model=model,
        )
    finally:
        for frame_path in frame_paths:
            frame_path.unlink(missing_ok=True)

    result = {
        "name": name,
        "reference_video": str(reference_video),
        "model": model,
        "metadata": metadata,
        "start_time": start,
        "end_time": end,
        "step": step,
        "sampled_timestamps": timestamps,
        "inspection": inspection,
    }
    path = report_path(f"{name}-motion")
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    result["report_path"] = str(path)
    return result


def create_opening_recipe_from_report(name: str, report_file: Path) -> dict[str, Any]:
    report_file = report_file.expanduser().resolve()
    if not report_file.exists():
        raise VideoEditorError(f"Report file does not exist: {report_file}")
    report = json.loads(report_file.read_text(encoding="utf-8"))
    inspection = report.get("inspection", {})
    params = inspection.get("recreate_parameters", {})
    dominant_motion = inspection.get("dominant_motion", {})
    segments = inspection.get("segments", [])
    metadata = report.get("metadata", {})

    duration = float(params.get("recommended_duration") or _segment_duration(segments, fallback=2.6))
    hard_cut_time = _first_hard_cut_time(segments, fallback=duration)
    canvas = _canvas_from_aspect(params.get("canvas_aspect") or metadata.get("aspect_ratio") or "720:960")
    recipe = {
        "name": name,
        "type": "opening_effect",
        "version": 1,
        "source_report": str(report_file),
        "summary": inspection.get("summary", ""),
        "canvas": canvas,
        "duration": round(max(duration, 0.1), 2),
        "timeline": [
            {
                "id": "photo_grid_scene",
                "type": "photo_grid_3d",
                "start": 0.0,
                "end": round(hard_cut_time, 2),
                "motion": {
                    "kind": dominant_motion.get("motion_type", "3D perspective move"),
                    "direction": dominant_motion.get("direction", "diagonal upward sweep"),
                    "easing": params.get("easing", "ease-in-out"),
                    "start_transform": _parse_transform(params.get("start_transform", "")),
                    "end_transform": _parse_transform(params.get("end_transform", "")),
                    "raw_start_transform": params.get("start_transform", ""),
                    "raw_end_transform": params.get("end_transform", ""),
                },
                "layers": [
                    {"id": "photo_grid", "type": "generated_grid", "rows": 5, "columns": 4, "gap": 14},
                    {"id": "grid_ui", "type": "ui_overlay", "items": _overlay_items(params.get("overlay_layers", []), scope="grid")},
                ],
            },
            {
                "id": "lock_screen_scene",
                "type": "lock_screen_overlay",
                "start": round(hard_cut_time, 2),
                "end": round(float(report.get("end_time", duration)), 2),
                "transition": "hard_cut",
                "layers": [
                    {"id": "lock_background", "type": "image_or_video_background", "motion": "subtle_scale_or_position_shift"},
                    {"id": "lock_ui", "type": "ui_overlay", "items": _overlay_items(params.get("overlay_layers", []), scope="lock")},
                ],
            },
        ],
        "implementation_plan": inspection.get("implementation_plan", []),
        "limitations": inspection.get("limitations", []),
    }

    path = recipe_path(name)
    path.write_text(json.dumps(recipe, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"recipe_path": str(path), "recipe": recipe}


def extract_template(
    name: str,
    reference_video: Path,
    inspection_report: Path,
    motion_report: Path,
    recipe_file: Path,
) -> dict[str, Any]:
    reference_video = reference_video.expanduser().resolve()
    inspection_report = inspection_report.expanduser().resolve()
    motion_report = motion_report.expanduser().resolve()
    recipe_file = recipe_file.expanduser().resolve()
    for path in (reference_video, inspection_report, motion_report, recipe_file):
        if not path.exists():
            raise VideoEditorError(f"Required template source does not exist: {path}")

    metadata = probe_video(reference_video)
    inspection_data = json.loads(inspection_report.read_text(encoding="utf-8"))
    motion_data = json.loads(motion_report.read_text(encoding="utf-8"))
    recipe = json.loads(recipe_file.read_text(encoding="utf-8"))
    template_root = template_dir(name)
    audio_dir = template_root / "audio"
    reports_out = template_root / "reports"
    recipes_out = template_root / "recipes"
    audio_dir.mkdir(parents=True, exist_ok=True)
    reports_out.mkdir(parents=True, exist_ok=True)
    recipes_out.mkdir(parents=True, exist_ok=True)

    audio_path = audio_dir / "reference_audio.m4a"
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-i",
            str(reference_video),
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            str(audio_path),
        ]
    )
    shutil.copy2(inspection_report, reports_out / "inspection.json")
    shutil.copy2(motion_report, reports_out / "motion_opening.json")
    shutil.copy2(recipe_file, recipes_out / "opening_gallery_slide.json")

    scene_cuts = inspection_data.get("scene_cuts", [])
    hard_cut = float(scene_cuts[0]) if scene_cuts else 3.39
    slots = _template_slots(scene_cuts, metadata["duration"])
    template = {
        "template_id": name,
        "version": 1,
        "reference_video": str(reference_video),
        "canvas": {
            "width": metadata["width"],
            "height": metadata["height"],
            "aspect_ratio": metadata["aspect_ratio"],
        },
        "timeline": {
            "duration": metadata["duration"],
            "fps": 30,
        },
        "assets": {
            "audio": "audio/reference_audio.m4a",
            "reports": {
                "inspection": "reports/inspection.json",
                "motion_opening": "reports/motion_opening.json",
            },
            "recipes": {
                "opening_gallery_slide": "recipes/opening_gallery_slide.json",
            },
        },
        "slots": slots,
        "text_layers": _template_text_layers(slots),
        "audio_layers": [
            {
                "id": "reference_audio",
                "type": "music_or_original_audio",
                "source": "audio/reference_audio.m4a",
                "start": 0.0,
                "end": round(metadata["duration"], 2),
                "replaceable": False,
            }
        ],
        "effects": [
            {
                "id": "opening_3d_gallery_slide",
                "type": "perspective_slide",
                "target_slot": "opening_gallery_slide",
                "start": 0.0,
                "end": round(hard_cut, 2),
                "recipe": "recipes/opening_gallery_slide.json",
                "params": recipe.get("timeline", [{}])[0].get("motion", {}),
            }
        ],
        "transitions": _template_transitions(scene_cuts),
        "source_analysis": {
            "inspection_summary": inspection_data.get("inspection", {}).get("summary", ""),
            "motion_summary": motion_data.get("inspection", {}).get("summary", ""),
        },
    }
    template_path = template_root / "template.json"
    template_path.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "template_dir": str(template_root),
        "template_path": str(template_path),
        "template": template,
    }


def render_recipe_preview(recipe_file: Path, output_video: Path, fps: int = 24) -> dict[str, Any]:
    require_binary("ffmpeg")
    recipe_file = recipe_file.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    if not recipe_file.exists():
        raise VideoEditorError(f"Recipe file does not exist: {recipe_file}")
    if fps <= 0:
        raise VideoEditorError("fps must be greater than 0.")

    recipe = json.loads(recipe_file.read_text(encoding="utf-8"))
    frame_dir = project_dir() / "tmp" / "preview_frames" / recipe_file.stem
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in frame_dir.glob("frame-*.png"):
        old_frame.unlink()

    canvas = recipe.get("canvas", {})
    width = int(canvas.get("width", 720))
    height = int(canvas.get("height", 960))
    total_duration = max(_timeline_end(recipe.get("timeline", [])), float(recipe.get("duration", 3.0)))
    frame_count = max(1, math.ceil(total_duration * fps))
    for index in range(frame_count):
        t = index / fps
        frame = _render_preview_frame(recipe, width, height, t)
        frame.save(frame_dir / f"frame-{index:05d}.png")

    output_video.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-framerate",
            str(fps),
            "-i",
            str(frame_dir / "frame-%05d.png"),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
    )
    return {
        "output": str(output_video),
        "recipe": str(recipe_file),
        "fps": fps,
        "frame_count": frame_count,
        "duration": round(frame_count / fps, 2),
    }


def create_asset_manifest(name: str, assets_dir_path: Path) -> dict[str, Any]:
    assets_dir_path = assets_dir_path.expanduser().resolve()
    if not assets_dir_path.exists():
        raise VideoEditorError(f"Assets directory does not exist: {assets_dir_path}")
    if not assets_dir_path.is_dir():
        raise VideoEditorError(f"Assets path is not a directory: {assets_dir_path}")

    files = [
        path
        for path in assets_dir_path.iterdir()
        if path.is_file() and path.suffix.lower() in VIDEO_EXTENSIONS
    ]
    files = sorted(files, key=lambda path: _natural_sort_key(path.name))
    assets = []
    for index, path in enumerate(files, start=1):
        metadata = probe_video(path)
        assets.append(
            {
                "slot": index,
                "path": str(path),
                "filename": path.name,
                "duration": metadata["duration"],
                "width": metadata["width"],
                "height": metadata["height"],
                "aspect_ratio": metadata["aspect_ratio"],
                "has_audio": metadata["has_audio"],
            }
        )

    manifest = {
        "name": name,
        "assets_dir": str(assets_dir_path),
        "order_mode": "filename",
        "asset_count": len(assets),
        "assets": assets,
    }
    path = manifest_path(name)
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    manifest["manifest_path"] = str(path)
    return manifest


def render_ordered_assets(manifest_file: Path, output_video: Path, max_clip_duration: float = 3.0) -> dict[str, Any]:
    require_binary("ffmpeg")
    manifest_file = manifest_file.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    if not manifest_file.exists():
        raise VideoEditorError(f"Manifest file does not exist: {manifest_file}")
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    assets = manifest.get("assets", [])
    if not assets:
        raise VideoEditorError("Manifest has no video assets.")

    segment_dir = project_dir() / "tmp" / "ordered_segments" / manifest_file.stem
    segment_dir.mkdir(parents=True, exist_ok=True)
    for old_segment in segment_dir.glob("segment-*.mp4"):
        old_segment.unlink()

    segment_paths = []
    for index, asset in enumerate(assets, start=1):
        source = Path(asset["path"])
        duration = min(float(asset.get("duration", max_clip_duration)), max_clip_duration)
        segment_path = segment_dir / f"segment-{index:03d}.mp4"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(source),
                "-t",
                str(duration),
                "-vf",
                "scale=720:960:force_original_aspect_ratio=increase,crop=720:960,setsar=1",
                "-r",
                "30",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "21",
                "-an",
                str(segment_path),
            ]
        )
        segment_paths.append(segment_path)

    concat_file = segment_dir / "concat.txt"
    concat_file.write_text("\n".join(f"file '{_concat_escape(path)}'" for path in segment_paths) + "\n", encoding="utf-8")
    output_video.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_file),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
    )
    return {
        "output": str(output_video),
        "manifest": str(manifest_file),
        "asset_count": len(assets),
        "max_clip_duration": max_clip_duration,
    }


def render_template_with_assets(
    recipe_file: Path,
    manifest_file: Path,
    output_video: Path,
    max_clip_duration: float = 3.0,
    use_template_audio: bool = True,
    use_template_text: bool = True,
) -> dict[str, Any]:
    require_binary("ffmpeg")
    recipe_file = recipe_file.expanduser().resolve()
    manifest_file = manifest_file.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    if not recipe_file.exists():
        raise VideoEditorError(f"Recipe file does not exist: {recipe_file}")
    if not manifest_file.exists():
        raise VideoEditorError(f"Manifest file does not exist: {manifest_file}")

    recipe = json.loads(recipe_file.read_text(encoding="utf-8"))
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    assets = manifest.get("assets", [])
    if not assets:
        raise VideoEditorError("Manifest has no video assets.")

    template_duration = max(_timeline_end(recipe.get("timeline", [])), float(recipe.get("duration", 3.0)))
    segment_dir = project_dir() / "tmp" / "template_segments" / f"{recipe_file.stem}-{manifest_file.stem}"
    segment_dir.mkdir(parents=True, exist_ok=True)
    for old_segment in segment_dir.glob("segment-*.mp4"):
        old_segment.unlink()

    segment_paths = []
    for index, asset in enumerate(assets, start=1):
        source = Path(asset["path"])
        duration = min(float(asset.get("duration", max_clip_duration)), template_duration if index == 1 else max_clip_duration)
        segment_path = segment_dir / f"segment-{index:03d}.mp4"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(source),
                "-t",
                str(duration),
                "-vf",
                _template_segment_filter(index),
                "-r",
                "30",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "21",
                "-an",
                str(segment_path),
            ]
        )
        segment_paths.append(segment_path)

    concat_file = segment_dir / "concat.txt"
    concat_file.write_text("\n".join(f"file '{_concat_escape(path)}'" for path in segment_paths) + "\n", encoding="utf-8")
    video_only = output_video.with_suffix(".video-only.mp4")
    output_video.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_file),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(video_only),
        ]
    )

    text_video = output_video.with_suffix(".text-video.mp4")
    if use_template_text:
        _apply_template_text_overlay(video_only, text_video)
        video_only.unlink(missing_ok=True)
        video_base = text_video
    else:
        video_base = video_only

    reference_audio = _reference_video_from_recipe(recipe)
    if use_template_audio and reference_audio and reference_audio.exists():
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(video_base),
                "-stream_loop",
                "-1",
                "-i",
                str(reference_audio),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0?",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(output_video),
            ]
        )
        video_base.unlink(missing_ok=True)
        audio_source = str(reference_audio)
    else:
        video_base.replace(output_video)
        audio_source = None

    return {
        "output": str(output_video),
        "recipe": str(recipe_file),
        "manifest": str(manifest_file),
        "asset_count": len(assets),
        "opening_slot": assets[0]["filename"],
        "template_audio": audio_source,
        "template_text": use_template_text,
        "max_clip_duration": max_clip_duration,
    }


def render_structured_template(
    template_file: Path,
    manifest_file: Path,
    output_video: Path,
    use_template_audio: bool = True,
    use_template_text: bool = True,
) -> dict[str, Any]:
    require_binary("ffmpeg")
    template_file = template_file.expanduser().resolve()
    manifest_file = manifest_file.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    if not manifest_file.exists():
        raise VideoEditorError(f"Manifest file does not exist: {manifest_file}")

    template = json.loads(template_file.read_text(encoding="utf-8"))
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    assets = manifest.get("assets", [])
    slots = [slot for slot in template.get("slots", []) if slot.get("replaceable", True)]
    if not assets:
        raise VideoEditorError("Manifest has no video assets.")
    if not slots:
        raise VideoEditorError("Template has no replaceable slots.")

    canvas = template.get("canvas", {})
    width = int(canvas.get("width", 720))
    height = int(canvas.get("height", 960))
    fps = int(template.get("timeline", {}).get("fps", 30))
    segment_dir = project_dir() / "tmp" / "structured_segments" / f"{template_file.parent.name}-{manifest_file.stem}"
    segment_dir.mkdir(parents=True, exist_ok=True)
    for old_segment in segment_dir.glob("segment-*.mp4"):
        old_segment.unlink()

    segment_paths = []
    slot_map: list[dict[str, Any]] = []
    for index, slot in enumerate(slots):
        asset = assets[min(index, len(assets) - 1)]
        source = Path(asset["path"])
        duration = max(0.1, float(slot["end"]) - float(slot["start"]))
        segment_path = segment_dir / f"segment-{index + 1:03d}-{slot['id']}.mp4"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(source),
                "-t",
                str(duration),
                "-vf",
                _structured_slot_filter(slot, width, height),
                "-r",
                str(fps),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "21",
                "-an",
                str(segment_path),
            ]
        )
        segment_paths.append(segment_path)
        slot_map.append({"slot_id": slot["id"], "asset": asset["filename"], "start": slot["start"], "end": slot["end"]})

    concat_file = segment_dir / "concat.txt"
    concat_file.write_text("\n".join(f"file '{_concat_escape(path)}'" for path in segment_paths) + "\n", encoding="utf-8")
    video_only = output_video.with_suffix(".structured-video-only.mp4")
    output_video.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_file),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(video_only),
        ]
    )

    text_video = output_video.with_suffix(".structured-text-video.mp4")
    if use_template_text:
        _apply_structured_text_overlay(video_only, text_video, template, fps=fps)
        video_only.unlink(missing_ok=True)
        video_base = text_video
    else:
        video_base = video_only

    audio_path = template_file.parent / template.get("assets", {}).get("audio", "")
    if use_template_audio and audio_path.exists():
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(video_base),
                "-stream_loop",
                "-1",
                "-i",
                str(audio_path),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0?",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(output_video),
            ]
        )
        video_base.unlink(missing_ok=True)
        audio_source = str(audio_path)
    else:
        video_base.replace(output_video)
        audio_source = None

    return {
        "output": str(output_video),
        "template": str(template_file),
        "manifest": str(manifest_file),
        "slot_map": slot_map,
        "template_audio": audio_source,
        "template_text": use_template_text,
    }


def dense_timestamps(start_time: float, end_time: float, step: float) -> list[float]:
    timestamps: list[float] = []
    current = start_time
    while current <= end_time + 0.001:
        timestamps.append(round(current, 2))
        current += step
    if not timestamps or timestamps[-1] < end_time:
        timestamps.append(round(end_time, 2))
    return sorted(set(timestamps))


def analysis_timestamps(duration: float, cuts: list[float], max_frames: int = 14) -> list[float]:
    dense_opening = [0.0, 0.35, 0.7, 1.05, 1.4, 1.8, 2.3, 3.0]
    timestamps = [t for t in dense_opening if t < duration - 0.1]
    timestamps.extend(cut for cut in cuts if 0.1 < cut < duration - 0.1)
    if duration > 0:
        for i in range(1, 7):
            timestamps.append(round(duration * i / 7, 2))
    deduped = sorted({round(_clamp(t, 0, max(duration - 0.1, 0)), 2) for t in timestamps})
    if len(deduped) <= max_frames:
        return deduped
    opening = [t for t in deduped if t <= 3.0]
    rest = [t for t in deduped if t > 3.0]
    remaining = max_frames - len(opening)
    if remaining <= 0:
        return opening[:max_frames]
    if len(rest) <= remaining:
        return opening + rest
    step = len(rest) / remaining
    sampled_rest = [rest[min(int(i * step), len(rest) - 1)] for i in range(remaining)]
    return sorted(opening + sampled_rest)


def extract_frames_at_timestamps(video_path: Path, timestamps: list[float], prefix: str) -> list[Path]:
    require_binary("ffmpeg")
    frame_dir = project_dir() / "tmp" / "frames"
    frame_dir.mkdir(parents=True, exist_ok=True)
    safe_prefix = re.sub(r"[^a-zA-Z0-9_-]+", "-", prefix.strip()).strip("-").lower() or video_path.stem
    paths: list[Path] = []
    for index, timestamp in enumerate(timestamps, start=1):
        path = frame_dir / f"{safe_prefix}-{index:02d}-{timestamp:.2f}.jpg"
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-ss",
                str(timestamp),
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-vf",
                "scale=512:-1",
                str(path),
            ]
        )
        paths.append(path)
    return paths


def save_style(profile: StyleProfile) -> Path:
    path = style_path(profile.name)
    path.write_text(json.dumps(asdict(profile), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def load_style(name: str) -> StyleProfile:
    path = style_path(name)
    if not path.exists():
        available = ", ".join(p.stem for p in styles_dir().glob("*.json")) or "none"
        raise VideoEditorError(f"Style not found: {name}. Available styles: {available}")
    data = json.loads(path.read_text(encoding="utf-8"))
    return StyleProfile(
        name=data["name"],
        category=data.get("category", "vlog"),
        reference_video=data.get("reference_video"),
        description=data.get("description", ""),
        opening=OpeningRule(**data.get("opening", {})),
        cutting=CuttingRule(**data.get("cutting", {})),
        transition=TransitionRule(**data.get("transition", {})),
        color_filter=data.get("color_filter", ""),
        output_aspect=data.get("output_aspect", "9:16"),
        learned_metrics=data.get("learned_metrics", {}),
    )


def list_styles() -> list[dict[str, Any]]:
    items = []
    for path in sorted(styles_dir().glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        items.append(
            {
                "file": str(path),
                "name": data.get("name", path.stem),
                "category": data.get("category", "unknown"),
                "description": data.get("description", ""),
            }
        )
    return items


def render_video(style_name: str, input_video: Path, output_video: Path) -> dict[str, Any]:
    require_binary("ffmpeg")
    style = load_style(style_name)
    input_video = input_video.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    output_video.parent.mkdir(parents=True, exist_ok=True)

    metadata = probe_video(input_video)
    cuts = detect_scene_cuts(input_video)
    timeline = build_timeline(metadata["duration"], cuts, style)
    concat_file = _make_concat_file(input_video, timeline, output_video.parent)

    temp_video = output_video.with_suffix(".rough.mp4")
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_file),
            "-c",
            "copy",
            str(temp_video),
        ]
    )

    video_filters = [_aspect_filter(style.output_aspect), style.color_filter]
    title_png: Path | None = None
    warnings: list[str] = []
    if style.opening.text:
        if ffmpeg_has_filter("overlay"):
            title_png = _make_title_png(style.opening, output_video.parent)
            warnings.append("Opening text rendered as a static title overlay. Typewriter reveal comes next.")
        else:
            warnings.append("Opening text skipped because this FFmpeg build does not include the overlay filter.")
    video_filter = ",".join(filter(None, video_filters))

    command = _render_command(temp_video, output_video, video_filter, title_png, style.opening.duration)
    try:
        run(command)
    except VideoEditorError:
        command_without_audio_filter = [part for part in command if part not in {"-af", "afade=t=in:st=0:d=0.25,afade=t=out:st=0:d=0.35"}]
        run(command_without_audio_filter)

    temp_video.unlink(missing_ok=True)
    concat_file.unlink(missing_ok=True)
    if title_png:
        title_png.unlink(missing_ok=True)
    return {
        "output": str(output_video),
        "style": style.name,
        "source": str(input_video),
        "source_duration": metadata["duration"],
        "timeline": timeline,
        "warnings": warnings,
    }


def build_timeline(duration: float, cuts: list[float], style: StyleProfile) -> list[dict[str, float]]:
    shot = style.cutting.average_shot_duration
    max_duration = min(style.cutting.max_output_duration, duration)
    anchors = [0.0] + [cut for cut in cuts if 0.5 < cut < duration - 0.5]
    if len(anchors) < 4:
        anchors = [i * shot for i in range(max(1, math.floor(duration / shot)))]

    segments: list[dict[str, float]] = []
    used = 0.0
    for start in anchors:
        if used >= max_duration:
            break
        segment_duration = min(shot, duration - start, max_duration - used)
        if segment_duration < 0.45:
            continue
        segments.append({"start": round(start, 2), "duration": round(segment_duration, 2)})
        used += segment_duration

    if not segments:
        segments.append({"start": 0.0, "duration": round(min(max_duration, duration), 2)})
    return segments


def _make_concat_file(input_video: Path, timeline: list[dict[str, float]], directory: Path) -> Path:
    path = directory / "timeline.concat.txt"
    lines: list[str] = []
    escaped = str(input_video).replace("'", "'\\''")
    for segment in timeline:
        lines.append(f"file '{escaped}'")
        lines.append(f"inpoint {segment['start']}")
        lines.append(f"outpoint {segment['start'] + segment['duration']}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _aspect_filter(aspect: str) -> str:
    if aspect == "16:9":
        return "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080"
    return "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920"


def _drawtext_filter(opening: OpeningRule) -> str:
    safe_text = opening.text.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")
    return (
        "drawtext="
        f"text='{safe_text}':"
        f"fontsize={opening.font_size}:"
        "fontcolor=white:"
        "box=1:"
        "boxcolor=black@0.28:"
        "boxborderw=28:"
        "x=(w-text_w)/2:"
        "y=h*0.16:"
        f"enable='between(t,0,{opening.duration})':"
        f"alpha='if(lt(t,{opening.duration}),1,0)'"
    )


def _render_command(
    temp_video: Path,
    output_video: Path,
    video_filter: str,
    title_png: Path | None,
    title_duration: float,
) -> list[str]:
    base = ["ffmpeg", "-hide_banner", "-y", "-i", str(temp_video)]
    maps: list[str] = []
    if title_png:
        base.extend(["-loop", "1", "-i", str(title_png)])
        filter_complex = (
            f"[0:v]{video_filter}[base];"
            f"[base][1:v]overlay=(W-w)/2:H*0.16:enable='between(t,0,{title_duration})'[v]"
        )
        maps = ["-filter_complex", filter_complex, "-map", "[v]", "-map", "0:a?"]
    else:
        maps = ["-vf", video_filter]

    return [
        *base,
        *maps,
        "-af",
        "afade=t=in:st=0:d=0.25,afade=t=out:st=0:d=0.35",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-shortest",
        "-movflags",
        "+faststart",
        str(output_video),
    ]


def _make_title_png(opening: OpeningRule, directory: Path) -> Path:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for title overlays. Install with: python3 -m pip install pillow") from exc

    width = 980
    height = 170
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    font = _load_font(opening.font_size)
    bbox = draw.textbbox((0, 0), opening.text, font=font)
    text_width = bbox[2] - bbox[0]
    text_height = bbox[3] - bbox[1]
    padding_x = 34
    padding_y = 24
    box_width = min(width - 20, text_width + padding_x * 2)
    box_height = text_height + padding_y * 2
    box_x = (width - box_width) // 2
    box_y = (height - box_height) // 2
    draw.rounded_rectangle(
        [box_x, box_y, box_x + box_width, box_y + box_height],
        radius=8,
        fill=(0, 0, 0, 78),
    )
    draw.text(
        ((width - text_width) / 2, (height - text_height) / 2 - 4),
        opening.text,
        font=font,
        fill=(255, 255, 255, 255),
    )
    path = directory / "opening-title.png"
    image.save(path)
    return path


def _load_font(size: int):
    from PIL import ImageFont

    candidates = [
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Helvetica.ttf",
        "/System/Library/Fonts/SFNS.ttf",
    ]
    for candidate in candidates:
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size=size)
    return ImageFont.load_default(size=size)


def _shot_durations(duration: float, cuts: list[float]) -> list[float]:
    points = [0.0] + cuts + [duration]
    return [points[i + 1] - points[i] for i in range(len(points) - 1) if points[i + 1] - points[i] > 0.25]


def _median(values: list[float]) -> float:
    values = sorted(values)
    mid = len(values) // 2
    if len(values) % 2:
        return values[mid]
    return (values[mid - 1] + values[mid]) / 2


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _canvas_from_aspect(aspect: str) -> dict[str, Any]:
    match = re.search(r"(\d+)\s*[:x]\s*(\d+)", aspect)
    if match:
        width = int(match.group(1))
        height = int(match.group(2))
        return {"width": width, "height": height, "aspect": f"{width}:{height}"}
    return {"width": 720, "height": 960, "aspect": "720:960"}


def _first_hard_cut_time(segments: list[dict[str, Any]], fallback: float) -> float:
    for segment in segments:
        text = " ".join(
            str(segment.get(key, ""))
            for key in ("time_window", "visual_state", "motion", "recreate_notes")
        ).lower()
        if "hard cut" in text or "abrupt" in text:
            parsed = _first_number(str(segment.get("time_window", "")))
            if parsed is not None:
                return parsed
    return fallback


def _segment_duration(segments: list[dict[str, Any]], fallback: float) -> float:
    if not segments:
        return fallback
    last_window = str(segments[-1].get("time_window", ""))
    numbers = [float(value) for value in re.findall(r"\d+(?:\.\d+)?", last_window)]
    if numbers:
        return max(numbers)
    return fallback


def _first_number(text: str) -> float | None:
    match = re.search(r"\d+(?:\.\d+)?", text)
    return float(match.group(0)) if match else None


def _parse_transform(text: str) -> dict[str, Any]:
    transform: dict[str, Any] = {}
    for key in ("x", "y", "z"):
        match = re.search(rf"\b{key}\s*=\s*([+-]?\d+(?:\.\d+)?)\s*(?:px)?", text, flags=re.IGNORECASE)
        if match:
            transform[key] = float(match.group(1))
    for key in ("rotationX", "rotationY", "rotationZ"):
        match = re.search(rf"\b{key}\s*=\s*([+-]?\d+(?:\.\d+)?)\s*deg", text, flags=re.IGNORECASE)
        if match:
            transform[key] = float(match.group(1))
    if "perspective" in text.lower() or "skew" in text.lower():
        transform["perspective"] = True
    return transform


def _overlay_items(layers: list[str], scope: str) -> list[str]:
    lowered = [(layer, layer.lower()) for layer in layers]
    if scope == "grid":
        items = [layer for layer, lower in lowered if "grid" in lower or "bar" in lower or "app" in lower]
        return items or ["bottom app bar", "grid labels/numbers"]
    items = [layer for layer, lower in lowered if "lock" in lower or "clock" in lower or "date" in lower or "music" in lower]
    return items or ["clock/date", "music widget"]


def _timeline_end(timeline: list[dict[str, Any]]) -> float:
    if not timeline:
        return 0.0
    return max(float(item.get("end", 0)) for item in timeline)


def _render_preview_frame(recipe: dict[str, Any], width: int, height: int, t: float):
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for recipe previews. Install with: python3 -m pip install pillow") from exc

    timeline = recipe.get("timeline", [])
    lock_scene = next((item for item in timeline if item.get("type") == "lock_screen_overlay"), None)
    lock_start = float(lock_scene.get("start", recipe.get("duration", 2.6))) if lock_scene else float(recipe.get("duration", 2.6))
    if t >= lock_start:
        return _render_lock_preview(width, height, t - lock_start)

    grid_scene = next((item for item in timeline if item.get("type") == "photo_grid_3d"), {})
    scene_end = float(grid_scene.get("end", lock_start))
    progress = _ease_in_out(_clamp(t / max(scene_end, 0.1), 0, 1))
    image = Image.new("RGB", (width, height), (14, 14, 18))
    grid = _make_placeholder_grid(width, height)

    y_shift = int(_lerp(220, -600, progress))
    x_shift = int(_lerp(130, -90, progress))
    scale = _lerp(1.18, 0.96, progress)
    grid_width = int(grid.width * scale)
    grid_height = int(grid.height * scale)
    grid = grid.resize((grid_width, grid_height))
    skewed = _pseudo_perspective_grid(grid)
    image.paste(skewed, (x_shift, y_shift), skewed)
    draw = ImageDraw.Draw(image)
    _draw_grid_ui(draw, width, height)
    font = _load_font(28)
    draw.text((24, 28), "Gallery", font=font, fill=(255, 255, 255))
    draw.text((width - 128, 28), "Cancel", font=font, fill=(255, 255, 255))
    return image


def _make_placeholder_grid(width: int, height: int):
    from PIL import Image, ImageDraw

    grid_width = int(width * 1.45)
    grid_height = int(height * 2.0)
    image = Image.new("RGBA", (grid_width, grid_height), (20, 22, 28, 255))
    draw = ImageDraw.Draw(image)
    palette = [
        (238, 92, 92),
        (246, 192, 88),
        (94, 199, 132),
        (91, 154, 241),
        (185, 116, 232),
        (242, 130, 173),
        (97, 210, 220),
        (230, 230, 120),
    ]
    gap = 16
    columns = 4
    tile_w = (grid_width - gap * (columns + 1)) // columns
    tile_h = int(tile_w * 1.22)
    index = 0
    y = gap
    while y < grid_height:
        for col in range(columns):
            x = gap + col * (tile_w + gap)
            color = palette[index % len(palette)]
            draw.rounded_rectangle([x, y, x + tile_w, y + tile_h], radius=16, fill=color)
            draw.rectangle([x + 16, y + tile_h - 48, x + tile_w - 16, y + tile_h - 18], fill=(255, 255, 255, 120))
            draw.text((x + 18, y + 16), f"{index + 1:02d}", fill=(255, 255, 255, 235))
            index += 1
        y += tile_h + gap
    return image


def _pseudo_perspective_grid(image):
    width, height = image.size
    top_width = int(width * 0.72)
    bottom_width = int(width * 1.02)
    compressed = image.resize((bottom_width, int(height * 0.78)))
    canvas_width = bottom_width + 140
    canvas_height = compressed.height + 80
    from PIL import Image

    canvas = Image.new("RGBA", (canvas_width, canvas_height), (0, 0, 0, 0))
    canvas.paste(compressed, (70, 30), compressed)
    top_crop = canvas.crop(((canvas_width - top_width) // 2, 0, (canvas_width + top_width) // 2, canvas_height))
    canvas.alpha_composite(top_crop.resize((canvas_width, canvas_height)), (0, 0))
    return canvas.rotate(-10, expand=True, resample=Image.Resampling.BICUBIC)


def _draw_grid_ui(draw, width: int, height: int) -> None:
    draw.rounded_rectangle([0, height - 104, width, height + 18], radius=28, fill=(245, 245, 245))
    draw.rounded_rectangle([28, height - 78, 120, height - 28], radius=14, fill=(30, 30, 34))
    draw.rounded_rectangle([146, height - 78, 238, height - 28], radius=14, fill=(30, 30, 34))
    draw.rounded_rectangle([width - 190, height - 78, width - 30, height - 28], radius=20, fill=(30, 30, 34))


def _render_lock_preview(width: int, height: int, local_t: float):
    from PIL import Image, ImageDraw

    image = Image.new("RGB", (width, height), (18, 20, 28))
    draw = ImageDraw.Draw(image)
    scale = 1 + min(local_t, 0.5) * 0.04
    bg_w = int(width * scale)
    bg_h = int(height * scale)
    bg = Image.new("RGB", (bg_w, bg_h), (34, 38, 52))
    bg_draw = ImageDraw.Draw(bg)
    bg_draw.ellipse([bg_w * 0.15, bg_h * 0.28, bg_w * 0.85, bg_h * 0.98], fill=(82, 74, 110))
    image.paste(bg, ((width - bg_w) // 2, (height - bg_h) // 2))
    font_large = _load_font(92)
    font_medium = _load_font(30)
    font_small = _load_font(24)
    draw.text((width / 2 - 112, 96), "02:31", font=font_large, fill=(255, 255, 255))
    draw.text((width / 2 - 108, 206), "Dec 1  Mon", font=font_medium, fill=(245, 245, 245))
    draw.rounded_rectangle([70, height - 238, width - 70, height - 116], radius=24, fill=(245, 245, 245))
    draw.rounded_rectangle([96, height - 212, 166, height - 142], radius=14, fill=(72, 82, 130))
    draw.text((186, height - 206), "luther", font=font_medium, fill=(20, 20, 24))
    draw.text((186, height - 166), "Kendrick Lamar & SZA", font=font_small, fill=(92, 92, 98))
    return image


def _ease_in_out(value: float) -> float:
    return value * value * (3 - 2 * value)


def _lerp(start: float, end: float, progress: float) -> float:
    return start + (end - start) * progress


def _natural_sort_key(value: str) -> list[Any]:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", value)]


def _concat_escape(path: Path) -> str:
    return str(path).replace("'", "'\\''")


def _template_segment_filter(index: int) -> str:
    base = "scale=720:960:force_original_aspect_ratio=increase,crop=720:960,setsar=1"
    if index != 1:
        return base
    return (
        "scale=900:1200:force_original_aspect_ratio=increase,"
        "crop=900:1200,"
        "rotate=-0.17:ow=rotw(iw):oh=roth(ih):fillcolor=black,"
        "scale=820:1093:force_original_aspect_ratio=increase,"
        "crop=720:960,setsar=1"
    )


def _structured_slot_filter(slot: dict[str, Any], width: int, height: int) -> str:
    base = f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1"
    if slot.get("id") != "opening_gallery_slide":
        return base
    larger_w = int(width * 1.25)
    larger_h = int(height * 1.25)
    return (
        f"scale={larger_w}:{larger_h}:force_original_aspect_ratio=increase,"
        f"crop={larger_w}:{larger_h},"
        "rotate=-0.17:ow=rotw(iw):oh=roth(ih):fillcolor=black,"
        f"scale={int(width * 1.14)}:{int(height * 1.14)}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height},setsar=1"
    )


def _apply_template_text_overlay(input_video: Path, output_video: Path, fps: int = 30) -> None:
    metadata = probe_video(input_video)
    duration = float(metadata["duration"])
    width = int(metadata["width"])
    height = int(metadata["height"])
    overlay_dir = project_dir() / "tmp" / "text_overlay_frames" / input_video.stem
    overlay_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in overlay_dir.glob("overlay-*.png"):
        old_frame.unlink()

    frame_count = max(1, math.ceil(duration * fps))
    for index in range(frame_count):
        t = index / fps
        frame = _render_template_text_frame(width, height, t)
        frame.save(overlay_dir / f"overlay-{index:05d}.png")

    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-i",
            str(input_video),
            "-framerate",
            str(fps),
            "-i",
            str(overlay_dir / "overlay-%05d.png"),
            "-filter_complex",
            "[0:v]setpts=PTS-STARTPTS[base];[1:v]format=rgba,setpts=PTS-STARTPTS[ov];[base][ov]overlay=0:0:format=auto[v]",
            "-map",
            "[v]",
            "-t",
            str(duration),
            "-r",
            str(fps),
            "-fps_mode",
            "cfr",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "21",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
    )


def _apply_structured_text_overlay(input_video: Path, output_video: Path, template: dict[str, Any], fps: int = 30) -> None:
    metadata = probe_video(input_video)
    duration = float(metadata["duration"])
    width = int(metadata["width"])
    height = int(metadata["height"])
    frame_dir = project_dir() / "tmp" / "structured_burn_frames" / input_video.stem
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in frame_dir.glob("*.png"):
        old_frame.unlink()

    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-i",
            str(input_video),
            "-vf",
            f"fps={fps}",
            str(frame_dir / "base-%05d.png"),
        ]
    )

    text_layers = template.get("text_layers", [])
    base_frames = sorted(frame_dir.glob("base-*.png"))
    try:
        from PIL import Image
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for structured text rendering. Install with: python3 -m pip install pillow") from exc

    for index, base_frame_path in enumerate(base_frames):
        t = index / fps
        base = Image.open(base_frame_path).convert("RGBA")
        overlay = _render_structured_text_frame(width, height, t, text_layers)
        composed = Image.alpha_composite(base, overlay).convert("RGB")
        composed.save(frame_dir / f"composed-{index + 1:05d}.png")

    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-framerate",
            str(fps),
            "-i",
            str(frame_dir / "composed-%05d.png"),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "21",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
    )


def _render_structured_text_frame(width: int, height: int, t: float, text_layers: list[dict[str, Any]]):
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    for layer in text_layers:
        if not (float(layer.get("start", 0)) <= t < float(layer.get("end", 0))):
            continue
        style = layer.get("style", {})
        if style.get("type") == "rounded_music_card":
            _draw_music_card_layer(draw, width, height, layer.get("text", ""))
            continue
        text = str(layer.get("text", ""))
        font_size = int(style.get("font_size", 42))
        color = _hex_to_rgba(style.get("color", "#ffffff"))
        position = style.get("position", {})
        x = _resolve_position(position.get("x", 0), width, text=text, font_size=font_size)
        y = _resolve_position(position.get("y", 0), height)
        if style.get("shadow"):
            font = _load_font(font_size)
            draw.text((x + 3, y + 3), text, font=font, fill=(0, 0, 0, 160))
            draw.text((x, y), text, font=font, fill=color)
        else:
            font = _load_font(font_size)
            draw.text((x, y), text, font=font, fill=color)
    return image


def _draw_music_card_layer(draw, width: int, height: int, text: str) -> None:
    lines = text.splitlines() or ["luther", "Kendrick Lamar & SZA"]
    title = lines[0]
    subtitle = lines[1] if len(lines) > 1 else ""
    font_medium = _load_font(28)
    font_small = _load_font(22)
    draw.rounded_rectangle([70, height - 238, width - 70, height - 116], radius=24, fill=(255, 255, 255, 238))
    draw.rounded_rectangle([96, height - 212, 166, height - 142], radius=14, fill=(72, 82, 130, 255))
    draw.text((186, height - 206), title, font=font_medium, fill=(20, 20, 24, 255))
    draw.text((186, height - 166), subtitle, font=font_small, fill=(92, 92, 98, 255))


def _resolve_position(value: Any, size: int, text: str = "", font_size: int = 0) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str):
        if value == "center":
            return size // 2 - _estimate_text_width(text, font_size) // 2
        if value.startswith("right-"):
            return size - int(float(value.split("-", 1)[1]))
        if value.startswith("bottom-"):
            return size - int(float(value.split("-", 1)[1]))
    return 0


def _estimate_text_width(text: str, font_size: int) -> int:
    return int(len(text) * font_size * 0.55)


def _hex_to_rgba(value: str) -> tuple[int, int, int, int]:
    value = value.lstrip("#")
    if len(value) != 6:
        return (255, 255, 255, 255)
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), 255)


def _render_template_text_frame(width: int, height: int, t: float):
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    if 2.6 <= t < 3.5:
        font_large = _load_font(86)
        font_medium = _load_font(28)
        font_small = _load_font(22)
        draw.text((width / 2 - 110, 88), "02:31", font=font_large, fill=(255, 255, 255, 245))
        draw.text((width / 2 - 96, 190), "Dec 1  Mon", font=font_medium, fill=(255, 255, 255, 230))
        draw.rounded_rectangle([70, height - 238, width - 70, height - 116], radius=24, fill=(255, 255, 255, 238))
        draw.rounded_rectangle([96, height - 212, 166, height - 142], radius=14, fill=(72, 82, 130, 255))
        draw.text((186, height - 206), "luther", font=font_medium, fill=(20, 20, 24, 255))
        draw.text((186, height - 166), "Kendrick Lamar & SZA", font=font_small, fill=(92, 92, 98, 255))
    if 6.4 <= t < 8.7:
        _draw_pop_text(draw, "Baby", 96, 120, fill=(255, 220, 54, 255))
        _draw_pop_text(draw, "You", width - 220, 188, fill=(255, 255, 255, 255))
    if 8.8 <= t < 11.0:
        _draw_pop_text(draw, "When I'm", 92, 132, fill=(255, 220, 54, 255))
    return image


def _draw_pop_text(draw, text: str, x: int, y: int, fill: tuple[int, int, int, int]) -> None:
    font = _load_font(54)
    shadow = (0, 0, 0, 160)
    draw.text((x + 3, y + 3), text, font=font, fill=shadow)
    draw.text((x, y), text, font=font, fill=fill)


def _reference_video_from_recipe(recipe: dict[str, Any]) -> Path | None:
    source_report = recipe.get("source_report")
    if not source_report:
        return None
    report_path_value = Path(source_report).expanduser()
    if not report_path_value.exists():
        return None
    try:
        report = json.loads(report_path_value.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    reference_video = report.get("reference_video")
    return Path(reference_video).expanduser() if reference_video else None


def _template_slots(scene_cuts: list[float], duration: float) -> list[dict[str, Any]]:
    boundaries = [0.0] + [float(cut) for cut in scene_cuts[:6]] + [duration]
    slots = [
        {
            "id": "opening_gallery_slide",
            "type": "video",
            "start": 0.0,
            "end": round(boundaries[1] if len(boundaries) > 1 else 3.39, 2),
            "replaceable": True,
            "expected_content": "gallery screen recording or generated gallery grid",
            "fit": "cover",
        },
        {
            "id": "lock_screen_background",
            "type": "image_or_video",
            "start": round(boundaries[1] if len(boundaries) > 1 else 3.39, 2),
            "end": round(boundaries[2] if len(boundaries) > 2 else 5.09, 2),
            "replaceable": True,
            "expected_content": "lock screen or still background for time/music card",
            "fit": "cover",
        },
        {
            "id": "main_scene_01",
            "type": "video",
            "start": round(boundaries[2] if len(boundaries) > 2 else 5.09, 2),
            "end": round(boundaries[4] if len(boundaries) > 4 else 6.49, 2),
            "replaceable": True,
            "expected_content": "selfie, body detail, or lifestyle clip",
            "fit": "cover",
        },
        {
            "id": "lyric_scene_01",
            "type": "video",
            "start": round(boundaries[4] if len(boundaries) > 4 else 6.49, 2),
            "end": round(boundaries[6] if len(boundaries) > 6 else 9.03, 2),
            "replaceable": True,
            "expected_content": "clip that can carry Baby / You lyric overlay",
            "fit": "cover",
        },
        {
            "id": "lyric_scene_02",
            "type": "video",
            "start": round(boundaries[6] if len(boundaries) > 6 else 9.03, 2),
            "end": round(min(duration, 12.48), 2),
            "replaceable": True,
            "expected_content": "clip that can carry When I'm lyric overlay",
            "fit": "cover",
        },
    ]
    return [slot for slot in slots if slot["end"] > slot["start"]]


def _template_text_layers(slots: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    slot_map = {slot["id"]: slot for slot in (slots or [])}
    lock_start = float(slot_map.get("lock_screen_background", {}).get("start", 2.7))
    lock_end = float(slot_map.get("lock_screen_background", {}).get("end", 3.39))
    lyric_01_start = float(slot_map.get("lyric_scene_01", {}).get("start", 6.49))
    lyric_01_end = float(slot_map.get("lyric_scene_01", {}).get("end", 8.56))
    lyric_02_start = float(slot_map.get("lyric_scene_02", {}).get("start", 9.03))
    lyric_02_end = float(slot_map.get("lyric_scene_02", {}).get("end", 12.48))
    return [
        {
            "id": "lock_time",
            "text": "02:31",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "style": {"font_size": 86, "color": "#ffffff", "position": {"x": "center", "y": 88}},
            "animation": {"type": "static"},
        },
        {
            "id": "lock_date",
            "text": "Dec 1 Mon",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "style": {"font_size": 28, "color": "#ffffff", "position": {"x": "center", "y": 190}},
            "animation": {"type": "static"},
        },
        {
            "id": "music_card",
            "text": "luther\nKendrick Lamar & SZA",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "style": {"type": "rounded_music_card", "position": {"x": 70, "y": "bottom-238"}},
            "animation": {"type": "static"},
        },
        {
            "id": "lyric_baby",
            "text": "Baby",
            "start": round(lyric_01_start, 2),
            "end": round(lyric_01_end, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": True,
            "style": {"font_size": 54, "color": "#ffdc36", "position": {"x": 96, "y": 120}, "shadow": True},
            "animation": {"type": "pop_in"},
        },
        {
            "id": "lyric_you",
            "text": "You",
            "start": round(lyric_01_start, 2),
            "end": round(lyric_01_end, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": True,
            "style": {"font_size": 54, "color": "#ffffff", "position": {"x": "right-220", "y": 188}, "shadow": True},
            "animation": {"type": "pop_in"},
        },
        {
            "id": "lyric_when_im",
            "text": "When I'm",
            "start": round(lyric_02_start, 2),
            "end": round(lyric_02_end, 2),
            "target_slot": "lyric_scene_02",
            "replaceable": True,
            "style": {"font_size": 54, "color": "#ffdc36", "position": {"x": 92, "y": 132}, "shadow": True},
            "animation": {"type": "pop_in"},
        },
    ]


def _template_transitions(scene_cuts: list[float]) -> list[dict[str, Any]]:
    return [{"at": round(float(cut), 2), "type": "hard_cut"} for cut in scene_cuts]


def _merge_cutting(ai_cutting: dict[str, Any], fallback_average_shot: float, fallback_max_duration: float) -> dict[str, Any]:
    return {
        "average_shot_duration": round(
            _clamp(float(ai_cutting.get("average_shot_duration", fallback_average_shot)), 0.7, 4.0),
            2,
        ),
        "beat_sync": bool(ai_cutting.get("beat_sync", True)),
        "max_output_duration": float(ai_cutting.get("max_output_duration", fallback_max_duration)),
        "keep_first_scene": bool(ai_cutting.get("keep_first_scene", True)),
    }
