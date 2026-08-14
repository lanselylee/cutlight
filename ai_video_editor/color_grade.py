from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from ai_video_editor.core import (
    VideoEditorError,
    extract_frames_at_timestamps,
    probe_video,
    project_dir,
    run,
)

# Luminance-band centers (CIE L*, 0-100) used to model split-toning: most "graded" looks
# push shadows and highlights toward different tints rather than shifting color uniformly.
BAND_CENTERS = {"shadow": 16.5, "midtone": 50.0, "highlight": 83.5}
BAND_SIGMA = 25.0


def color_profiles_dir() -> Path:
    path = project_dir() / "color_profiles"
    path.mkdir(parents=True, exist_ok=True)
    return path


def color_profile_path(name: str) -> Path:
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    if not safe_name:
        raise VideoEditorError("Color profile name cannot be empty.")
    return color_profiles_dir() / f"{safe_name}.json"


def luts_dir() -> Path:
    path = project_dir() / "tmp" / "luts"
    path.mkdir(parents=True, exist_ok=True)
    return path


# ---------------------------------------------------------------------------
# sRGB <-> CIE L*a*b* (D65), vectorized over numpy arrays shaped (..., 3) in [0, 1].
# ---------------------------------------------------------------------------

_XYZ_MATRIX = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ]
)
_RGB_MATRIX = np.linalg.inv(_XYZ_MATRIX)
_WHITE = np.array([0.95047, 1.0, 1.08883])


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1 / 2.4)) - 0.055)


def _f(t: np.ndarray) -> np.ndarray:
    delta = 6 / 29
    return np.where(t > delta**3, np.cbrt(t), t / (3 * delta**2) + 4 / 29)


def _f_inv(t: np.ndarray) -> np.ndarray:
    delta = 6 / 29
    return np.where(t > delta, t**3, 3 * delta**2 * (t - 4 / 29))


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    linear = _srgb_to_linear(rgb)
    xyz = linear @ _XYZ_MATRIX.T
    fx, fy, fz = (_f(xyz[..., i] / _WHITE[i]) for i in range(3))
    L = 116 * fy - 16
    a = 500 * (fx - fy)
    b = 200 * (fy - fz)
    return np.stack([L, a, b], axis=-1)


def lab_to_rgb(lab: np.ndarray) -> np.ndarray:
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    fy = (L + 16) / 116
    fx = fy + a / 500
    fz = fy - b / 200
    xyz = np.stack([_f_inv(fx), _f_inv(fy), _f_inv(fz)], axis=-1) * _WHITE
    linear = xyz @ _RGB_MATRIX.T
    return _linear_to_srgb(linear)


def _band_weights(l_values: np.ndarray) -> dict[str, np.ndarray]:
    raw = {
        band: np.exp(-(((l_values - center) / BAND_SIGMA) ** 2))
        for band, center in BAND_CENTERS.items()
    }
    total = sum(raw.values()) + 1e-8
    return {band: weights / total for band, weights in raw.items()}


# ---------------------------------------------------------------------------
# Profile extraction
# ---------------------------------------------------------------------------


def _sample_pixels(video_path: Path, sample_count: int, max_side: int = 256) -> np.ndarray:
    video_path = video_path.expanduser().resolve()
    if not video_path.exists():
        raise VideoEditorError(f"Video does not exist: {video_path}")
    metadata = probe_video(video_path)
    duration = float(metadata["duration"])
    if duration <= 0:
        raise VideoEditorError(f"Video has no usable duration: {video_path}")

    margin = min(0.15, duration * 0.1)
    usable = max(duration - 2 * margin, 0.01)
    timestamps = [round(margin + usable * (i + 1) / (sample_count + 1), 2) for i in range(sample_count)]

    frame_paths = extract_frames_at_timestamps(video_path, timestamps, prefix=f"colorgrade-{video_path.stem}")
    try:
        pixels: list[np.ndarray] = []
        for frame_path in frame_paths:
            with Image.open(frame_path) as image:
                image = image.convert("RGB")
                width, height = image.size
                scale = max_side / max(width, height)
                if scale < 1.0:
                    image = image.resize((max(1, int(width * scale)), max(1, int(height * scale))))
                pixels.append(np.asarray(image, dtype=np.float64).reshape(-1, 3) / 255.0)
    finally:
        for frame_path in frame_paths:
            frame_path.unlink(missing_ok=True)

    return np.concatenate(pixels, axis=0)


def _profile_from_pixels(pixels_rgb: np.ndarray) -> dict[str, Any]:
    lab = rgb_to_lab(pixels_rgb)
    l_values, a_values, b_values = lab[..., 0], lab[..., 1], lab[..., 2]
    weights = _band_weights(l_values)

    bands = {}
    for band, w in weights.items():
        w_sum = float(w.sum())
        bands[band] = {
            "center_l": BAND_CENTERS[band],
            "mean_a": float((w * a_values).sum() / w_sum),
            "mean_b": float((w * b_values).sum() / w_sum),
        }

    return {
        "sample_pixel_count": int(pixels_rgb.shape[0]),
        "l_mean": float(l_values.mean()),
        "l_std": float(max(l_values.std(), 1e-3)),
        "a_mean": float(a_values.mean()),
        "a_std": float(max(a_values.std(), 1e-3)),
        "b_mean": float(b_values.mean()),
        "b_std": float(max(b_values.std(), 1e-3)),
        "bands": bands,
    }


def learn_color_grade(name: str, reference_video: Path, sample_count: int = 10) -> dict[str, Any]:
    reference_video = reference_video.expanduser().resolve()
    pixels = _sample_pixels(reference_video, sample_count)
    profile = _profile_from_pixels(pixels)
    profile["name"] = name
    profile["reference_video"] = str(reference_video)

    path = color_profile_path(name)
    path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"profile_path": str(path), "profile": profile}


def _load_profile(profile_name_or_path: str) -> dict[str, Any]:
    candidate = Path(profile_name_or_path).expanduser()
    path = candidate if candidate.exists() else color_profile_path(profile_name_or_path)
    if not path.exists():
        raise VideoEditorError(f"Color profile not found: {profile_name_or_path}")
    return json.loads(path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# LUT construction + rendering
# ---------------------------------------------------------------------------


def _identity_grid(size: int) -> np.ndarray:
    values = np.linspace(0.0, 1.0, size)
    r = values.reshape(1, 1, size)
    g = values.reshape(1, size, 1)
    b = values.reshape(size, 1, 1)
    grid = np.stack(np.broadcast_arrays(r, g, b), axis=-1)  # shape (size, size, size, 3), R fastest-varying
    return grid.reshape(-1, 3)


def build_match_lut(
    source_profile: dict[str, Any],
    target_profile: dict[str, Any],
    size: int = 33,
    strength: float = 1.0,
) -> np.ndarray:
    grid_rgb = _identity_grid(size)
    lab = rgb_to_lab(grid_rgb)
    l_values, a_values, b_values = lab[..., 0], lab[..., 1], lab[..., 2]

    l_new = (l_values - source_profile["l_mean"]) * (target_profile["l_std"] / source_profile["l_std"]) + target_profile["l_mean"]

    weights = _band_weights(l_values)
    src_shift_a = sum(weights[band] * source_profile["bands"][band]["mean_a"] for band in BAND_CENTERS)
    tgt_shift_a = sum(weights[band] * target_profile["bands"][band]["mean_a"] for band in BAND_CENTERS)
    src_shift_b = sum(weights[band] * source_profile["bands"][band]["mean_b"] for band in BAND_CENTERS)
    tgt_shift_b = sum(weights[band] * target_profile["bands"][band]["mean_b"] for band in BAND_CENTERS)

    a_new = a_values - src_shift_a + tgt_shift_a
    b_new = b_values - src_shift_b + tgt_shift_b

    l_out = np.clip(l_values + (l_new - l_values) * strength, 0.0, 100.0)
    a_out = np.clip(a_values + (a_new - a_values) * strength, -100.0, 100.0)
    b_out = np.clip(b_values + (b_new - b_values) * strength, -100.0, 100.0)

    rgb_out = np.clip(lab_to_rgb(np.stack([l_out, a_out, b_out], axis=-1)), 0.0, 1.0)
    return rgb_out.reshape(size, size, size, 3)


def write_cube_lut(lut: np.ndarray, output_path: Path, title: str = "aicut_color_match") -> Path:
    size = lut.shape[0]
    lines = [f'TITLE "{title}"', f"LUT_3D_SIZE {size}", "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"]
    flat = lut.reshape(-1, 3)
    lines.extend(f"{r:.6f} {g:.6f} {b:.6f}" for r, g, b in flat)
    output_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return output_path


def _describe_shift(a_diff: float, b_diff: float, threshold: float = 1.5) -> str | None:
    parts = []
    if abs(a_diff) >= threshold:
        parts.append("warmer/magenta" if a_diff > 0 else "cooler/green")
    if abs(b_diff) >= threshold:
        parts.append("warmer/yellow" if b_diff > 0 else "cooler/blue (teal)")
    return " + ".join(parts) if parts else None


def describe_profile_look(profile: dict[str, Any]) -> dict[str, Any]:
    """Absolute characterization of a single profile's look, no comparison video needed."""
    notes = []
    for band in BAND_CENTERS:
        mean_a = profile["bands"][band]["mean_a"]
        mean_b = profile["bands"][band]["mean_b"]
        shift = _describe_shift(mean_a, mean_b, threshold=4.0)
        if shift:
            notes.append(f"{band}: {shift}")

    saturation = float(np.hypot(profile["a_std"], profile["b_std"]))
    if saturation >= 20:
        notes.append("saturation: vivid")
    elif saturation <= 10:
        notes.append("saturation: muted/desaturated")

    if profile["l_std"] >= 32:
        notes.append("contrast: high")
    elif profile["l_std"] <= 18:
        notes.append("contrast: low/flat")

    if profile["l_mean"] >= 60:
        notes.append("exposure: bright/high-key")
    elif profile["l_mean"] <= 35:
        notes.append("exposure: dark/low-key")

    return {"notes": notes, "saturation": round(saturation, 2)}


def build_lut_for_assets(
    profile_name_or_path: str,
    asset_videos: list[Path],
    lut_size: int = 33,
    strength: float = 1.0,
    sample_count_per_asset: int = 4,
) -> dict[str, Any]:
    """Pool color samples across several asset videos (e.g. all footage a user
    uploaded to fill a template's slots) and build one LUT that matches all of
    them to a saved reference color profile."""
    target_profile = _load_profile(profile_name_or_path)
    if not asset_videos:
        raise VideoEditorError("No asset videos provided for color matching.")

    pooled_pixels = np.concatenate(
        [_sample_pixels(video, sample_count_per_asset) for video in asset_videos],
        axis=0,
    )
    source_profile = _profile_from_pixels(pooled_pixels)

    lut = build_match_lut(source_profile, target_profile, size=lut_size, strength=strength)
    return {
        "lut": lut,
        "source_profile": source_profile,
        "target_profile": target_profile,
        "shift": describe_grade_shift(source_profile, target_profile),
    }


def describe_grade_shift(source_profile: dict[str, Any], target_profile: dict[str, Any]) -> dict[str, Any]:
    notes = []
    for band in BAND_CENTERS:
        a_diff = target_profile["bands"][band]["mean_a"] - source_profile["bands"][band]["mean_a"]
        b_diff = target_profile["bands"][band]["mean_b"] - source_profile["bands"][band]["mean_b"]
        shift = _describe_shift(a_diff, b_diff)
        if shift:
            notes.append(f"{band}: push toward {shift}")

    contrast_ratio = target_profile["l_std"] / source_profile["l_std"]
    if contrast_ratio >= 1.12:
        notes.append("contrast: increased")
    elif contrast_ratio <= 0.88:
        notes.append("contrast: flattened")

    exposure_diff = target_profile["l_mean"] - source_profile["l_mean"]
    if abs(exposure_diff) >= 4:
        notes.append("exposure: brighter" if exposure_diff > 0 else "exposure: darker")

    return {"notes": notes, "contrast_ratio": round(contrast_ratio, 3), "exposure_diff": round(exposure_diff, 2)}


def apply_color_grade(
    profile_name_or_path: str,
    source_video: Path,
    output_video: Path,
    lut_size: int = 33,
    sample_count: int = 10,
    strength: float = 1.0,
) -> dict[str, Any]:
    source_video = source_video.expanduser().resolve()
    output_video = output_video.expanduser().resolve()
    if not source_video.exists():
        raise VideoEditorError(f"Source video does not exist: {source_video}")

    target_profile = _load_profile(profile_name_or_path)
    source_pixels = _sample_pixels(source_video, sample_count)
    source_profile = _profile_from_pixels(source_pixels)

    lut = build_match_lut(source_profile, target_profile, size=lut_size, strength=strength)
    lut_path = write_cube_lut(lut, luts_dir() / f"{output_video.stem}-{target_profile.get('name', 'grade')}.cube")

    output_video.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-y",
            "-i",
            str(source_video),
            "-vf",
            f"lut3d=file='{lut_path}'",
            "-c:a",
            "copy",
            str(output_video),
        ]
    )

    return {
        "output_video": str(output_video),
        "lut_path": str(lut_path),
        "source_profile": source_profile,
        "target_profile": target_profile,
        "shift": describe_grade_shift(source_profile, target_profile),
    }
