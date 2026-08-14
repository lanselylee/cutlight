from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import numpy as np

from ai_video_editor.core import VideoEditorError, report_path, require_binary


def _decode_mono_audio(video_path: Path, sample_rate: int = 22050) -> np.ndarray:
    require_binary("ffmpeg")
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
        raise VideoEditorError(f"Could not decode audio from: {video_path}")
    return np.frombuffer(proc.stdout, dtype=np.float32)


def _interval_regularity(beat_times: np.ndarray) -> float:
    if len(beat_times) < 4:
        return 0.0
    intervals = np.diff(beat_times)
    mean_interval = float(intervals.mean())
    if mean_interval <= 0:
        return 0.0
    # Regular beats have low relative variance in their spacing; erratic/non-musical audio
    # (talking, ambient noise) makes librosa's tracker latch onto irregular intervals.
    relative_std = float(intervals.std()) / mean_interval
    return max(0.0, min(1.0, 1.0 - relative_std * 2.0))


def _onset_sharpness(onset_env: np.ndarray) -> float:
    if onset_env.size == 0:
        return 0.0
    mean = float(onset_env.mean())
    if mean <= 1e-6:
        return 0.0
    # Percussive/musical audio has sharp onset peaks well above its average level; talking or
    # ambient noise has a comparatively flat onset envelope even if librosa still finds "beats" in it.
    peak_ratio = float(onset_env.max()) / mean
    return max(0.0, min(1.0, (peak_ratio - 2.0) / 6.0))


def _beat_confidence(beat_times: np.ndarray, onset_env: np.ndarray) -> float:
    return round(0.5 * _interval_regularity(beat_times) + 0.5 * _onset_sharpness(onset_env), 3)


def detect_beat_grid(name: str, video_path: Path, sample_rate: int = 22050) -> dict[str, Any]:
    try:
        import librosa
    except ImportError as exc:
        raise VideoEditorError("librosa is not installed. Install with: python3 -m pip install librosa") from exc

    video_path = video_path.expanduser().resolve()
    if not video_path.exists():
        raise VideoEditorError(f"Video does not exist: {video_path}")

    samples = _decode_mono_audio(video_path, sample_rate)
    if samples.size < sample_rate:
        raise VideoEditorError(f"Audio track too short to analyze for beats: {video_path}")

    onset_env = librosa.onset.onset_strength(y=samples, sr=sample_rate)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sample_rate, units="frames")
    beat_times = librosa.frames_to_time(beat_frames, sr=sample_rate)
    bpm = float(np.asarray(tempo).reshape(-1)[0]) if np.asarray(tempo).size else 0.0
    confidence = _beat_confidence(beat_times, onset_env)

    result = {
        "name": name,
        "video": str(video_path),
        "bpm": round(bpm, 2),
        "beat_times": [round(float(t), 3) for t in beat_times],
        "confidence": confidence,
        "reliable": confidence >= 0.4 and bpm > 0,
    }
    path = report_path(f"{name}-beats")
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    result["report_path"] = str(path)
    return result


def snap_cuts_to_beats(cuts: list[float], beat_times: list[float], tolerance: float = 0.12) -> list[dict[str, Any]]:
    if not beat_times:
        return [{"at": round(float(cut), 2), "beat_synced": False, "original_at": round(float(cut), 2)} for cut in cuts]

    beats = sorted(beat_times)
    results = []
    for cut in cuts:
        cut = float(cut)
        nearest = min(beats, key=lambda beat: abs(beat - cut))
        if abs(nearest - cut) <= tolerance:
            results.append({"at": round(nearest, 2), "beat_synced": True, "original_at": round(cut, 2)})
        else:
            results.append({"at": round(cut, 2), "beat_synced": False, "original_at": round(cut, 2)})
    return results
