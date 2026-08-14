from __future__ import annotations

import json
import hashlib
import math
import os
import re
import shutil
import struct
import subprocess
import time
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


def asset_library_dir() -> Path:
    return project_dir() / "asset_library"


def load_asset_library() -> dict[str, Any]:
    library_path = asset_library_dir() / "library.json"
    if not library_path.exists():
        return {"version": 1, "components": []}
    library = json.loads(library_path.read_text(encoding="utf-8"))
    components: dict[str, Any] = {}
    for item in library.get("components", []):
        component_path = asset_library_dir() / item.get("path", "")
        if not component_path.exists():
            continue
        component = json.loads(component_path.read_text(encoding="utf-8"))
        components[component["id"]] = component
    library["component_map"] = components
    return library


def load_transition_library() -> dict[str, Any]:
    library_path = asset_library_dir() / "transitions" / "library.json"
    if not library_path.exists():
        return {"version": 1, "transitions": [], "transition_map": {}}
    library = json.loads(library_path.read_text(encoding="utf-8"))
    library["transition_map"] = {item["id"]: item for item in library.get("transitions", [])}
    return library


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


def detect_audio_peaks(video_path: Path, window_seconds: float = 0.06, min_gap_seconds: float = 0.18) -> list[dict[str, Any]]:
    require_binary("ffmpeg")
    sample_rate = 22050
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-v",
            "error",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "f32le",
            "pipe:1",
        ],
        capture_output=True,
    )
    if proc.returncode != 0 or not proc.stdout:
        return []

    sample_count = len(proc.stdout) // 4
    samples = struct.unpack(f"<{sample_count}f", proc.stdout[: sample_count * 4])
    window_size = max(1, int(sample_rate * window_seconds))
    windows: list[tuple[float, float]] = []
    for offset in range(0, sample_count, window_size):
        chunk = samples[offset : offset + window_size]
        if not chunk:
            continue
        rms = math.sqrt(sum(value * value for value in chunk) / len(chunk))
        windows.append((offset / sample_rate, rms))
    if len(windows) < 3:
        return []

    levels = [level for _, level in windows]
    sorted_levels = sorted(levels)
    percentile_index = min(len(sorted_levels) - 1, int(len(sorted_levels) * 0.78))
    threshold = max(sorted_levels[percentile_index], (sum(levels) / len(levels)) * 1.25)
    peaks: list[dict[str, Any]] = []
    last_peak = -999.0
    max_level = max(levels) or 1.0
    for index in range(1, len(windows) - 1):
        at, level = windows[index]
        prev_level = windows[index - 1][1]
        next_level = windows[index + 1][1]
        if level < threshold or level < prev_level or level < next_level:
            continue
        if at - last_peak < min_gap_seconds:
            if peaks and level > peaks[-1]["raw_level"]:
                peaks[-1] = {
                    "type": "audio_peak",
                    "at": round(at, 3),
                    "strength": round(level / max_level, 3),
                    "raw_level": level,
                }
                last_peak = at
            continue
        peaks.append({"type": "audio_peak", "at": round(at, 3), "strength": round(level / max_level, 3), "raw_level": level})
        last_peak = at
    for peak in peaks:
        peak.pop("raw_level", None)
    return peaks


def detect_audio_events(video_path: Path) -> list[dict[str, Any]]:
    peaks = detect_audio_peaks(video_path)
    onsets = detect_audio_onsets(video_path)
    events = peaks + onsets
    events.sort(key=lambda item: (float(item.get("at", 0)), item.get("type", "")))
    merged: list[dict[str, Any]] = []
    for event in events:
        at = float(event["at"])
        if merged and abs(float(merged[-1]["at"]) - at) < 0.025:
            if float(event.get("strength", 0)) > float(merged[-1].get("strength", 0)):
                merged[-1] = event
            continue
        merged.append(event)
    return merged


def detect_audio_onsets(video_path: Path, window_seconds: float = 0.02, min_gap_seconds: float = 0.16) -> list[dict[str, Any]]:
    require_binary("ffmpeg")
    sample_rate = 22050
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-v",
            "error",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "f32le",
            "pipe:1",
        ],
        capture_output=True,
    )
    if proc.returncode != 0 or not proc.stdout:
        return []

    sample_count = len(proc.stdout) // 4
    samples = struct.unpack(f"<{sample_count}f", proc.stdout[: sample_count * 4])
    window_size = max(1, int(sample_rate * window_seconds))
    windows: list[tuple[float, float]] = []
    for offset in range(0, sample_count, window_size):
        chunk = samples[offset : offset + window_size]
        if not chunk:
            continue
        rms = math.sqrt(sum(value * value for value in chunk) / len(chunk))
        windows.append((offset / sample_rate, rms))
    if len(windows) < 8:
        return []

    diffs: list[tuple[float, float, float]] = []
    for index in range(3, len(windows) - 1):
        at, level = windows[index]
        previous = sum(value for _, value in windows[index - 3 : index]) / 3
        diff = max(0.0, level - previous)
        diffs.append((at, level, diff))
    positive_diffs = sorted(diff for _, _, diff in diffs if diff > 0)
    if not positive_diffs:
        return []
    threshold = max(positive_diffs[int(len(positive_diffs) * 0.72)], 0.035)
    max_diff = max(positive_diffs) or 1.0
    onsets: list[dict[str, Any]] = []
    last_onset = -999.0
    for at, level, diff in diffs:
        if diff < threshold:
            continue
        if onsets and at - last_onset < min_gap_seconds:
            if diff > onsets[-1]["raw_diff"]:
                onsets[-1] = {
                    "type": "audio_onset",
                    "at": round(at, 3),
                    "strength": round(diff / max_diff, 3),
                    "level": round(level, 4),
                    "raw_diff": diff,
                }
                last_onset = at
            continue
        onsets.append({"type": "audio_onset", "at": round(at, 3), "strength": round(diff / max_diff, 3), "level": round(level, 4), "raw_diff": diff})
        last_onset = at
    for onset in onsets:
        onset.pop("raw_diff", None)
    return onsets


def inspect_transition_points(
    reference_video: Path,
    scene_threshold: float = 0.18,
    frame_fps: float = 6.0,
) -> dict[str, Any]:
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    metadata = probe_video(reference_video)
    scene_cuts = detect_scene_cuts(reference_video, threshold=scene_threshold)
    frame_changes = detect_frame_change_points(reference_video, fps=frame_fps)
    audio_events = detect_audio_events(reference_video)
    candidates = _fuse_transition_candidates(scene_cuts, frame_changes, audio_events)
    recommended = _recommended_transition_candidates(candidates)
    return {
        "reference_video": str(reference_video),
        "duration": metadata["duration"],
        "method": {
            "visual_primary": ["ffmpeg scene score", "sampled frame difference"],
            "audio_support": ["audio_onset", "audio_peak"],
            "rule": "visual change creates/schedules the cut; audio only increases confidence.",
        },
        "scene_cut_count": len(scene_cuts),
        "frame_change_count": len(frame_changes),
        "audio_event_count": len(audio_events),
        "transitions": candidates,
        "transition_times": [item["at"] for item in candidates],
        "recommended_transitions": recommended,
        "recommended_transition_times": [item["at"] for item in recommended],
    }


def detect_frame_change_points(video_path: Path, fps: float = 6.0) -> list[dict[str, Any]]:
    require_binary("ffmpeg")
    try:
        from PIL import Image, ImageChops, ImageStat
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for frame change detection. Install with: python3 -m pip install pillow") from exc

    frame_dir = project_dir() / "tmp" / "transition_frames" / _safe_id(video_path.stem)
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in frame_dir.glob("frame-*.jpg"):
        old_frame.unlink()
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-i",
            str(video_path),
            "-vf",
            f"fps={fps},scale=160:-1",
            str(frame_dir / "frame-%05d.jpg"),
        ]
    )
    frames = sorted(frame_dir.glob("frame-*.jpg"))
    if len(frames) < 3:
        return []

    diffs: list[tuple[float, float]] = []
    previous = Image.open(frames[0]).convert("L")
    for index, frame_path in enumerate(frames[1:], start=1):
        current = Image.open(frame_path).convert("L")
        diff = ImageChops.difference(previous, current)
        mean_diff = float(ImageStat.Stat(diff).mean[0]) / 255.0
        diffs.append((index / fps, mean_diff))
        previous = current
    values = sorted(value for _, value in diffs)
    if not values:
        return []
    threshold = max(values[int(len(values) * 0.86)], 0.075)
    max_diff = max(values) or 1.0
    changes: list[dict[str, Any]] = []
    last_at = -999.0
    for at, value in diffs:
        if value < threshold:
            continue
        if changes and at - last_at < 0.28:
            if value > float(changes[-1].get("raw_score", 0)):
                changes[-1] = {
                    "type": "frame_change",
                    "at": round(at, 3),
                    "visual_score": round(value / max_diff, 3),
                    "raw_score": value,
                }
                last_at = at
            continue
        changes.append({"type": "frame_change", "at": round(at, 3), "visual_score": round(value / max_diff, 3), "raw_score": value})
        last_at = at
    for change in changes:
        change.pop("raw_score", None)
    return changes


def learn_style(
    name: str,
    reference_video: Path,
    category: str,
    opening_text: str,
    max_output_duration: float,
    use_ai: bool = False,
    model: str = "gpt-4.1",
    provider: str = "openai",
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
        from ai_video_editor.providers import analyze_style_with_gemini, analyze_style_with_openai

        analyze_fn = analyze_style_with_gemini if provider == "gemini" else analyze_style_with_openai
        frame_paths = extract_reference_frames(reference_video, metadata["duration"])
        try:
            ai_result = analyze_fn(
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
            "ai_provider": provider if use_ai else None,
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


def inspect_reference_video(
    name: str,
    reference_video: Path,
    model: str = "gpt-4.1",
    provider: str = "openai",
) -> dict[str, Any]:
    load_dotenv()
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    metadata = probe_video(reference_video)
    cuts = detect_scene_cuts(reference_video)
    timestamps = analysis_timestamps(metadata["duration"], cuts)
    frame_paths = extract_frames_at_timestamps(reference_video, timestamps, prefix=name)

    from ai_video_editor.providers import inspect_video_with_gemini, inspect_video_with_openai

    inspect_fn = inspect_video_with_gemini if provider == "gemini" else inspect_video_with_openai

    try:
        inspection = inspect_fn(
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
        "provider": provider,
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
    provider: str = "openai",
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

    from ai_video_editor.providers import inspect_motion_with_gemini, inspect_motion_with_openai

    inspect_fn = inspect_motion_with_gemini if provider == "gemini" else inspect_motion_with_openai

    try:
        inspection = inspect_fn(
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
        "provider": provider,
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


def classify_transitions(
    name: str,
    reference_video: Path,
    cuts: list[float],
    model: str = "gpt-4.1",
    provider: str = "openai",
    window: float = 0.3,
    offsets: tuple[float, ...] = (-0.3, -0.1, 0.1, 0.3),
) -> dict[str, Any]:
    load_dotenv()
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    if not cuts:
        result = {"name": name, "reference_video": str(reference_video), "transitions": []}
        path = report_path(f"{name}-transitions")
        path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        result["report_path"] = str(path)
        return result

    metadata = probe_video(reference_video)
    duration = float(metadata["duration"])
    taxonomy = load_transition_library().get("transitions", [])
    if not taxonomy:
        raise VideoEditorError("Transition taxonomy library is empty; check asset_library/transitions/library.json.")

    groups: list[dict[str, Any]] = []
    all_frame_paths: list[Path] = []
    for cut in cuts:
        cut = float(cut)
        timestamps = sorted({round(_clamp(cut + offset, 0.02, max(duration - 0.02, 0.02)), 2) for offset in offsets})
        frame_paths = extract_frames_at_timestamps(reference_video, timestamps, prefix=f"{name}-transition-{round(cut, 2)}")
        groups.append({"at": round(cut, 2), "frame_timestamps": timestamps, "frame_paths": frame_paths})
        all_frame_paths.extend(frame_paths)

    from ai_video_editor.providers import classify_transitions_with_gemini, classify_transitions_with_openai

    classify_fn = classify_transitions_with_gemini if provider == "gemini" else classify_transitions_with_openai

    try:
        classification = classify_fn(metadata=metadata, groups=groups, taxonomy=taxonomy, model=model)
    finally:
        for frame_path in all_frame_paths:
            frame_path.unlink(missing_ok=True)

    result = {
        "name": name,
        "reference_video": str(reference_video),
        "provider": provider,
        "model": model,
        "cuts": [round(float(cut), 2) for cut in cuts],
        "transitions": classification.get("transitions", []),
    }
    path = report_path(f"{name}-transitions")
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
    transition_report: Path | None = None,
    beat_report: Path | None = None,
) -> dict[str, Any]:
    reference_video = reference_video.expanduser().resolve()
    inspection_report = inspection_report.expanduser().resolve()
    motion_report = motion_report.expanduser().resolve()
    recipe_file = recipe_file.expanduser().resolve()
    for path in (reference_video, inspection_report, motion_report, recipe_file):
        if not path.exists():
            raise VideoEditorError(f"Required template source does not exist: {path}")
    if transition_report is not None:
        transition_report = transition_report.expanduser().resolve()
        if not transition_report.exists():
            raise VideoEditorError(f"Required template source does not exist: {transition_report}")
    if beat_report is not None:
        beat_report = beat_report.expanduser().resolve()
        if not beat_report.exists():
            raise VideoEditorError(f"Required template source does not exist: {beat_report}")

    metadata = probe_video(reference_video)
    inspection_data = json.loads(inspection_report.read_text(encoding="utf-8"))
    motion_data = json.loads(motion_report.read_text(encoding="utf-8"))
    recipe = json.loads(recipe_file.read_text(encoding="utf-8"))
    classified_transitions = (
        json.loads(transition_report.read_text(encoding="utf-8")).get("transitions", []) if transition_report else []
    )
    beat_data = json.loads(beat_report.read_text(encoding="utf-8")) if beat_report else None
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
    beat_sync_map: list[dict[str, Any]] = []
    if beat_data and beat_data.get("reliable") and beat_data.get("beat_times"):
        from ai_video_editor.beat_grid import snap_cuts_to_beats

        beat_sync_map = snap_cuts_to_beats(scene_cuts, beat_data["beat_times"])
        scene_cuts = [item["at"] for item in beat_sync_map]
    audio_events = detect_audio_events(reference_video)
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
            "library_components": [
                "perspective_gallery_intro",
                "douyin_ui_overlay",
                "dark_album_background",
                "ios_lock_music_card",
                "text_pop",
                "text_static",
                "text_fade_slide_up",
                "text_pop_shadow",
                "gradient_sticker_pop",
                "dark_album_lockscreen",
                "text_slide_from_left",
                "text_slide_from_right",
                "lower_third_slide",
                "bottom_reveal_overlay",
                "flash_transition",
            ],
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
        "required_assets": _template_required_assets(slots),
        "text_layers": _template_text_layers(slots),
        "material_layers": _template_material_layers(slots),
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
        "audio_events": audio_events,
        "timeline_events": _template_timeline_events(scene_cuts, audio_events, slots),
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
        "transitions": _template_transitions(scene_cuts, classified_transitions),
        "beat_grid": {
            "bpm": beat_data.get("bpm"),
            "confidence": beat_data.get("confidence"),
            "reliable": bool(beat_data.get("reliable")),
            "cuts_synced": beat_sync_map,
        }
        if beat_data
        else None,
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


def inspect_text_layers(
    name: str,
    reference_video: Path,
    max_frames: int = 16,
    lang: str = "eng+chi_sim",
    min_confidence: float = 45.0,
) -> dict[str, Any]:
    reference_video = reference_video.expanduser().resolve()
    if not reference_video.exists():
        raise VideoEditorError(f"Reference video does not exist: {reference_video}")
    metadata = probe_video(reference_video)
    cuts = detect_scene_cuts(reference_video)
    timestamps = analysis_timestamps(metadata["duration"], cuts, max_frames=max_frames)
    frame_paths = extract_text_scan_frames(reference_video, timestamps, prefix=name)

    tesseract_path = shutil.which("tesseract")
    frame_results: list[dict[str, Any]] = []
    if tesseract_path:
        for timestamp, frame_path in zip(timestamps, frame_paths):
            detections = _ocr_frame_with_tesseract(frame_path, lang=lang, min_confidence=min_confidence)
            detections = _filter_ocr_detections(detections)
            _attach_font_matches(detections, frame_path, name, timestamp)
            frame_results.append({"timestamp": timestamp, "frame": str(frame_path), "detections": detections})
    else:
        frame_results = [{"timestamp": timestamp, "frame": str(frame_path), "detections": []} for timestamp, frame_path in zip(timestamps, frame_paths)]

    text_layers = _text_layers_from_ocr_frames(frame_results, metadata)
    result = {
        "name": name,
        "reference_video": str(reference_video),
        "metadata": metadata,
        "engine": {
            "name": "tesseract",
            "available": bool(tesseract_path),
            "path": tesseract_path,
            "lang": lang,
            "min_confidence": min_confidence,
        },
        "sampled_timestamps": timestamps,
        "frames": frame_results,
        "text_layers": text_layers,
        "notes": _text_inspection_notes(bool(tesseract_path), text_layers),
    }
    path = report_path(f"{name}-text")
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    result["report_path"] = str(path)
    return result


def extract_text_scan_frames(video_path: Path, timestamps: list[float], prefix: str) -> list[Path]:
    require_binary("ffmpeg")
    frame_dir = project_dir() / "tmp" / "text_scan_frames" / (re.sub(r"[^a-zA-Z0-9_-]+", "-", prefix.strip()).strip("-").lower() or video_path.stem)
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in frame_dir.glob("*.png"):
        old_frame.unlink()
    paths: list[Path] = []
    for index, timestamp in enumerate(timestamps, start=1):
        path = frame_dir / f"frame-{index:02d}-{timestamp:.2f}.png"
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
                "scale=960:-1",
                str(path),
            ]
        )
        paths.append(path)
    return paths


def _ocr_frame_with_tesseract(frame_path: Path, lang: str, min_confidence: float) -> list[dict[str, Any]]:
    command = ["tesseract", str(frame_path), "stdout", "-l", lang, "--psm", "11", "tsv"]
    proc = subprocess.run(command, text=True, capture_output=True)
    if proc.returncode != 0 and "+" in lang:
        proc = subprocess.run(["tesseract", str(frame_path), "stdout", "-l", "eng", "--psm", "11", "tsv"], text=True, capture_output=True)
    if proc.returncode != 0:
        return []
    return _parse_tesseract_tsv(proc.stdout, min_confidence=min_confidence)


def _parse_tesseract_tsv(tsv: str, min_confidence: float) -> list[dict[str, Any]]:
    lines = [line for line in tsv.splitlines() if line.strip()]
    if len(lines) < 2:
        return []
    header = lines[0].split("\t")
    grouped: dict[tuple[str, str, str, str], list[dict[str, Any]]] = {}
    for raw_line in lines[1:]:
        values = raw_line.split("\t")
        if len(values) != len(header):
            continue
        row = dict(zip(header, values))
        text = row.get("text", "").strip()
        if not text:
            continue
        try:
            confidence = float(row.get("conf", "-1"))
        except ValueError:
            confidence = -1
        if confidence < min_confidence:
            continue
        key = (
            row.get("page_num", "0"),
            row.get("block_num", "0"),
            row.get("par_num", "0"),
            row.get("line_num", "0"),
        )
        grouped.setdefault(key, []).append(row)

    detections: list[dict[str, Any]] = []
    for rows in grouped.values():
        words = [row.get("text", "").strip() for row in rows if row.get("text", "").strip()]
        if not words:
            continue
        lefts = [int(float(row.get("left", 0))) for row in rows]
        tops = [int(float(row.get("top", 0))) for row in rows]
        rights = [int(float(row.get("left", 0))) + int(float(row.get("width", 0))) for row in rows]
        bottoms = [int(float(row.get("top", 0))) + int(float(row.get("height", 0))) for row in rows]
        confidences = [float(row.get("conf", -1)) for row in rows if _is_float(row.get("conf", ""))]
        detections.append(
            {
                "text": " ".join(words),
                "confidence": round(sum(confidences) / len(confidences), 2) if confidences else None,
                "bbox": {
                    "x": min(lefts),
                    "y": min(tops),
                    "width": max(rights) - min(lefts),
                    "height": max(bottoms) - min(tops),
                },
            }
        )
    return detections


def _text_layers_from_ocr_frames(frame_results: list[dict[str, Any]], metadata: dict[str, Any]) -> list[dict[str, Any]]:
    layer_map: dict[str, dict[str, Any]] = {}
    for frame in frame_results:
        timestamp = float(frame.get("timestamp", 0))
        for detection in frame.get("detections", []):
            text = str(detection.get("text", "")).strip()
            normalized = _normalize_detected_text(text)
            if not normalized or not _is_useful_ocr_text(normalized):
                continue
            layer = layer_map.setdefault(
                normalized,
                {
                    "id": f"ocr_{len(layer_map) + 1:02d}",
                    "text": text,
                    "start": timestamp,
                    "end": timestamp,
                    "replaceable": True,
                    "effect_ref": "text_static",
                    "animation": {"type": "static"},
                    "style": _style_from_detection(detection, metadata),
                    "detections": [],
                },
            )
            layer["start"] = min(float(layer["start"]), timestamp)
            layer["end"] = max(float(layer["end"]), timestamp)
            layer["detections"].append({"timestamp": timestamp, **detection})
    layers = []
    for layer in layer_map.values():
        layer["start"] = round(max(0.0, float(layer["start"]) - 0.08), 2)
        layer["end"] = round(float(layer["end"]) + 0.45, 2)
        layer["confidence"] = _average_detection_confidence(layer["detections"])
        layers.append(layer)
    return sorted(layers, key=lambda item: (float(item["start"]), item["text"]))


def _filter_ocr_detections(detections: list[dict[str, Any]]) -> list[dict[str, Any]]:
    filtered = []
    for detection in detections:
        normalized = _normalize_detected_text(str(detection.get("text", "")))
        if _is_useful_ocr_text(normalized):
            filtered.append(detection)
    return filtered


def _attach_font_matches(detections: list[dict[str, Any]], frame_path: Path, prefix: str, timestamp: float) -> None:
    if not detections:
        return
    try:
        from PIL import Image
    except ImportError:
        return

    frame = Image.open(frame_path).convert("RGB")
    crop_dir = project_dir() / "tmp" / "text_crops" / (_safe_id(prefix) if "_safe_id" in globals() else re.sub(r"[^a-zA-Z0-9_-]+", "-", prefix).strip("-").lower())
    crop_dir.mkdir(parents=True, exist_ok=True)
    for index, detection in enumerate(detections, start=1):
        bbox = detection.get("bbox", {})
        x = max(0, int(float(bbox.get("x", 0))) - 4)
        y = max(0, int(float(bbox.get("y", 0))) - 4)
        w = max(1, int(float(bbox.get("width", 1))) + 8)
        h = max(1, int(float(bbox.get("height", 1))) + 8)
        if w < 6 or h < 6:
            continue
        crop = frame.crop((x, y, min(frame.width, x + w), min(frame.height, y + h)))
        crop_path = crop_dir / f"text-{timestamp:.2f}-{index:02d}.png"
        crop.save(crop_path)
        candidates = _score_font_candidates(str(detection.get("text", "")), crop)
        best_score = float(candidates[0].get("score", 0.0)) if candidates else 0.0
        detection["font_match"] = {
            "crop_path": str(crop_path),
            "match_method": "crop_similarity",
            "candidates": candidates,
        }
        if best_score < 0.55:
            _record_unmatched_font(prefix, timestamp, detection, crop_path, candidates)


def _score_font_candidates(text: str, crop) -> list[dict[str, Any]]:
    try:
        from PIL import Image, ImageChops, ImageDraw, ImageOps
    except ImportError:
        return _font_candidates_for_text(text)

    crop_mask = _text_mask_from_crop(crop)
    candidates = _font_candidates_for_text(text)
    scored: list[dict[str, Any]] = []
    height = max(8, crop.height)
    size_options = sorted({max(8, int(height * factor)) for factor in (0.74, 0.88, 1.02, 1.16)})
    for candidate in candidates:
        font_path = candidate.get("font_path")
        if not font_path:
            scored.append({**candidate, "score": 0.0, "confidence": 0.2})
            continue
        best_score = 0.0
        best_size = None
        for font_size in size_options:
            try:
                rendered = _render_text_mask(text, Path(str(font_path)), font_size, crop.size)
            except OSError:
                continue
            difference = ImageChops.difference(crop_mask, rendered)
            mean_diff = sum(difference.convert("L").histogram()[level] * level for level in range(256)) / max(1, crop.width * crop.height * 255)
            coverage_penalty = abs(_mask_coverage(crop_mask) - _mask_coverage(rendered))
            score = max(0.0, 1.0 - mean_diff - coverage_penalty * 0.65)
            if score > best_score:
                best_score = score
                best_size = font_size
        scored.append(
            {
                **candidate,
                "score": round(best_score, 3),
                "confidence": round(max(0.2, min(0.92, best_score)), 3),
                "matched_font_size": best_size,
                "match_method": "crop_similarity",
            }
        )
    return sorted(scored, key=lambda item: float(item.get("score", 0)), reverse=True)


def _text_mask_from_crop(crop):
    from PIL import ImageOps

    gray = ImageOps.grayscale(crop)
    inverted = ImageOps.invert(gray)
    bright = gray.point(lambda value: 255 if value > 170 else 0)
    dark = inverted.point(lambda value: 255 if value > 170 else 0)
    return bright if _mask_coverage(bright) >= _mask_coverage(dark) else dark


def _render_text_mask(text: str, font_path: Path, font_size: int, size: tuple[int, int]):
    from PIL import Image, ImageDraw, ImageFont

    width, height = size
    image = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(str(font_path), size=font_size)
    bbox = draw.textbbox((0, 0), text, font=font)
    text_w = max(1, bbox[2] - bbox[0])
    text_h = max(1, bbox[3] - bbox[1])
    x = max(0, (width - text_w) // 2 - bbox[0])
    y = max(0, (height - text_h) // 2 - bbox[1])
    draw.text((x, y), text, font=font, fill=255)
    return image


def _mask_coverage(mask) -> float:
    histogram = mask.convert("L").histogram()
    active = sum(histogram[128:])
    total = max(1, mask.width * mask.height)
    return active / total


def _record_unmatched_font(
    template_id: str,
    timestamp: float,
    detection: dict[str, Any],
    crop_path: Path,
    candidates: list[dict[str, Any]],
) -> None:
    index_path = _unmatched_font_index_path()
    index_path.parent.mkdir(parents=True, exist_ok=True)
    items = _load_unmatched_font_items()
    text = str(detection.get("text", "")).strip()
    item_id = hashlib.sha1(f"{template_id}|{timestamp:.2f}|{text}|{crop_path}".encode("utf-8")).hexdigest()[:16]
    existing = {item.get("id"): item for item in items}
    existing[item_id] = {
        "id": item_id,
        "template_id": template_id,
        "text": text,
        "timestamp": round(timestamp, 2),
        "crop_path": str(crop_path),
        "bbox": detection.get("bbox", {}),
        "best_candidate": candidates[0] if candidates else None,
        "candidates": candidates[:3],
        "status": "needs_font",
        "created_at": time.time(),
    }
    index_path.write_text(json.dumps(list(existing.values()), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def _unmatched_font_index_path() -> Path:
    return project_dir() / "tmp" / "font_unmatched" / "index.json"


def _load_unmatched_font_items() -> list[dict[str, Any]]:
    path = _unmatched_font_index_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def _style_from_detection(detection: dict[str, Any], metadata: dict[str, Any]) -> dict[str, Any]:
    bbox = detection.get("bbox", {})
    frame_width = 960
    frame_height = int(frame_width * int(metadata.get("height", 1)) / max(1, int(metadata.get("width", 1))))
    canvas_width = int(metadata.get("width", 720))
    canvas_height = int(metadata.get("height", 960))
    scale_x = canvas_width / frame_width
    scale_y = canvas_height / max(1, frame_height)
    text = str(detection.get("text", ""))
    font_match = detection.get("font_match") if isinstance(detection.get("font_match"), dict) else {}
    font_candidates = font_match.get("candidates") or _font_candidates_for_text(text)
    primary_font = font_candidates[0]["id"] if font_candidates else "douyin_bold_sans"
    return {
        "font_size": max(18, int(float(bbox.get("height", 42)) * scale_y * 1.25)),
        "font_family": primary_font,
        "font_candidates": font_candidates,
        "font_match": {
            "crop_path": font_match.get("crop_path"),
            "match_method": font_match.get("match_method", "preset_prior"),
            "score": font_candidates[0].get("score") if font_candidates else None,
        },
        "color": "#ffffff",
        "position": {
            "x": int(float(bbox.get("x", 0)) * scale_x),
            "y": int(float(bbox.get("y", 0)) * scale_y),
        },
        "shadow": True,
    }


def _average_detection_confidence(detections: list[dict[str, Any]]) -> float | None:
    confidences = [float(item["confidence"]) for item in detections if item.get("confidence") is not None]
    if not confidences:
        return None
    return round(sum(confidences) / len(confidences), 2)


def _normalize_detected_text(text: str) -> str:
    normalized = re.sub(r"\s+", " ", text.strip()).lower()
    normalized = re.sub(r"[^0-9a-z\u4e00-\u9fff:'’.-]+", " ", normalized).strip()
    return normalized


def _is_useful_ocr_text(normalized: str) -> bool:
    compact = normalized.replace(" ", "")
    if not compact:
        return False
    if re.fullmatch(r"[-_.:'’]+", compact):
        return False
    latin = re.sub(r"[^a-z]", "", compact)
    digits = re.sub(r"[^0-9]", "", compact)
    cjk = re.findall(r"[\u4e00-\u9fff]", compact)
    if len(digits) >= 4:
        return True
    if len(latin) >= 3:
        return True
    if len(cjk) >= 2:
        return True
    if compact.lower() in {"you"}:
        return True
    return False


def _is_float(value: str) -> bool:
    try:
        float(value)
        return True
    except ValueError:
        return False


def _text_inspection_notes(engine_available: bool, text_layers: list[dict[str, Any]]) -> list[str]:
    if not engine_available:
        return [
            "No local OCR engine found. Install Tesseract or connect another OCR provider to convert sampled frames into text layers.",
            "Sampled frames were still saved so the template analysis workflow can continue without spending AI API credits.",
        ]
    if not text_layers:
        return ["OCR ran but did not find confident text layers. Try lowering --min-confidence or sampling more frames."]
    return ["OCR produced draft replaceable text layers with font preset candidates. Exact font matching still needs crop-based scoring."]


def font_library_path() -> Path:
    return project_dir() / "asset_library" / "fonts" / "library.json"


def load_font_library() -> dict[str, Any]:
    path = font_library_path()
    if not path.exists():
        return {"presets": []}
    return json.loads(path.read_text(encoding="utf-8"))


def _font_candidates_for_text(text: str) -> list[dict[str, Any]]:
    normalized = _normalize_detected_text(text)
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", normalized))
    compact = normalized.replace(" ", "")
    preferred_categories = ["bold_caption", "vlog_caption", "system_ui"]
    if compact.isdigit() or re.fullmatch(r"[0-9:.-]+", compact):
        preferred_categories = ["system_ui", "bold_caption", "impact_title"]
    elif len(compact) <= 3 and not has_cjk:
        preferred_categories = ["impact_title", "bold_caption", "vlog_caption"]
    elif has_cjk:
        preferred_categories = ["bold_caption", "vlog_caption", "system_ui"]

    presets = load_font_library().get("presets", [])
    ranked = sorted(
        presets,
        key=lambda preset: preferred_categories.index(preset.get("category")) if preset.get("category") in preferred_categories else 99,
    )
    candidates = []
    for preset in ranked[:3]:
        font_path = _first_available_font_path(preset.get("font_stack", []))
        candidates.append(
            {
                "id": preset.get("id"),
                "label": preset.get("label"),
                "category": preset.get("category"),
                "font_path": str(font_path) if font_path else None,
                "confidence": 0.35,
                "match_method": "preset_prior",
            }
        )
    return candidates


def _first_available_font_path(font_stack: list[str]) -> Path | None:
    for raw_path in font_stack:
        path = Path(str(raw_path)).expanduser()
        if not path.is_absolute():
            path = project_dir() / path
        if path.exists():
            return path
    return None


def _font_path_for_preset(preset_id: str | None) -> Path | None:
    if not preset_id:
        return None
    for preset in load_font_library().get("presets", []):
        if preset.get("id") == preset_id:
            return _first_available_font_path(preset.get("font_stack", []))
    return None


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
    lut_path: Path | None = None,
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

    render_segments = _template_render_segments(template)
    if not render_segments:
        raise VideoEditorError("Template has no renderable timeline segments.")

    segment_paths = []
    segment_durations: list[float] = []
    slot_map: list[dict[str, Any]] = []
    for index, segment in enumerate(render_segments):
        slot = segment["slot"]
        asset = assets[min(index, len(assets) - 1)]
        source = Path(asset["path"])
        duration = max(0.1, float(segment["end"]) - float(segment["start"]))
        segment_path = segment_dir / f"segment-{index + 1:03d}-{slot['id']}.mp4"
        if slot.get("id") == "opening_gallery_slide":
            opening_params = _component_parameters(template, "perspective_gallery_intro", "perspective_slide")
            _deep_merge(opening_params, _template_effect_params(template, "opening_gallery_slide", "perspective_slide"))
            _render_perspective_gallery_segment(source, segment_path, width, height, duration, fps, opening_params)
        else:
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
                    _structured_slot_filter(slot, width, height, duration, beat_index=index),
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
        # Use the segment file's real encoded duration, not the requested one: a replacement
        # asset shorter than its slot gets trimmed short by ffmpeg's -t, and xfade offsets computed
        # from the requested duration would then run past the actual stream and truncate the render.
        segment_durations.append(float(probe_video(segment_path)["duration"]))
        slot_map.append(
            {
                "slot_id": slot["id"],
                "asset": asset["filename"],
                "start": round(float(segment["start"]), 2),
                "end": round(float(segment["end"]), 2),
                "duration": round(duration, 2),
            }
        )

    boundary_times = [float(render_segments[i]["start"]) for i in range(1, len(render_segments))]
    joins = _resolve_transitions_for_boundaries(template.get("transitions", []), boundary_times)
    video_only = output_video.with_suffix(".structured-video-only.mp4")
    output_video.parent.mkdir(parents=True, exist_ok=True)
    _render_xfade_chain(segment_paths, segment_durations, joins, video_only)

    if lut_path is not None:
        graded_video = output_video.with_suffix(".structured-graded-video.mp4")
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-i",
                str(video_only),
                "-vf",
                f"lut3d=file='{lut_path}'",
                "-c:a",
                "copy",
                str(graded_video),
            ]
        )
        video_only.unlink(missing_ok=True)
        video_only = graded_video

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
        "transitions_applied": joins,
        "template_audio": audio_source,
        "template_text": use_template_text,
        "color_graded": lut_path is not None,
    }


def inspect_template_assets(template_file: Path, manifest_file: Path | None = None) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    manifest = None
    if manifest_file:
        manifest_file = manifest_file.expanduser().resolve()
        if not manifest_file.exists():
            raise VideoEditorError(f"Manifest file does not exist: {manifest_file}")
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))

    library = load_asset_library()
    component_map = library.get("component_map", {})
    referenced_components = template.get("assets", {}).get("library_components", [])
    component_status = [
        {
            "id": component_id,
            "available": component_id in component_map,
            "type": component_map.get(component_id, {}).get("type"),
            "description": component_map.get(component_id, {}).get("description"),
        }
        for component_id in referenced_components
    ]

    manifest_count = len(manifest.get("assets", [])) if manifest else 0
    required_assets = []
    for item in template.get("required_assets", []):
        source = item.get("source", "user_upload")
        satisfied = source == "builtin" or (source == "replacement_manifest" and manifest_count > 0)
        required_assets.append({**item, "satisfied": satisfied})

    return {
        "template": str(template_file),
        "library_components": component_status,
        "required_assets": required_assets,
        "replacement_asset_count": manifest_count,
        "missing_assets": [item for item in required_assets if not item["satisfied"]],
    }


def list_asset_library_effects() -> dict[str, Any]:
    library = load_asset_library()
    components = []
    for component_id, component in sorted(library.get("component_map", {}).items()):
        components.append(
            {
                "id": component_id,
                "type": component.get("type"),
                "category": component.get("category"),
                "description": component.get("description"),
                "renderer": component.get("renderer"),
                "match_hints": component.get("match_hints", []),
            }
        )
    return {
        "library": library.get("name", "AICUT Built-in Asset Library"),
        "version": library.get("version"),
        "component_count": len(components),
        "components": components,
    }


def analyze_template_effects(template_file: Path) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    library = load_asset_library()
    component_map = library.get("component_map", {})

    layers: list[dict[str, Any]] = []
    for kind, layer_list in (
        ("text", template.get("text_layers", [])),
        ("material", template.get("material_layers", [])),
    ):
        for layer in layer_list:
            inferred = _infer_layer_effect_ref(kind, layer)
            effect_id = layer.get("effect_ref") or inferred["effect_ref"]
            effect = component_map.get(effect_id, {}) if effect_id else {}
            animation = _layer_animation(layer)
            style = _layer_style(layer)
            layers.append(
                {
                    "layer_id": layer.get("id"),
                    "layer_kind": kind,
                    "target_slot": layer.get("target_slot"),
                    "start": layer.get("start"),
                    "end": layer.get("end"),
                    "text": layer.get("text"),
                    "effect_ref": effect_id,
                    "effect_found": bool(effect),
                    "effect_category": effect.get("category") or effect.get("type"),
                    "effect_description": effect.get("description"),
                    "renderer": effect.get("renderer"),
                    "inferred_effect_ref": inferred["effect_ref"],
                    "inference_confidence": inferred["confidence"],
                    "inference_reason": inferred["reason"],
                    "animation": animation,
                    "style_summary": _summarize_layer_style(style),
                    "match_hints": effect.get("match_hints", []),
                }
            )

    effect_counts: dict[str, int] = {}
    missing_effects: list[str] = []
    for layer in layers:
        effect_id = layer.get("effect_ref") or "none"
        effect_counts[effect_id] = effect_counts.get(effect_id, 0) + 1
        if effect_id != "none" and not layer["effect_found"]:
            missing_effects.append(effect_id)

    return {
        "template": str(template_file),
        "template_name": template.get("name"),
        "library_version": library.get("version"),
        "effect_counts": effect_counts,
        "layers": layers,
        "missing_effects": sorted(set(missing_effects)),
        "available_effect_count": len(component_map),
    }


def match_template_library(template_file: Path) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    library = load_asset_library()
    component_map = library.get("component_map", {})

    visual_matches: list[dict[str, Any]] = []
    for kind, key in (("text", "text_layers"), ("material", "material_layers")):
        for layer in template.get(key, []):
            effect_ref = layer.get("effect_ref")
            inferred = _infer_layer_effect_ref(kind, layer)
            candidates = _rank_visual_component_candidates(kind, layer, component_map)
            best = candidates[0] if candidates else None
            visual_matches.append(
                {
                    "layer_id": layer.get("id"),
                    "kind": kind,
                    "target_slot": layer.get("target_slot"),
                    "start": layer.get("start"),
                    "end": layer.get("end"),
                    "text": layer.get("text"),
                    "current_effect_ref": effect_ref,
                    "current_effect_found": bool(effect_ref and effect_ref in component_map),
                    "inferred_effect_ref": inferred.get("effect_ref"),
                    "best_match": best,
                    "candidates": candidates[:5],
                }
            )

    transition_matches: list[dict[str, Any]] = []
    audio_events = template.get("audio_events", [])
    sound_components = [component for component in component_map.values() if component.get("type") == "sound_effect"]
    for transition in template.get("transitions", []):
        if "at" not in transition:
            continue
        at = float(transition["at"])
        nearest_audio = _nearest_any_audio_event(at, audio_events, tolerance=0.22)
        candidates = _rank_sound_component_candidates(at, nearest_audio, sound_components)
        transition_matches.append(
            {
                "transition_at": round(at, 3),
                "transition_type": transition.get("type", "hard_cut"),
                "nearest_audio_event": nearest_audio,
                "best_sound_match": candidates[0] if candidates else None,
                "sound_candidates": candidates[:5],
                "reuse_rule": "align matched sound to this visual cut timestamp",
            }
        )

    missing_visual = [
        item
        for item in visual_matches
        if not item["current_effect_found"] and not item.get("best_match")
    ]
    unmatched_transitions = [
        item
        for item in transition_matches
        if not item.get("best_sound_match")
    ]
    return {
        "template": str(template_file),
        "library_version": library.get("version"),
        "library_component_count": len(component_map),
        "visual_match_count": len(visual_matches),
        "transition_match_count": len(transition_matches),
        "visual_matches": visual_matches,
        "transition_matches": transition_matches,
        "missing_visual_count": len(missing_visual),
        "unmatched_transition_count": len(unmatched_transitions),
        "recommendations": _library_match_recommendations(missing_visual, unmatched_transitions),
    }


def update_template_library(template_file: Path, sfx_window: float = 0.44) -> dict[str, Any]:
    before = match_template_library(template_file)
    learned_visual = _learn_unmatched_visual_components(template_file, before.get("visual_matches", []))
    learned_audio = None
    if int(before.get("unmatched_transition_count", 0)) > 0:
        learned_audio = learn_template_assets(template_file, sfx_window=sfx_window)
    after = match_template_library(template_file)
    return {
        "template": str(template_file.expanduser().resolve()),
        "before": {
            "missing_visual_count": before.get("missing_visual_count"),
            "unmatched_transition_count": before.get("unmatched_transition_count"),
        },
        "learned_visual_count": len(learned_visual),
        "learned_visual_components": learned_visual,
        "learned_audio": learned_audio,
        "after": {
            "missing_visual_count": after.get("missing_visual_count"),
            "unmatched_transition_count": after.get("unmatched_transition_count"),
            "library_component_count": after.get("library_component_count"),
        },
    }


def normalize_template_effects(
    template_file: Path,
    output_file: Path | None = None,
    add_transition_overlays: bool = False,
    transition_overlay_min_strength: float = 0.75,
) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))

    changes: list[dict[str, Any]] = []
    for kind, key in (("text", "text_layers"), ("material", "material_layers")):
        for layer in template.get(key, []):
            if layer.get("effect_ref"):
                continue
            inferred = _infer_layer_effect_ref(kind, layer)
            if not inferred["effect_ref"]:
                continue
            layer["effect_ref"] = inferred["effect_ref"]
            changes.append(
                {
                    "type": "effect_ref_added",
                    "layer_id": layer.get("id"),
                    "effect_ref": inferred["effect_ref"],
                    "confidence": inferred["confidence"],
                    "reason": inferred["reason"],
                }
            )

    if add_transition_overlays:
        changes.extend(_add_missing_transition_overlays(template, transition_overlay_min_strength))

    referenced = _referenced_library_components(template)
    assets = template.setdefault("assets", {})
    existing = list(assets.get("library_components", []))
    for component_id in referenced:
        if component_id not in existing:
            existing.append(component_id)
            changes.append({"type": "library_component_added", "component_id": component_id})
    assets["library_components"] = existing

    template["timeline_events"] = _timeline_events_from_template_layers(
        [float(item["at"]) for item in template.get("transitions", []) if "at" in item],
        template.get("audio_events", []),
        template.get("text_layers", []),
        template.get("material_layers", []),
    )
    for event in template["timeline_events"]:
        layer_id = event.get("layer_id")
        if not layer_id:
            continue
        layer = _find_template_layer(template, str(layer_id))
        if layer and layer.get("effect_ref"):
            event["effect_ref"] = layer["effect_ref"]

    destination = output_file.expanduser().resolve() if output_file else template_file
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "input": str(template_file),
        "output": str(destination),
        "change_count": len(changes),
        "changes": changes,
    }


def import_text_layers_to_template(
    template_file: Path,
    text_report_file: Path,
    output_file: Path | None = None,
    min_confidence: float = 80.0,
    include_watermarks: bool = False,
    enable_imported_layers: bool = False,
) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    text_report_file = text_report_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    if not text_report_file.exists():
        raise VideoEditorError(f"Text report file does not exist: {text_report_file}")

    template = json.loads(template_file.read_text(encoding="utf-8"))
    report = json.loads(text_report_file.read_text(encoding="utf-8"))
    existing_texts = {_normalize_detected_text(str(layer.get("text", ""))) for layer in template.get("text_layers", [])}
    imported: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []

    for layer in report.get("text_layers", []):
        text = str(layer.get("text", "")).strip()
        normalized = _normalize_detected_text(text)
        confidence = layer.get("confidence")
        if confidence is None or float(confidence) < min_confidence:
            skipped.append({"text": text, "reason": "low_confidence", "confidence": confidence})
            continue
        if not include_watermarks and _looks_like_watermark_text(normalized):
            skipped.append({"text": text, "reason": "watermark_or_account", "confidence": confidence})
            continue
        if normalized in existing_texts:
            skipped.append({"text": text, "reason": "already_exists", "confidence": confidence})
            continue
        imported_layer = {
            "id": f"ocr_import_{len(imported) + 1:02d}",
            "text": text,
            "start": layer.get("start"),
            "end": layer.get("end"),
            "target_slot": _slot_id_at_time(template.get("slots", []), float(layer.get("start", 0))),
            "replaceable": True,
            "enabled": enable_imported_layers,
            "effect_ref": "text_fade_slide_up",
            "style": layer.get("style", {}),
            "animation": {"type": "fade_slide_up", "duration": 0.42, "distance": 56},
            "source": {
                "type": "ocr",
                "report": str(text_report_file),
                "confidence": confidence,
            },
        }
        template.setdefault("text_layers", []).append(imported_layer)
        existing_texts.add(normalized)
        imported.append(imported_layer)

    referenced = _referenced_library_components(template)
    assets = template.setdefault("assets", {})
    library_components = list(assets.get("library_components", []))
    for component_id in referenced:
        if component_id not in library_components:
            library_components.append(component_id)
    assets["library_components"] = library_components

    template["timeline_events"] = _timeline_events_from_template_layers(
        [float(item["at"]) for item in template.get("transitions", []) if "at" in item],
        template.get("audio_events", []),
        template.get("text_layers", []),
        template.get("material_layers", []),
    )
    destination = output_file.expanduser().resolve() if output_file else template_file
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "template": str(template_file),
        "text_report": str(text_report_file),
        "output": str(destination),
        "imported_count": len(imported),
        "imported_layers": imported,
        "skipped_count": len(skipped),
        "skipped": skipped,
    }


def review_template_layers(template_file: Path, text_report_file: Path | None = None) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    text_report = _load_optional_json(text_report_file)

    items: list[dict[str, Any]] = []
    for kind, key in (("text", "text_layers"), ("material", "material_layers")):
        for layer in template.get(key, []):
            review = _review_layer(template, layer, kind, text_report)
            items.append(review)

    counts = {
        "total": len(items),
        "enabled": sum(1 for item in items if item["enabled"]),
        "disabled": sum(1 for item in items if not item["enabled"]),
        "draft": sum(1 for item in items if item["status"] == "draft"),
        "needs_review": sum(1 for item in items if item["recommendation"] == "review"),
        "recommended_enable": sum(1 for item in items if item["recommendation"] == "enable"),
    }
    return {
        "template": str(template_file),
        "text_report": str(text_report_file.expanduser().resolve()) if text_report_file else None,
        "counts": counts,
        "layers": sorted(items, key=lambda item: (float(item.get("start") or 0), item["layer_id"])),
    }


def set_template_layer_state(
    template_file: Path,
    layer_ids: list[str],
    enabled: bool,
    output_file: Path | None = None,
) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    if not layer_ids:
        raise VideoEditorError("At least one layer id is required.")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    targets = set(layer_ids)
    changed: list[dict[str, Any]] = []

    for key in ("text_layers", "material_layers"):
        for layer in template.get(key, []):
            if layer.get("id") not in targets:
                continue
            old_value = layer.get("enabled", True)
            layer["enabled"] = enabled
            changed.append({"layer_id": layer.get("id"), "old_enabled": old_value, "new_enabled": enabled})

    missing = sorted(targets - {item["layer_id"] for item in changed})
    if missing:
        raise VideoEditorError(f"Layer id(s) not found: {', '.join(missing)}")

    template["timeline_events"] = _timeline_events_from_template_layers(
        [float(item["at"]) for item in template.get("transitions", []) if "at" in item],
        template.get("audio_events", []),
        template.get("text_layers", []),
        template.get("material_layers", []),
    )
    destination = output_file.expanduser().resolve() if output_file else template_file
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "template": str(template_file),
        "output": str(destination),
        "changed_count": len(changed),
        "changed": changed,
    }


def sync_template_audio_events(template_file: Path, output_file: Path | None = None) -> dict[str, Any]:
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    reference_video = Path(template.get("reference_video", "")).expanduser()
    if not reference_video.exists():
        raise VideoEditorError(f"Template reference video does not exist: {reference_video}")
    audio_events = detect_audio_events(reference_video)
    template["audio_events"] = audio_events
    template["timeline_events"] = _timeline_events_from_template_layers(
        [float(item["at"]) for item in template.get("transitions", []) if "at" in item],
        audio_events,
        template.get("text_layers", []),
        template.get("material_layers", []),
    )
    destination = output_file.expanduser().resolve() if output_file else template_file
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(template, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "template": str(template_file),
        "output": str(destination),
        "audio_event_count": len(audio_events),
        "early_audio_events": [item for item in audio_events if float(item.get("at", 0)) < 6],
    }


def learn_template_assets(template_file: Path, sfx_window: float = 0.44) -> dict[str, Any]:
    require_binary("ffmpeg")
    template_file = template_file.expanduser().resolve()
    if not template_file.exists():
        raise VideoEditorError(f"Template file does not exist: {template_file}")
    template = json.loads(template_file.read_text(encoding="utf-8"))
    template_id = _safe_id(str(template.get("template_id") or template.get("name") or template_file.stem))
    audio_source = _template_audio_source(template, template_file)
    if not audio_source:
        raise VideoEditorError("Template has no usable reference audio or reference video.")

    learned_components: list[dict[str, Any]] = []
    transition_times = [float(item["at"]) for item in template.get("transitions", []) if "at" in item]
    audio_events = template.get("audio_events", [])
    for index, at in enumerate(transition_times, start=1):
        nearest = _nearest_any_audio_event(at, audio_events, tolerance=0.18)
        component_id = f"{template_id}_transition_weng_{index:02d}"
        relative_audio_path = Path("sounds") / "generated" / template_id / f"{component_id}.m4a"
        audio_path = asset_library_dir() / relative_audio_path
        audio_path.parent.mkdir(parents=True, exist_ok=True)
        start = max(0.0, at - sfx_window / 2)
        run(
            [
                "ffmpeg",
                "-hide_banner",
                "-y",
                "-ss",
                f"{start:.3f}",
                "-i",
                str(audio_source),
                "-t",
                f"{sfx_window:.3f}",
                "-vn",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                str(audio_path),
            ]
        )
        component_relative_path = Path("sounds") / "generated" / template_id / f"{component_id}.json"
        component_path = asset_library_dir() / component_relative_path
        component = {
            "id": component_id,
            "type": "sound_effect",
            "category": "transition_sfx",
            "description": "Learned short weng-style transition hit extracted from a reference template cut.",
            "source_template": template_id,
            "audio": str(relative_audio_path),
            "duration": round(sfx_window, 3),
            "trigger": {
                "type": "visual_cut",
                "template_time": round(at, 3),
                "nearest_audio_event": nearest,
            },
            "match_hints": [
                "weng",
                "whoosh",
                "transition hit",
                "screen change",
                "hard cut accent",
            ],
            "reuse_policy": {
                "align_to": "visual_cut_timestamp",
                "do_not_shift_video_cut": True,
            },
        }
        component_path.write_text(json.dumps(component, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        _register_library_component(component_id, component_relative_path)
        learned_components.append(
            {
                "id": component_id,
                "component": str(component_path),
                "audio": str(audio_path),
                "template_time": round(at, 3),
                "nearest_audio_event": nearest,
            }
        )

    return {
        "template": str(template_file),
        "audio_source": str(audio_source),
        "learned_count": len(learned_components),
        "components": learned_components,
    }


def _review_layer(template: dict[str, Any], layer: dict[str, Any], kind: str, text_report: dict[str, Any] | None) -> dict[str, Any]:
    enabled = layer.get("enabled", True) is not False
    source = layer.get("source", {})
    is_ocr = source.get("type") == "ocr"
    confidence = source.get("confidence") or layer.get("confidence")
    start = layer.get("start")
    end = layer.get("end")
    target_slot = layer.get("target_slot") or _slot_id_at_time(template.get("slots", []), float(start or 0))
    frame = _nearest_text_report_frame(text_report, float(start or 0)) if text_report else None
    recommendation, reasons = _layer_review_recommendation(layer, enabled, is_ocr, confidence, target_slot)
    return {
        "layer_id": layer.get("id"),
        "kind": kind,
        "status": "active" if enabled else "draft",
        "enabled": enabled,
        "text": layer.get("text"),
        "start": start,
        "end": end,
        "target_slot": target_slot,
        "effect_ref": layer.get("effect_ref"),
        "confidence": confidence,
        "source_type": source.get("type") if source else None,
        "recommendation": recommendation,
        "reasons": reasons,
        "frame": frame,
        "style": _summarize_layer_style(layer.get("style", {})),
    }


def _layer_review_recommendation(
    layer: dict[str, Any],
    enabled: bool,
    is_ocr: bool,
    confidence: Any,
    target_slot: str | None,
) -> tuple[str, list[str]]:
    reasons: list[str] = []
    if not is_ocr:
        return ("keep" if enabled else "review", ["manual or template-authored layer"])
    score = float(confidence or 0)
    text = str(layer.get("text", ""))
    if score >= 92 and not _looks_like_watermark_text(_normalize_detected_text(text)):
        reasons.append("high OCR confidence")
        if not enabled:
            reasons.append("currently disabled draft")
        if target_slot and _ocr_text_slot_mismatch(text, target_slot):
            reasons.append("text may belong to a neighboring slot")
            return "review", reasons
        return ("keep" if enabled else "enable", reasons)
    if score < 80:
        reasons.append("low OCR confidence")
    if _looks_like_watermark_text(_normalize_detected_text(text)):
        reasons.append("looks like watermark/account text")
    if not reasons:
        reasons.append("OCR layer needs human confirmation")
    return "review", reasons


def _ocr_text_slot_mismatch(text: str, target_slot: str | None) -> bool:
    normalized = _normalize_detected_text(text)
    lockscreen_terms = {"luther", "12月", "12 月", "周一", "monday"}
    if target_slot == "opening_gallery_slide" and any(term in normalized for term in lockscreen_terms):
        return True
    return False


def _nearest_text_report_frame(text_report: dict[str, Any] | None, at: float) -> dict[str, Any] | None:
    if not text_report:
        return None
    frames = text_report.get("frames", [])
    if not frames:
        return None
    nearest = min(frames, key=lambda item: abs(float(item.get("timestamp", 0)) - at))
    return {
        "timestamp": nearest.get("timestamp"),
        "path": nearest.get("frame"),
        "detection_count": len(nearest.get("detections", [])),
    }


def _load_optional_json(path: Path | None) -> dict[str, Any] | None:
    if not path:
        return None
    path = path.expanduser().resolve()
    if not path.exists():
        raise VideoEditorError(f"JSON file does not exist: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def _looks_like_watermark_text(normalized: str) -> bool:
    digits = re.sub(r"[^0-9]", "", normalized)
    if len(digits) >= 8:
        return True
    watermark_words = {"douyin", "tiktok", "抖音", "音号", "账号"}
    return any(word in normalized for word in watermark_words)


def _referenced_library_components(template: dict[str, Any]) -> list[str]:
    referenced: list[str] = []
    for key in ("text_layers", "material_layers"):
        for layer in template.get(key, []):
            effect_ref = layer.get("effect_ref")
            if effect_ref and effect_ref not in referenced:
                referenced.append(effect_ref)
    for effect in template.get("effects", []):
        component = effect.get("component") or effect.get("effect_ref")
        if component and component not in referenced:
            referenced.append(component)
    return referenced


def _add_missing_transition_overlays(template: dict[str, Any], min_audio_strength: float) -> list[dict[str, Any]]:
    material_layers = template.setdefault("material_layers", [])
    existing_ids = {layer.get("id") for layer in material_layers}
    changes: list[dict[str, Any]] = []
    for index, transition in enumerate(template.get("transitions", []), start=1):
        at = transition.get("at")
        if at is None or transition.get("type") not in {None, "hard_cut", "flash"}:
            continue
        nearest_audio = _nearest_audio_event(float(at), template.get("audio_events", []), tolerance=0.1)
        if nearest_audio and float(nearest_audio.get("strength", 0)) < min_audio_strength:
            continue
        if not nearest_audio and min_audio_strength > 0:
            continue
        if _has_nearby_transition_overlay(material_layers, float(at)):
            continue
        layer_id = f"auto_flash_transition_{index:02d}"
        if layer_id in existing_ids:
            continue
        start = round(max(0.0, float(at) - 0.04), 2)
        layer = {
            "id": layer_id,
            "type": "flash_overlay",
            "start": start,
            "end": round(start + 0.16, 2),
            "target_slot": _slot_id_at_time(template.get("slots", []), float(at)),
            "replaceable": False,
            "effect_ref": "flash_transition",
            "style": {"color": "#ffffff", "opacity": 0.42},
            "animation": {"type": "flash", "duration": 0.16},
        }
        material_layers.append(layer)
        existing_ids.add(layer_id)
        changes.append(
            {
                "type": "transition_overlay_added",
                "layer_id": layer_id,
                "at": at,
                "effect_ref": "flash_transition",
                "audio_strength": nearest_audio.get("strength") if nearest_audio else None,
            }
        )
    return changes


def _has_nearby_transition_overlay(material_layers: list[dict[str, Any]], at: float) -> bool:
    for layer in material_layers:
        if layer.get("effect_ref") != "flash_transition" and layer.get("type") != "flash_overlay":
            continue
        start = float(layer.get("start", -999))
        end = float(layer.get("end", -999))
        if start - 0.08 <= at <= end + 0.08:
            return True
    return False


def _slot_id_at_time(slots: list[dict[str, Any]], at: float) -> str | None:
    for slot in slots:
        if float(slot.get("start", 0)) <= at < float(slot.get("end", 0)):
            return slot.get("id")
    return slots[-1].get("id") if slots else None


def _find_template_layer(template: dict[str, Any], layer_id: str) -> dict[str, Any] | None:
    for key in ("text_layers", "material_layers"):
        for layer in template.get(key, []):
            if layer.get("id") == layer_id:
                return layer
    return None


def _timeline_events_from_template_layers(
    scene_cuts: list[float],
    audio_events: list[dict[str, Any]],
    text_layers: list[dict[str, Any]],
    material_layers: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for cut in scene_cuts:
        cut_at = round(float(cut), 3)
        nearest_audio = _nearest_audio_event(cut_at, audio_events, tolerance=0.1)
        events.append(
            {
                "type": "hard_cut",
                "at": cut_at,
                "snapped_to_audio_peak": nearest_audio.get("at") if nearest_audio else None,
                "audio_strength": nearest_audio.get("strength") if nearest_audio else None,
            }
        )
    for layer in text_layers:
        events.append(
            {
                "type": "text_appear",
                "at": layer.get("start"),
                "layer_id": layer.get("id"),
                "animation": layer.get("animation", {}),
                "effect_ref": layer.get("effect_ref"),
            }
        )
    for layer in material_layers:
        events.append(
            {
                "type": "material_appear",
                "at": layer.get("start"),
                "layer_id": layer.get("id"),
                "animation": layer.get("animation", {}),
                "effect_ref": layer.get("effect_ref"),
            }
        )
    return sorted(events, key=lambda item: float(item.get("at") or 0))


def _infer_layer_effect_ref(kind: str, layer: dict[str, Any]) -> dict[str, Any]:
    animation_type = str(layer.get("animation", {}).get("type", "static"))
    layer_type = str(layer.get("type", ""))
    style_type = str(layer.get("style", {}).get("type", ""))

    if layer_type == "dark_album_background":
        return _effect_match("dark_album_lockscreen", 0.94, "material type is dark album lockscreen background")
    if layer_type == "gradient_circle":
        return _effect_match("gradient_sticker_pop", 0.9, "material type is gradient circle")
    if layer_type == "bottom_reveal":
        return _effect_match("bottom_reveal_overlay", 0.92, "material type is bottom reveal mask")
    if layer_type == "flash_overlay":
        return _effect_match("flash_transition", 0.92, "material type is flash overlay")
    if layer_type == "rounded_label" or style_type == "rounded_label":
        return _effect_match("lower_third_slide", 0.82, "rounded label material maps to lower-third slide")
    if style_type == "rounded_music_card":
        return _effect_match("text_fade_slide_up", 0.78, "music card usually enters with lockscreen text")

    if kind == "text":
        if animation_type in {"fade_slide_up", "smooth_slide_up"}:
            return _effect_match("text_fade_slide_up", 0.88, "text animation slides upward while fading")
        if animation_type == "slide_from_left":
            return _effect_match("text_slide_from_left", 0.9, "text animation slides from left")
        if animation_type == "slide_from_right":
            return _effect_match("text_slide_from_right", 0.9, "text animation slides from right")
        if animation_type in {"pop_in", "scale_fade"}:
            return _effect_match("text_pop_shadow", 0.86, "text animation pops or scales in")
        if animation_type == "static":
            return _effect_match("text_static", 0.8, "text has no entrance animation")

    return _effect_match(None, 0.0, "no matching built-in effect rule yet")


def _effect_match(effect_ref: str | None, confidence: float, reason: str) -> dict[str, Any]:
    return {"effect_ref": effect_ref, "confidence": confidence, "reason": reason}


def _summarize_layer_style(style: dict[str, Any]) -> dict[str, Any]:
    keys = [
        "type",
        "font_size",
        "color",
        "position",
        "shadow",
        "material_type",
        "width",
        "height",
        "opacity",
    ]
    return {key: style[key] for key in keys if key in style}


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


def _load_font(size: int, text: str = "", font_family: str | None = None):
    from PIL import ImageFont

    preferred_font = _font_path_for_preset(font_family)
    if preferred_font:
        try:
            return ImageFont.truetype(str(preferred_font), size=size)
        except OSError:
            pass

    cjk_first = any("\u3400" <= char <= "\u9fff" for char in text)
    candidates = (
        [
            "/System/Library/Fonts/STHeiti Medium.ttc",
            "/System/Library/Fonts/Hiragino Sans GB.ttc",
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
        ]
        if cjk_first
        else [
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
            "/System/Library/Fonts/STHeiti Medium.ttc",
        ]
    )
    candidates.extend(
        [
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/System/Library/Fonts/Supplemental/Helvetica.ttf",
        ]
    )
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


def _template_render_segments(template: dict[str, Any]) -> list[dict[str, Any]]:
    slots = [slot for slot in template.get("slots", []) if slot.get("replaceable", True)]
    sync_points = _template_sync_points(template)
    segments: list[dict[str, Any]] = []
    for slot in slots:
        slot_start = float(slot["start"])
        slot_end = float(slot["end"])
        cuts = [cut for cut in sync_points if slot_start < cut < slot_end]
        boundaries = [slot_start] + cuts + [slot_end]
        for start, end in zip(boundaries, boundaries[1:]):
            if end - start < 0.05:
                continue
            segments.append({"slot": slot, "start": start, "end": end})
    return segments


def _resolve_transitions_for_boundaries(
    transitions: list[dict[str, Any]], boundary_times: list[float], tolerance: float = 0.25
) -> list[dict[str, Any]]:
    taxonomy_map = load_transition_library().get("transition_map", {})
    fallback = taxonomy_map.get("hard_cut", {"xfade_preset": "fade", "default_duration": 0.04})
    joins = []
    for boundary_time in boundary_times:
        candidates = [t for t in transitions if abs(float(t.get("at", 0)) - boundary_time) <= tolerance]
        match = min(candidates, key=lambda t: abs(float(t["at"]) - boundary_time)) if candidates else None
        type_id = match.get("type", "hard_cut") if match else "hard_cut"
        taxonomy_entry = taxonomy_map.get(type_id, fallback)
        duration = float(match.get("duration") or taxonomy_entry.get("default_duration", 0.04)) if match else float(fallback.get("default_duration", 0.04))
        joins.append(
            {
                "at": round(boundary_time, 2),
                "type": type_id,
                "xfade_preset": taxonomy_entry.get("xfade_preset", "fade"),
                "duration": duration,
            }
        )
    return joins


def _render_xfade_chain(
    segment_paths: list[Path],
    segment_durations: list[float],
    joins: list[dict[str, Any]],
    output_path: Path,
) -> None:
    require_binary("ffmpeg")
    if len(segment_paths) == 1:
        run(["ffmpeg", "-hide_banner", "-y", "-i", str(segment_paths[0]), "-c", "copy", "-movflags", "+faststart", str(output_path)])
        return

    filters: list[str] = []
    running_duration = segment_durations[0]
    prev_label = "0:v"
    last_index = len(segment_paths) - 1
    for i in range(1, len(segment_paths)):
        join = joins[i - 1]
        safe_duration = max(0.04, min(join["duration"], 0.6, 0.4 * segment_durations[i - 1], 0.4 * segment_durations[i]))
        offset = max(0.0, running_duration - safe_duration)
        out_label = "vout" if i == last_index else f"v{i}"
        filters.append(f"[{prev_label}][{i}:v]xfade=transition={join['xfade_preset']}:duration={safe_duration:.3f}:offset={offset:.3f}[{out_label}]")
        running_duration = running_duration + segment_durations[i] - safe_duration
        prev_label = out_label

    command = ["ffmpeg", "-hide_banner", "-y"]
    for path in segment_paths:
        command += ["-i", str(path)]
    command += [
        "-filter_complex",
        ";".join(filters),
        "-map",
        f"[{prev_label}]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-an",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    run(command)


def _component_parameters(template: dict[str, Any], component_id: str, effect_name: str | None = None) -> dict[str, Any]:
    if component_id not in template.get("assets", {}).get("library_components", []):
        return {}
    component = load_asset_library().get("component_map", {}).get(component_id, {})
    if not effect_name:
        return component.get("parameters", {})
    for effect in component.get("effects", []):
        if effect.get("effect") == effect_name:
            return effect.get("parameters", {})
    return {}


def _template_effect_params(template: dict[str, Any], target_slot: str, effect_type: str) -> dict[str, Any]:
    for effect in template.get("effects", []):
        if effect.get("target_slot") == target_slot and effect.get("type") == effect_type:
            params = effect.get("params", {})
            return params if isinstance(params, dict) else {}
    return {}


def _deep_merge(base: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _deep_merge(base[key], value)
        else:
            base[key] = value
    return base


def _library_effect(effect_id: str | None) -> dict[str, Any]:
    if not effect_id:
        return {}
    return load_asset_library().get("component_map", {}).get(effect_id, {})


def _layer_animation(layer: dict[str, Any]) -> dict[str, Any]:
    effect = _library_effect(layer.get("effect_ref"))
    animation = effect.get("parameters", {}).get("animation", {}).copy()
    animation.update(layer.get("animation", {}))
    return animation


def _layer_style(layer: dict[str, Any]) -> dict[str, Any]:
    effect = _library_effect(layer.get("effect_ref"))
    style = effect.get("parameters", {}).get("style_defaults", {}).copy()
    style.update(layer.get("style", {}))
    return style


def _layer_type(layer: dict[str, Any]) -> str:
    effect = _library_effect(layer.get("effect_ref"))
    return str(effect.get("parameters", {}).get("material_type") or layer.get("type", ""))


def _render_perspective_gallery_segment(
    source: Path,
    output_path: Path,
    width: int,
    height: int,
    duration: float,
    fps: int,
    params: dict[str, Any] | None = None,
) -> None:
    require_binary("ffmpeg")
    try:
        from PIL import Image, ImageEnhance, ImageOps
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for perspective gallery rendering. Install with: python3 -m pip install pillow") from exc

    frame_dir = output_path.parent / f"{output_path.stem}-frames"
    frame_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in frame_dir.glob("*.png"):
        old_frame.unlink()

    raw_dir = frame_dir / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    for old_frame in raw_dir.glob("*.png"):
        old_frame.unlink()

    params = params or {}
    frame_count = max(1, int(math.ceil(duration * fps)))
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
            f"fps={fps}",
            str(raw_dir / "raw-%05d.png"),
        ]
    )
    raw_frames = sorted(raw_dir.glob("raw-*.png"))
    if not raw_frames:
        raise VideoEditorError(f"Could not extract opening frames from: {source}")

    for index in range(frame_count):
        progress = index / max(1, frame_count - 1)
        eased = _opening_motion_ease(progress, params)
        frame_path = raw_frames[min(index, len(raw_frames) - 1)]
        frame = Image.open(frame_path).convert("RGBA")
        frame = _opening_pan_frame(frame, width, height, eased, params)
        frame = ImageEnhance.Contrast(frame).enhance(float(params.get("contrast", 1.08)))
        frame = ImageEnhance.Brightness(frame).enhance(float(params.get("brightness", 0.82)))

        plane = Image.new("RGBA", (width, height), (0, 0, 0, 255))
        quad = _opening_gallery_quad(width, height, eased, params)
        transformed = _warp_to_quad(frame, (width, height), quad)
        plane.alpha_composite(transformed)
        if params.get("vignette", True):
            _apply_soft_vignette(plane, strength=float(params.get("vignette_strength", 0.62)))
        plane.save(frame_dir / f"composed-{index + 1:05d}.png")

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
            str(output_path),
        ]
    )


def _opening_gallery_quad(width: int, height: int, eased: float, params: dict[str, Any] | None = None) -> list[tuple[float, float]]:
    params = params or {}
    default_start = {
        "top_left": [0.08, 0.12],
        "top_right": [0.96, -0.02],
        "bottom_left": [-0.12, 0.92],
        "bottom_right": [0.9, 0.74],
    }
    default_end = {
        "top_left": [0.02, -0.03],
        "top_right": [0.94, -0.15],
        "bottom_left": [-0.18, 0.76],
        "bottom_right": [0.86, 0.58],
    }
    start = params.get("quad_start", default_start)
    end = params.get("quad_end", default_end)
    keys = ["top_left", "top_right", "bottom_left", "bottom_right"]
    return [
        (
            width * _lerp(float(start[key][0]), float(end[key][0]), eased),
            height * _lerp(float(start[key][1]), float(end[key][1]), eased),
        )
        for key in keys
    ]


def _opening_motion_ease(progress: float, params: dict[str, Any] | None = None) -> float:
    params = params or {}
    progress = _clamp(progress, 0.0, 1.0)
    curve = str(params.get("motion_curve", params.get("easing", "ease_out_expo"))).lower()
    if curve in {"ease_out_expo", "expo_out", "fast_to_slow"}:
        power = float(params.get("motion_power", 6.5))
        return 1.0 if progress >= 1.0 else 1.0 - pow(2.0, -power * progress)
    if curve in {"ease_out_quint", "quint_out"}:
        return 1.0 - pow(1.0 - progress, 5)
    if curve in {"linear"}:
        return progress
    return _ease_out_cubic(progress)


def _opening_pan_frame(frame, width: int, height: int, eased: float, params: dict[str, Any]):
    from PIL import Image, ImageOps

    scale = float(params.get("source_scale", 1.0))
    if scale <= 1.001:
        return ImageOps.fit(frame, (width, height), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))

    large_width = int(width * scale)
    large_height = int(height * scale)
    large = ImageOps.fit(frame, (large_width, large_height), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    max_x = max(0, large_width - width)
    max_y = max(0, large_height - height)
    pan_start = params.get("source_pan_start", {"x": 0.52, "y": 0.86})
    pan_end = params.get("source_pan_end", {"x": 0.42, "y": 0.16})
    start_x = float(pan_start.get("x", 0.5))
    start_y = float(pan_start.get("y", 0.8))
    end_x = float(pan_end.get("x", 0.5))
    end_y = float(pan_end.get("y", 0.2))
    left = int(_lerp(start_x, end_x, eased) * max_x)
    top = int(_lerp(start_y, end_y, eased) * max_y)
    return large.crop((left, top, left + width, top + height))


def _warp_to_quad(image, size: tuple[int, int], quad: list[tuple[float, float]]):
    from PIL import Image

    width, height = size
    source = [(0, 0), (image.width, 0), (0, image.height), (image.width, image.height)]
    coeffs = _perspective_coefficients(quad, source)
    return image.transform((width, height), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BICUBIC)


def _perspective_coefficients(output_points: list[tuple[float, float]], input_points: list[tuple[float, float]]) -> list[float]:
    matrix: list[list[float]] = []
    vector: list[float] = []
    for (x, y), (u, v) in zip(output_points, input_points):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        vector.extend([u, v])
    return _solve_linear_system(matrix, vector)


def _solve_linear_system(matrix: list[list[float]], vector: list[float]) -> list[float]:
    size = len(vector)
    rows = [row[:] + [value] for row, value in zip(matrix, vector)]
    for col in range(size):
        pivot = max(range(col, size), key=lambda row: abs(rows[row][col]))
        rows[col], rows[pivot] = rows[pivot], rows[col]
        pivot_value = rows[col][col]
        if abs(pivot_value) < 1e-9:
            raise VideoEditorError("Perspective transform could not be solved.")
        for item in range(col, size + 1):
            rows[col][item] /= pivot_value
        for row in range(size):
            if row == col:
                continue
            factor = rows[row][col]
            for item in range(col, size + 1):
                rows[row][item] -= factor * rows[col][item]
    return [rows[row][size] for row in range(size)]


def _apply_soft_vignette(image, strength: float = 0.55) -> None:
    from PIL import Image, ImageDraw

    width, height = image.size
    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    steps = 64
    for step in range(steps):
        alpha = int(255 * strength * (step / steps) ** 2)
        inset_x = int(width * step / steps * 0.52)
        inset_y = int(height * step / steps * 0.52)
        if inset_x >= width - inset_x or inset_y >= height - inset_y:
            break
        draw.rectangle([inset_x, inset_y, width - inset_x, height - inset_y], outline=(0, 0, 0, alpha), width=8)
    image.alpha_composite(overlay)


def _template_sync_points(template: dict[str, Any]) -> list[float]:
    points = sorted(float(item["at"]) for item in template.get("transitions", []) if "at" in item)
    merged: list[float] = []
    for point in points:
        if merged and point - merged[-1] < 0.12:
            continue
        merged.append(round(point, 3))
    return merged


def _snap_template_time(template: dict[str, Any], point: float) -> float:
    audio_events = [
        (float(item["at"]), float(item.get("strength", 0)), item.get("type"))
        for item in template.get("audio_events", [])
        if item.get("type") in {"audio_peak", "audio_onset"}
    ]
    nearby = [
        (abs(event_at - point), event_at, strength, event_type)
        for event_at, strength, event_type in audio_events
        if abs(event_at - point) <= 0.16
    ]
    if not nearby:
        return point
    _, snapped_at, _, _ = max(
        nearby,
        key=lambda item: item[2] + (0.1 if item[3] == "audio_onset" else 0.0) - item[0] * 1.6,
    )
    return snapped_at


def _snap_overlay_layers_to_audio(template: dict[str, Any], layers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    snapped_layers: list[dict[str, Any]] = []
    for layer in layers:
        copied = dict(layer)
        snapped_layers.append(copied)
    return snapped_layers


def _structured_slot_filter(slot: dict[str, Any], width: int, height: int, duration: float, beat_index: int = 0) -> str:
    base = f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1"
    if slot.get("id") != "opening_gallery_slide":
        if beat_index == 0:
            return base
        return f"{base},fade=t=in:st=0:d=0.08"
    move_duration = max(0.1, duration)
    return (
        f"scale={int(width * 1.28)}:{int(height * 1.28)}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height}:"
        f"x='(in_w-out_w)/2-28*t/{move_duration}':"
        f"y='(in_h-out_h)*(1-t/{move_duration})',"
        f"perspective="
        "x0=72:y0=116:"
        "x1=684:y1=-10:"
        "x2=-64:y2=872:"
        "x3=650:y3=704:"
        "sense=destination,"
        "format=rgba,"
        "vignette=angle=PI/4:mode=forward,"
        "eq=brightness=-0.04:contrast=1.12:saturation=0.9,"
        "setsar=1"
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

    text_layers = _snap_overlay_layers_to_audio(template, template.get("text_layers", []))
    material_layers = _snap_overlay_layers_to_audio(template, template.get("material_layers", []))
    base_frames = sorted(frame_dir.glob("base-*.png"))
    try:
        from PIL import Image
    except ImportError as exc:
        raise VideoEditorError("Pillow is required for structured text rendering. Install with: python3 -m pip install pillow") from exc

    for index, base_frame_path in enumerate(base_frames):
        t = index / fps
        base = Image.open(base_frame_path).convert("RGBA")
        overlay = _render_structured_text_frame(width, height, t, text_layers, material_layers)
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


def _render_structured_text_frame(
    width: int,
    height: int,
    t: float,
    text_layers: list[dict[str, Any]],
    material_layers: list[dict[str, Any]] | None = None,
):
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    for layer in material_layers or []:
        if layer.get("enabled") is False:
            continue
        _draw_material_layer(image, draw, width, height, t, layer)
    for layer in text_layers:
        if layer.get("enabled") is False:
            continue
        start = float(layer.get("start", 0))
        end = float(layer.get("end", 0))
        if not (start <= t < end):
            continue
        animation = _layer_animation(layer)
        alpha, scale, x_offset, y_offset = _layer_animation_state(animation, t - start, end - start)
        style = _layer_style(layer)
        if style.get("type") == "rounded_music_card":
            _draw_music_card_layer(draw, width, height, layer.get("text", ""), style=style, alpha=alpha, y_offset=y_offset)
            continue
        text = str(layer.get("text", ""))
        font_size = int(style.get("font_size", 42))
        color = _hex_to_rgba(style.get("color", "#ffffff"))
        position = style.get("position", {})
        x = _resolve_position(position.get("x", 0), width, text=text, font_size=font_size) + x_offset
        y = _resolve_position(position.get("y", 0), height) + y_offset
        _draw_animated_text(
            image,
            text,
            x,
            y,
            font_size,
            color,
            alpha,
            scale,
            shadow=bool(style.get("shadow")),
            font_family=style.get("font_family"),
        )
    return image


def _draw_material_layer(base_image, draw, width: int, height: int, t: float, layer: dict[str, Any]) -> None:
    start = float(layer.get("start", 0))
    end = float(layer.get("end", 0))
    if not (start <= t < end):
        return
    animation = _layer_animation(layer)
    alpha, scale, x_offset, y_offset = _layer_animation_state(animation, t - start, end - start)
    style = _layer_style(layer)
    layer_type = _layer_type(layer)
    if layer_type == "dark_album_background":
        background = _dark_album_background(width, height, style, alpha)
        base_image.alpha_composite(background, (0, 0))
    elif layer_type == "gradient_circle":
        diameter = int(style.get("diameter", 190) * scale)
        x = _resolve_position(style.get("x", width // 2), width) - diameter // 2
        y = _resolve_position(style.get("y", height // 2), height) - diameter // 2 + y_offset
        gradient = _gradient_circle(diameter, style.get("colors", ["#7c3aed", "#f97316"]), alpha)
        base_image.alpha_composite(gradient, (x, y))
    elif layer_type == "rounded_label":
        label_w = int(style.get("width", 230) * scale)
        x = _resolve_position(style.get("x", 80), width, box_width=label_w) + x_offset
        y = _resolve_position(style.get("y", 120), height) + y_offset
        label_h = int(style.get("height", 72) * scale)
        draw.rounded_rectangle([x, y, x + label_w, y + label_h], radius=18, fill=(255, 255, 255, min(235, alpha)))
        text = str(layer.get("text", ""))
        font = _load_font(int(style.get("font_size", 30) * scale), text)
        draw.text((x + 22, y + 18), text, font=font, fill=(24, 24, 28, alpha))
    elif layer_type == "bottom_reveal":
        reveal_height = int(style.get("height", height * 0.38))
        eased = _ease_out_cubic(min(max((t - start) / max(0.01, float(animation.get("duration", 0.52))), 0.0), 1.0))
        top = height - int(reveal_height * eased)
        color = _hex_to_rgba(style.get("color", "#111827"))
        opacity = int(255 * float(style.get("opacity", 0.86)))
        draw.rectangle([0, top, width, height], fill=(color[0], color[1], color[2], min(opacity, alpha)))
    elif layer_type == "flash_overlay":
        local_t = t - start
        flash_duration = max(0.01, float(animation.get("duration", 0.16)))
        pulse = max(0.0, 1.0 - abs(local_t / flash_duration - 0.5) * 2.0)
        eased = math.sin(pulse * math.pi / 2)
        color = _hex_to_rgba(style.get("color", "#ffffff"))
        opacity = int(255 * float(style.get("opacity", 0.88)) * eased)
        draw.rectangle([0, 0, width, height], fill=(color[0], color[1], color[2], min(opacity, alpha)))


def _dark_album_background(width: int, height: int, style: dict[str, Any], alpha: int):
    from PIL import Image, ImageDraw

    alpha = 255
    color = _hex_to_rgba(style.get("base_color", "#111419"))
    base = Image.new("RGBA", (width, height), (color[0], color[1], color[2], 255))
    draw = ImageDraw.Draw(base)
    draw.rectangle([0, 0, width, height], fill=(color[0], color[1], color[2], 255))
    for y in range(height):
        shade = int(15 + 18 * (y / max(1, height)))
        draw.line([(0, y), (width, y)], fill=(shade, shade + 2, shade + 7, 255), width=1)

    card_size = int(style.get("album_card_size", min(width - 160, 560)))
    x1 = (width - card_size) // 2
    y1 = 264
    x2 = x1 + card_size
    y2 = y1 + card_size
    draw.rounded_rectangle([x1, y1, x2, y2], radius=28, fill=(71, 74, 82, int(alpha * 0.98)))
    draw.rectangle([x1, y1 + card_size * 0.54, x2, y2], fill=(20, 22, 27, int(alpha * 0.9)))
    draw.ellipse([x1 + 250, y1 + 230, x1 + 430, y1 + 610], fill=(13, 14, 18, int(alpha * 0.96)))
    draw.rectangle([x1 + 120, y1 + 300, x1 + 355, y1 + 362], fill=(19, 21, 25, int(alpha * 0.98)))
    draw.rounded_rectangle([x1, y1, x2, y2], radius=28, outline=(150, 153, 160, int(alpha * 0.18)), width=2)

    if style.get("grain", True):
        for row in range(0, height, 19):
            draw.point([(col, row) for col in range(0, width, 23)], fill=(255, 255, 255, int(alpha * 0.05)))
    return base


def _with_alpha(color: tuple[int, int, int, int], alpha: int) -> tuple[int, int, int, int]:
    return (color[0], color[1], color[2], min(color[3], alpha))


def _gradient_circle(diameter: int, colors: list[str], alpha: int):
    from PIL import Image, ImageDraw

    diameter = max(1, diameter)
    start = _hex_to_rgba(colors[0] if colors else "#7c3aed")
    end = _hex_to_rgba(colors[1] if len(colors) > 1 else "#f97316")
    image = Image.new("RGBA", (diameter, diameter), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    center = diameter / 2
    for radius in range(diameter // 2, 0, -1):
        progress = radius / max(1, diameter / 2)
        r = int(_lerp(end[0], start[0], progress))
        g = int(_lerp(end[1], start[1], progress))
        b = int(_lerp(end[2], start[2], progress))
        draw.ellipse([center - radius, center - radius, center + radius, center + radius], fill=(r, g, b, alpha))
    return image


def _layer_animation_state(animation: dict[str, Any], local_t: float, duration: float) -> tuple[int, float, int, int]:
    animation_type = animation.get("type", "static")
    entrance = min(max(local_t / float(animation.get("duration", 0.28)), 0.0), 1.0)
    eased = _ease_out_cubic(entrance)
    if animation_type in {"fade_slide_up", "smooth_slide_up"}:
        distance = int(animation.get("distance", 48))
        return int(255 * eased), 1.0, 0, int((1.0 - eased) * distance)
    if animation_type == "slide_from_left":
        distance = int(animation.get("distance", 88))
        return int(255 * eased), 1.0, -int((1.0 - eased) * distance), 0
    if animation_type == "slide_from_right":
        distance = int(animation.get("distance", 88))
        return int(255 * eased), 1.0, int((1.0 - eased) * distance), 0
    if animation_type == "slide_from_bottom":
        distance = int(animation.get("distance", 120))
        return int(255 * eased), 1.0, 0, int((1.0 - eased) * distance)
    if animation_type == "bottom_reveal":
        return int(255 * eased), 1.0, 0, 0
    if animation_type == "flash":
        return 255, 1.0, 0, 0
    if animation_type in {"pop_in", "scale_fade"}:
        return int(255 * eased), 0.88 + 0.12 * _ease_out_back(entrance), 0, int((1.0 - eased) * 12)
    return 255, 1.0, 0, 0


def _ease_out_cubic(value: float) -> float:
    value = min(max(value, 0.0), 1.0)
    return 1 - (1 - value) ** 3


def _ease_out_back(value: float) -> float:
    value = min(max(value, 0.0), 1.0)
    c1 = 1.70158
    c3 = c1 + 1
    return 1 + c3 * (value - 1) ** 3 + c1 * (value - 1) ** 2


def _draw_animated_text(
    base_image,
    text: str,
    x: int,
    y: int,
    font_size: int,
    color: tuple[int, int, int, int],
    alpha: int,
    scale: float,
    shadow: bool = False,
    font_family: str | None = None,
) -> None:
    from PIL import Image, ImageDraw

    font = _load_font(font_size, text, font_family=font_family)
    scratch = Image.new("RGBA", (max(1, int(len(text) * font_size * 1.2)), font_size * 3), (0, 0, 0, 0))
    scratch_draw = ImageDraw.Draw(scratch)
    bbox = scratch_draw.textbbox((0, 0), text, font=font)
    text_w = max(1, bbox[2] - bbox[0])
    text_h = max(1, bbox[3] - bbox[1])
    layer = Image.new("RGBA", (text_w + 16, text_h + 16), (0, 0, 0, 0))
    layer_draw = ImageDraw.Draw(layer)
    fill = (color[0], color[1], color[2], min(color[3], alpha))
    if shadow:
        layer_draw.text((11, 11 - bbox[1]), text, font=font, fill=(0, 0, 0, min(160, alpha)))
    layer_draw.text((8, 8 - bbox[1]), text, font=font, fill=fill)
    if abs(scale - 1.0) > 0.01:
        scaled_size = (max(1, int(layer.width * scale)), max(1, int(layer.height * scale)))
        layer = layer.resize(scaled_size, Image.Resampling.LANCZOS)
    paste_x = int(x - (layer.width - text_w) / 2)
    paste_y = int(y - (layer.height - text_h) / 2)
    base_image.alpha_composite(layer, (paste_x, paste_y))


def _draw_music_card_layer(
    draw,
    width: int,
    height: int,
    text: str,
    style: dict[str, Any] | None = None,
    alpha: int = 255,
    y_offset: int = 0,
) -> None:
    style = style or {}
    lines = text.splitlines() or ["luther", "Kendrick Lamar & SZA"]
    title = lines[0]
    subtitle = lines[1] if len(lines) > 1 else ""
    font_medium = _load_font(28, title)
    font_small = _load_font(22, subtitle)
    position = style.get("position", {})
    x1 = _resolve_position(position.get("x", 24), width)
    y1 = _resolve_position(position.get("y", "bottom-238"), height) + y_offset
    x2 = width - x1
    y2 = y1 + 122
    if style.get("theme") == "dark_ios":
        draw.rounded_rectangle([x1, y1, x2, y2], radius=24, fill=(18, 18, 22, min(235, alpha)))
        draw.rounded_rectangle([x1 + 24, y1 + 24, x1 + 94, y1 + 94], radius=14, fill=(52, 52, 58, min(245, alpha)))
        draw.text((x1 + 116, y1 + 30), title, font=font_medium, fill=(244, 244, 247, alpha))
        draw.text((x1 + 116, y1 + 70), subtitle, font=font_small, fill=(176, 176, 184, alpha))
        return
    draw.rounded_rectangle([x1, y1, x2, y2], radius=24, fill=(255, 255, 255, min(238, alpha)))
    draw.rounded_rectangle([x1 + 26, y1 + 26, x1 + 96, y1 + 96], radius=14, fill=(72, 82, 130, alpha))
    draw.text((x1 + 116, y1 + 32), title, font=font_medium, fill=(20, 20, 24, alpha))
    draw.text((x1 + 116, y1 + 72), subtitle, font=font_small, fill=(92, 92, 98, alpha))


def _resolve_position(value: Any, size: int, text: str = "", font_size: int = 0, box_width: int = 0) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str):
        if value == "center":
            width = box_width or _estimate_text_width(text, font_size)
            return size // 2 - width // 2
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
            "id": "douyin_brand",
            "text": "抖音",
            "start": 0.0,
            "end": 3.39,
            "target_slot": "opening_gallery_slide",
            "replaceable": False,
            "effect_ref": "text_static",
            "style": {"font_size": 30, "color": "#ffffff", "position": {"x": 16, "y": 44}, "shadow": True},
            "animation": {"type": "static"},
        },
        {
            "id": "douyin_account",
            "text": "抖音号: 35705215096",
            "start": 0.0,
            "end": 3.39,
            "target_slot": "opening_gallery_slide",
            "replaceable": False,
            "effect_ref": "text_static",
            "style": {"font_size": 22, "color": "#ffffff", "position": {"x": 12, "y": 92}, "shadow": True},
            "animation": {"type": "static"},
        },
        {
            "id": "lock_time",
            "text": "02:31",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "effect_ref": "text_fade_slide_up",
            "style": {"font_size": 150, "color": "#f1f1f4", "position": {"x": "center", "y": 62}},
            "animation": {"type": "fade_slide_up", "duration": 0.38, "distance": 58},
        },
        {
            "id": "lock_date",
            "text": "12月1日周一",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "effect_ref": "text_fade_slide_up",
            "style": {"font_size": 32, "color": "#e9e9ee", "position": {"x": "center", "y": 36}},
            "animation": {"type": "fade_slide_up", "duration": 0.38, "distance": 42},
        },
        {
            "id": "music_card",
            "text": "luther\nKendrick Lamar & SZA",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": True,
            "effect_ref": "text_fade_slide_up",
            "style": {"type": "rounded_music_card", "theme": "dark_ios", "position": {"x": 24, "y": "bottom-238"}},
            "animation": {"type": "fade_slide_up", "duration": 0.42, "distance": 64},
        },
        {
            "id": "lyric_baby",
            "text": "Baby",
            "start": round(lyric_01_start, 2),
            "end": round(lyric_01_end, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": True,
            "effect_ref": "text_slide_from_left",
            "style": {"font_size": 54, "color": "#ffdc36", "position": {"x": 96, "y": 120}, "shadow": True},
            "animation": {"type": "slide_from_left", "duration": 0.42, "distance": 168},
        },
        {
            "id": "lyric_you",
            "text": "You",
            "start": round(lyric_01_start, 2),
            "end": round(lyric_01_end, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": True,
            "effect_ref": "text_slide_from_right",
            "style": {"font_size": 54, "color": "#ffffff", "position": {"x": "right-220", "y": 188}, "shadow": True},
            "animation": {"type": "slide_from_right", "duration": 0.42, "distance": 168},
        },
        {
            "id": "lyric_when_im",
            "text": "When I'm",
            "start": round(lyric_02_start, 2),
            "end": round(lyric_02_end, 2),
            "target_slot": "lyric_scene_02",
            "replaceable": True,
            "effect_ref": "text_slide_from_left",
            "style": {"font_size": 54, "color": "#ffdc36", "position": {"x": 92, "y": 132}, "shadow": True},
            "animation": {"type": "slide_from_left", "duration": 0.42, "distance": 168},
        },
    ]


def _template_material_layers(slots: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    slot_map = {slot["id"]: slot for slot in (slots or [])}
    lock_start = float(slot_map.get("lock_screen_background", {}).get("start", 3.39))
    lock_end = float(slot_map.get("lock_screen_background", {}).get("end", 3.92))
    main_scene = slot_map.get("main_scene_01", {})
    lyric_scene = slot_map.get("lyric_scene_01", {})
    sticker_start = float(main_scene.get("end", 5.09)) - 0.28
    sticker_end = float(lyric_scene.get("start", 6.49))
    main_start = float(main_scene.get("start", 3.92))
    main_end = float(main_scene.get("end", 5.09))
    lyric_02 = slot_map.get("lyric_scene_02", {})
    lyric_02_start = float(lyric_02.get("start", 8.56))
    return [
        {
            "id": "dark_album_lockscreen_background",
            "type": "dark_album_background",
            "component": "dark_album_background",
            "start": round(lock_start, 2),
            "end": round(lock_end, 2),
            "target_slot": "lock_screen_background",
            "replaceable": False,
            "effect_ref": "dark_album_lockscreen",
            "style": {
                "base_color": "#111419",
                "album_card_size": 560,
                "grain": True,
                "opacity": 0.98,
            },
            "animation": {"type": "static"},
        },
        {
            "id": "main_lower_third",
            "type": "rounded_label",
            "start": round(main_start + 0.08, 2),
            "end": round(min(main_end, main_start + 1.1), 2),
            "target_slot": "main_scene_01",
            "replaceable": True,
            "text": "daily reset",
            "effect_ref": "lower_third_slide",
            "style": {
                "x": "center",
                "y": "bottom-190",
                "width": 360,
                "height": 76,
                "font_size": 30,
            },
            "animation": {"type": "slide_from_bottom", "duration": 0.34, "distance": 120},
        },
        {
            "id": "scene_beat_sticker",
            "type": "gradient_circle",
            "start": round(sticker_start, 2),
            "end": round(sticker_end, 2),
            "target_slot": "main_scene_01",
            "replaceable": True,
            "effect_ref": "gradient_sticker_pop",
            "style": {
                "x": "center",
                "y": 390,
                "diameter": 210,
                "colors": ["#8b5cf6", "#fb7185"],
            },
            "animation": {"type": "pop_in", "duration": 0.18},
        },
        {
            "id": "lyric_bottom_reveal",
            "type": "bottom_reveal",
            "start": round(max(lyric_02_start - 0.38, 0.0), 2),
            "end": round(lyric_02_start + 0.58, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": True,
            "effect_ref": "bottom_reveal_overlay",
            "style": {"color": "#0f172a", "height": 390, "opacity": 0.78},
            "animation": {"type": "bottom_reveal", "duration": 0.52},
        },
        {
            "id": "beat_flash_transition",
            "type": "flash_overlay",
            "start": round(sticker_end, 2),
            "end": round(sticker_end + 0.16, 2),
            "target_slot": "lyric_scene_01",
            "replaceable": False,
            "effect_ref": "flash_transition",
            "style": {"color": "#ffffff", "opacity": 0.72},
            "animation": {"type": "flash", "duration": 0.16},
        },
    ]


def _template_required_assets(slots: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    required: list[dict[str, Any]] = []
    for slot in slots or []:
        required.append(
            {
                "id": f"replacement_for_{slot['id']}",
                "kind": slot.get("type", "video"),
                "source": "replacement_manifest",
                "slot_id": slot["id"],
                "required": bool(slot.get("replaceable", True)),
                "can_ai_generate": slot["id"] in {"opening_gallery_slide", "lock_screen_background"},
                "notes": slot.get("expected_content", ""),
            }
        )
    required.extend(
        [
            {
                "id": "perspective_gallery_intro",
                "kind": "effect_component",
                "source": "builtin",
                "required": True,
                "can_ai_generate": False,
                "notes": "Built-in component for the opening gallery perspective motion.",
            },
            {
                "id": "douyin_ui_overlay",
                "kind": "overlay_component",
                "source": "builtin",
                "required": True,
                "can_ai_generate": False,
                "notes": "Built-in fixed UI overlay matched to the reference opening.",
            },
            {
                "id": "dark_album_background",
                "kind": "generated_background",
                "source": "builtin",
                "required": True,
                "can_ai_generate": True,
                "generation_prompt": "vertical dark iPhone lock screen background, monochrome album cover in center, moody grain texture, no readable text",
                "notes": "Generated fallback for a lockscreen album background when the reference asset cannot be extracted cleanly.",
            },
            {
                "id": "lower_third_slide",
                "kind": "effect_component",
                "source": "builtin",
                "required": True,
                "can_ai_generate": False,
                "notes": "Built-in lower-third slide-in title component.",
            },
            {
                "id": "bottom_reveal_overlay",
                "kind": "effect_component",
                "source": "builtin",
                "required": True,
                "can_ai_generate": False,
                "notes": "Built-in bottom mask/reveal component for wave-like or foreground cover effects.",
            },
            {
                "id": "flash_transition",
                "kind": "effect_component",
                "source": "builtin",
                "required": True,
                "can_ai_generate": False,
                "notes": "Built-in quick flash overlay for beat cuts.",
            },
        ]
    )
    return required


def _template_timeline_events(
    scene_cuts: list[float],
    audio_events: list[dict[str, Any]],
    slots: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for cut in scene_cuts:
        cut_at = round(float(cut), 3)
        nearest_audio = _nearest_audio_event(cut_at, audio_events, tolerance=0.1)
        events.append(
            {
                "type": "hard_cut",
                "at": cut_at,
                "snapped_to_audio_peak": nearest_audio.get("at") if nearest_audio else None,
                "audio_strength": nearest_audio.get("strength") if nearest_audio else None,
            }
        )
    for layer in _template_text_layers(slots):
        events.append({"type": "text_appear", "at": layer["start"], "layer_id": layer["id"], "animation": layer.get("animation", {})})
    for layer in _template_material_layers(slots):
        events.append({"type": "material_appear", "at": layer["start"], "layer_id": layer["id"], "animation": layer.get("animation", {})})
    return sorted(events, key=lambda item: float(item.get("at", 0)))


def _nearest_audio_event(at: float, audio_events: list[dict[str, Any]], tolerance: float) -> dict[str, Any] | None:
    candidates = [
        event
        for event in audio_events
        if event.get("type") == "audio_peak" and abs(float(event.get("at", 0)) - at) <= tolerance
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda event: float(event.get("strength", 0)))


def _rank_visual_component_candidates(
    kind: str,
    layer: dict[str, Any],
    component_map: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    effect_ref = layer.get("effect_ref")
    animation_type = str(_layer_animation(layer).get("type", "static")).lower()
    layer_type = str(layer.get("type", "")).lower()
    text = str(layer.get("text", "")).lower()
    target_slot = str(layer.get("target_slot", "")).lower()
    inferred = _infer_layer_effect_ref(kind, layer).get("effect_ref")
    candidates: list[dict[str, Any]] = []
    for component_id, component in component_map.items():
        if component.get("type") == "sound_effect":
            continue
        score = 0.0
        reasons: list[str] = []
        if effect_ref and component_id == effect_ref:
            score += 1.0
            reasons.append("exact effect_ref")
        if inferred and component_id == inferred:
            score += 0.72
            reasons.append("inferred local effect")
        component_type = str(component.get("type", "")).lower()
        category = str(component.get("category", "")).lower()
        if kind == "text" and ("text" in component_type or category == "text"):
            score += 0.12
        if kind == "material" and category in {"overlay", "background", "transition", "opening"}:
            score += 0.12
        haystack = " ".join(
            [
                component_id.replace("_", " "),
                str(component.get("description", "")),
                " ".join(str(item) for item in component.get("match_hints", [])),
            ]
        ).lower()
        for token in {animation_type, layer_type, target_slot.replace("_", " "), text}:
            if token and len(token) >= 4 and token in haystack:
                score += 0.12
                reasons.append(f"hint:{token[:32]}")
        if "slide" in animation_type and "slide" in haystack:
            score += 0.16
            reasons.append("slide animation family")
        if "flash" in animation_type and "flash" in haystack:
            score += 0.2
            reasons.append("flash animation family")
        if "bottom" in animation_type and "bottom" in haystack:
            score += 0.14
            reasons.append("bottom reveal family")
        if score <= 0:
            continue
        candidates.append(
            {
                "component_id": component_id,
                "score": round(min(score, 1.0), 3),
                "type": component.get("type"),
                "category": component.get("category"),
                "description": component.get("description"),
                "reasons": reasons,
            }
        )
    return sorted(candidates, key=lambda item: item["score"], reverse=True)


def _learn_unmatched_visual_components(template_file: Path, visual_matches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    template_file = template_file.expanduser().resolve()
    template = json.loads(template_file.read_text(encoding="utf-8"))
    template_id = _safe_id(str(template.get("template_id") or template.get("name") or template_file.stem))
    learned: list[dict[str, Any]] = []
    all_layers = {
        str(layer.get("id")): layer
        for key in ("text_layers", "material_layers")
        for layer in template.get(key, [])
    }
    for match in visual_matches:
        if match.get("current_effect_found") or match.get("best_match"):
            continue
        layer_id = str(match.get("layer_id"))
        layer = all_layers.get(layer_id)
        if not layer:
            continue
        component_id = f"{template_id}_{_safe_id(layer_id)}_effect"
        relative_path = Path("effects") / "generated" / template_id / f"{component_id}.json"
        component_path = asset_library_dir() / relative_path
        component_path.parent.mkdir(parents=True, exist_ok=True)
        component = {
            "id": component_id,
            "type": "effect_component",
            "category": match.get("kind", "visual"),
            "description": f"Learned visual layer effect from {template_id}:{layer_id}.",
            "source_template": template_id,
            "source_layer_id": layer_id,
            "parameters": {
                "layer_type": layer.get("type"),
                "animation": _layer_animation(layer),
                "style_defaults": _layer_style(layer),
            },
            "match_hints": [
                str(layer.get("type", "")),
                str(_layer_animation(layer).get("type", "")),
                str(match.get("target_slot", "")),
            ],
            "reuse_policy": {
                "copy_animation": True,
                "copy_style_defaults": True,
                "allow_text_replacement": bool(layer.get("replaceable", True)),
            },
        }
        component_path.write_text(json.dumps(component, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        _register_library_component(component_id, relative_path)
        learned.append({"id": component_id, "component": str(component_path), "source_layer_id": layer_id})
    return learned


def _rank_sound_component_candidates(
    transition_at: float,
    nearest_audio: dict[str, Any] | None,
    sound_components: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    nearest_strength = float(nearest_audio.get("strength", 0)) if nearest_audio else 0.0
    nearest_type = nearest_audio.get("type") if nearest_audio else None
    for component in sound_components:
        trigger = component.get("trigger", {})
        trigger_event = trigger.get("nearest_audio_event") or {}
        score = 0.28
        reasons = ["sound_effect category"]
        if trigger.get("type") == "visual_cut":
            score += 0.2
            reasons.append("aligned to visual cut")
        if nearest_type and trigger_event.get("type") == nearest_type:
            score += 0.16
            reasons.append("same audio event type")
        trigger_strength = float(trigger_event.get("strength", 0) or 0)
        if nearest_audio:
            score += max(0.0, 0.22 - abs(trigger_strength - nearest_strength) * 0.18)
            reasons.append("similar audio strength")
        hints = " ".join(str(item) for item in component.get("match_hints", [])).lower()
        if "weng" in hints or "whoosh" in hints:
            score += 0.12
            reasons.append("weng/whoosh hint")
        template_time = trigger.get("template_time")
        if template_time is not None:
            distance = abs(float(template_time) - transition_at)
            if distance <= 0.08:
                score += 0.12
                reasons.append("same learned template timestamp")
        candidates.append(
            {
                "component_id": component.get("id"),
                "score": round(min(score, 1.0), 3),
                "audio": component.get("audio"),
                "duration": component.get("duration"),
                "source_template": component.get("source_template"),
                "description": component.get("description"),
                "reasons": reasons,
            }
        )
    return sorted(candidates, key=lambda item: item["score"], reverse=True)


def _library_match_recommendations(
    missing_visual: list[dict[str, Any]],
    unmatched_transitions: list[dict[str, Any]],
) -> list[str]:
    recommendations: list[str] = []
    if missing_visual:
        recommendations.append("Create new visual effect components for unmatched text/material layers.")
    if unmatched_transitions:
        recommendations.append("Extract transition sound effects for unmatched visual cut timestamps.")
    if not recommendations:
        recommendations.append("Template is fully covered by the current asset library; reuse matched components before creating new ones.")
    return recommendations


def _nearest_any_audio_event(at: float, audio_events: list[dict[str, Any]], tolerance: float) -> dict[str, Any] | None:
    candidates = [
        event
        for event in audio_events
        if event.get("type") in {"audio_peak", "audio_onset"} and abs(float(event.get("at", 0)) - at) <= tolerance
    ]
    if not candidates:
        return None
    event = max(candidates, key=lambda item: float(item.get("strength", 0)))
    return {
        "type": event.get("type"),
        "at": event.get("at"),
        "strength": event.get("strength"),
    }


def _fuse_transition_candidates(
    scene_cuts: list[float],
    frame_changes: list[dict[str, Any]],
    audio_events: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    visual_candidates: list[dict[str, Any]] = []
    for cut in scene_cuts:
        visual_candidates.append(
            {
                "at": float(cut),
                "sources": ["scene_cut"],
                "visual_score": 1.0,
            }
        )
    for change in frame_changes:
        visual_candidates.append(
            {
                "at": float(change["at"]),
                "sources": ["frame_change"],
                "visual_score": float(change.get("visual_score", 0.0)),
            }
        )
    visual_candidates.sort(key=lambda item: item["at"])

    merged: list[dict[str, Any]] = []
    for candidate in visual_candidates:
        if not merged or candidate["at"] - merged[-1]["at"] > 0.18:
            merged.append(candidate.copy())
            continue
        current = merged[-1]
        current["sources"] = sorted(set(current["sources"] + candidate["sources"]))
        if candidate["visual_score"] > current["visual_score"]:
            current["at"] = candidate["at"]
            current["visual_score"] = candidate["visual_score"]

    fused: list[dict[str, Any]] = []
    for candidate in merged:
        at = float(candidate["at"])
        nearest_audio = _nearest_any_audio_event(at, audio_events, tolerance=0.22)
        audio_strength = float(nearest_audio.get("strength", 0.0)) if nearest_audio else 0.0
        confidence = min(1.0, float(candidate["visual_score"]) * 0.76 + audio_strength * 0.24 + (0.08 if nearest_audio else 0.0))
        fused.append(
            {
                "at": round(at, 3),
                "confidence": round(confidence, 3),
                "sources": candidate["sources"],
                "visual_score": round(float(candidate["visual_score"]), 3),
                "nearest_audio_event": nearest_audio,
                "cut_rule": "use this visual timestamp; do not snap the cut to audio",
            }
        )
    return sorted(fused, key=lambda item: item["at"])


def _recommended_transition_candidates(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    recommended: list[dict[str, Any]] = []
    for candidate in candidates:
        sources = set(candidate.get("sources", []))
        audio = candidate.get("nearest_audio_event") or {}
        audio_strength = float(audio.get("strength", 0) or 0)
        confidence = float(candidate.get("confidence", 0))
        has_visual_cut = "scene_cut" in sources
        has_strong_audio = audio_strength >= 0.45
        if confidence >= 0.84 and (has_visual_cut or has_strong_audio):
            recommended.append(candidate)
    return recommended


def _template_audio_source(template: dict[str, Any], template_file: Path) -> Path | None:
    asset_audio = template.get("assets", {}).get("audio")
    if asset_audio:
        audio_path = template_file.parent / str(asset_audio)
        if audio_path.exists():
            return audio_path
    for layer in template.get("audio_layers", []):
        source = layer.get("source")
        if not source:
            continue
        layer_path = template_file.parent / str(source)
        if layer_path.exists():
            return layer_path
    reference = template.get("reference_video")
    if reference:
        reference_path = Path(str(reference)).expanduser()
        if reference_path.exists():
            return reference_path
    return None


def _safe_id(value: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", value.strip()).strip("-").lower() or "template"


def _register_library_component(component_id: str, relative_path: Path) -> None:
    library_path = asset_library_dir() / "library.json"
    library_path.parent.mkdir(parents=True, exist_ok=True)
    if library_path.exists():
        library = json.loads(library_path.read_text(encoding="utf-8"))
    else:
        library = {
            "version": 1,
            "name": "AICUT Built-in Asset Library",
            "description": "Reusable editing effects, overlays, masks, sounds, and generated fallback assets.",
            "components": [],
        }
    components = list(library.get("components", []))
    path_value = str(relative_path)
    for item in components:
        if item.get("id") == component_id:
            item["path"] = path_value
            break
    else:
        components.append({"id": component_id, "path": path_value})
    library["components"] = sorted(components, key=lambda item: str(item.get("id", "")))
    library_path.write_text(json.dumps(library, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def _template_transitions(scene_cuts: list[float], classified: list[dict[str, Any]] | None = None, tolerance: float = 0.2) -> list[dict[str, Any]]:
    classified = classified or []
    taxonomy_map = load_transition_library().get("transition_map", {})
    fallback = taxonomy_map.get("hard_cut", {"default_duration": 0.04})
    transitions = []
    for cut in scene_cuts:
        cut_time = round(float(cut), 2)
        candidates = [item for item in classified if abs(float(item.get("at", 0)) - cut_time) <= tolerance]
        match = min(candidates, key=lambda item: abs(float(item["at"]) - cut_time)) if candidates else None
        if match:
            taxonomy_entry = taxonomy_map.get(match.get("type"), fallback)
            transitions.append(
                {
                    "at": cut_time,
                    "type": match.get("type", "hard_cut"),
                    "confidence": match.get("confidence"),
                    "direction": match.get("direction"),
                    "duration": float(match.get("duration_estimate") or taxonomy_entry.get("default_duration", 0.04)),
                }
            )
        else:
            transitions.append({"at": cut_time, "type": "hard_cut", "duration": float(fallback.get("default_duration", 0.04))})
    return transitions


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
