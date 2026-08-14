from __future__ import annotations

import base64
import json
import os
from pathlib import Path
from typing import Any

from ai_video_editor.core import VideoEditorError


STYLE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "category": {"type": "string"},
        "description": {"type": "string"},
        "opening": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "type": {"type": "string"},
                "text": {"type": "string"},
                "duration": {"type": "number"},
                "font_size": {"type": "integer"},
            },
            "required": ["type", "text", "duration", "font_size"],
        },
        "cutting": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "average_shot_duration": {"type": "number"},
                "beat_sync": {"type": "boolean"},
                "max_output_duration": {"type": "number"},
                "keep_first_scene": {"type": "boolean"},
            },
            "required": ["average_shot_duration", "beat_sync", "max_output_duration", "keep_first_scene"],
        },
        "transition": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "type": {"type": "string"},
                "duration": {"type": "number"},
            },
            "required": ["type", "duration"],
        },
        "color_filter": {"type": "string"},
        "output_aspect": {"type": "string", "enum": ["9:16", "16:9"]},
        "notes": {
            "type": "array",
            "items": {"type": "string"},
        },
    },
    "required": [
        "category",
        "description",
        "opening",
        "cutting",
        "transition",
        "color_filter",
        "output_aspect",
        "notes",
    ],
}


INSPECTION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "summary": {"type": "string"},
        "opening_effect": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "detected": {"type": "boolean"},
                "time_window": {"type": "string"},
                "description": {"type": "string"},
                "implementation_guess": {"type": "string"},
                "confidence": {"type": "number"},
            },
            "required": ["detected", "time_window", "description", "implementation_guess", "confidence"],
        },
        "text_and_image_materials": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "time_window": {"type": "string"},
                    "material_type": {"type": "string"},
                    "description": {"type": "string"},
                    "motion": {"type": "string"},
                    "implementation_guess": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["time_window", "material_type", "description", "motion", "implementation_guess", "confidence"],
            },
        },
        "transitions": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "time_window": {"type": "string"},
                    "transition_type": {"type": "string"},
                    "description": {"type": "string"},
                    "implementation_guess": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["time_window", "transition_type", "description", "implementation_guess", "confidence"],
            },
        },
        "style_rules": {
            "type": "array",
            "items": {"type": "string"},
        },
        "ffmpeg_or_editor_steps": {
            "type": "array",
            "items": {"type": "string"},
        },
        "limitations": {
            "type": "array",
            "items": {"type": "string"},
        },
    },
    "required": [
        "summary",
        "opening_effect",
        "text_and_image_materials",
        "transitions",
        "style_rules",
        "ffmpeg_or_editor_steps",
        "limitations",
    ],
}


MOTION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "summary": {"type": "string"},
        "time_range": {"type": "string"},
        "dominant_motion": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "motion_type": {"type": "string"},
                "direction": {"type": "string"},
                "speed_curve": {"type": "string"},
                "perspective_or_transform": {"type": "string"},
                "confidence": {"type": "number"},
            },
            "required": ["motion_type", "direction", "speed_curve", "perspective_or_transform", "confidence"],
        },
        "segments": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "time_window": {"type": "string"},
                    "visual_state": {"type": "string"},
                    "motion": {"type": "string"},
                    "overlays": {"type": "array", "items": {"type": "string"}},
                    "recreate_notes": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["time_window", "visual_state", "motion", "overlays", "recreate_notes", "confidence"],
            },
        },
        "recreate_parameters": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "canvas_aspect": {"type": "string"},
                "source_layer": {"type": "string"},
                "start_transform": {"type": "string"},
                "end_transform": {"type": "string"},
                "recommended_duration": {"type": "number"},
                "easing": {"type": "string"},
                "overlay_layers": {"type": "array", "items": {"type": "string"}},
            },
            "required": [
                "canvas_aspect",
                "source_layer",
                "start_transform",
                "end_transform",
                "recommended_duration",
                "easing",
                "overlay_layers",
            ],
        },
        "implementation_plan": {"type": "array", "items": {"type": "string"}},
        "limitations": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "summary",
        "time_range",
        "dominant_motion",
        "segments",
        "recreate_parameters",
        "implementation_plan",
        "limitations",
    ],
}


def transition_schema(taxonomy_ids: list[str]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "transitions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "at": {"type": "number"},
                        "type": {"type": "string", "enum": taxonomy_ids},
                        "confidence": {"type": "number"},
                        "direction": {"type": "string"},
                        "duration_estimate": {"type": "number"},
                    },
                    "required": ["at", "type", "confidence", "direction", "duration_estimate"],
                },
            }
        },
        "required": ["transitions"],
    }


def analyze_style_with_openai(
    *,
    name: str,
    category: str,
    opening_text: str,
    max_output_duration: float,
    metadata: dict[str, Any],
    scene_cuts: list[float],
    shot_durations: list[float],
    frame_paths: list[Path],
    model: str,
) -> dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise VideoEditorError("OPENAI_API_KEY is missing. Put it in .env or export it before running --ai.")

    try:
        from openai import OpenAI, OpenAIError, RateLimitError
    except ImportError as exc:
        raise VideoEditorError("OpenAI SDK is not installed. Install with: python3 -m pip install openai") from exc

    client = OpenAI(api_key=api_key)
    content: list[dict[str, Any]] = [
        {
            "type": "input_text",
            "text": _prompt(name, category, opening_text, max_output_duration, metadata, scene_cuts, shot_durations),
        }
    ]
    for frame_path in frame_paths:
        content.append(
            {
                "type": "input_image",
                "image_url": _image_data_url(frame_path),
                "detail": "low",
            }
        )

    try:
        response = client.responses.create(
            model=model,
            input=[
                {
                    "role": "user",
                    "content": content,
                }
            ],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "video_style_profile",
                    "schema": STYLE_SCHEMA,
                    "strict": True,
                }
            },
        )
    except RateLimitError as exc:
        if "insufficient_quota" in str(exc):
            raise VideoEditorError(
                "OpenAI rejected the request because this API account has no available quota. "
                "Check billing/credits on platform.openai.com, or run without --ai for local-only learning."
            ) from exc
        raise VideoEditorError(f"OpenAI rate limit error: {exc}") from exc
    except OpenAIError as exc:
        raise VideoEditorError(f"OpenAI API error: {exc}") from exc
    try:
        return json.loads(response.output_text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"OpenAI returned invalid JSON: {response.output_text}") from exc


def inspect_video_with_openai(
    *,
    metadata: dict[str, Any],
    scene_cuts: list[float],
    frame_paths: list[Path],
    frame_timestamps: list[float],
    model: str,
) -> dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise VideoEditorError("OPENAI_API_KEY is missing. Put it in .env or export it before running inspect.")

    try:
        from openai import OpenAI, OpenAIError, RateLimitError
    except ImportError as exc:
        raise VideoEditorError("OpenAI SDK is not installed. Install with: python3 -m pip install openai") from exc

    client = OpenAI(api_key=api_key)
    content: list[dict[str, Any]] = [
        {
            "type": "input_text",
            "text": _inspection_prompt(metadata, scene_cuts, frame_timestamps),
        }
    ]
    for frame_path in frame_paths:
        content.append(
            {
                "type": "input_image",
                "image_url": _image_data_url(frame_path),
                "detail": "low",
            }
        )

    try:
        response = client.responses.create(
            model=model,
            input=[
                {
                    "role": "user",
                    "content": content,
                }
            ],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "video_effect_inspection",
                    "schema": INSPECTION_SCHEMA,
                    "strict": True,
                }
            },
        )
    except RateLimitError as exc:
        if "insufficient_quota" in str(exc):
            raise VideoEditorError(
                "OpenAI rejected the request because this API account has no available quota. "
                "Check billing/credits on platform.openai.com."
            ) from exc
        raise VideoEditorError(f"OpenAI rate limit error: {exc}") from exc
    except OpenAIError as exc:
        raise VideoEditorError(f"OpenAI API error: {exc}") from exc

    try:
        return json.loads(response.output_text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"OpenAI returned invalid JSON: {response.output_text}") from exc


def inspect_motion_with_openai(
    *,
    metadata: dict[str, Any],
    frame_paths: list[Path],
    frame_timestamps: list[float],
    start_time: float,
    end_time: float,
    model: str,
) -> dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise VideoEditorError("OPENAI_API_KEY is missing. Put it in .env or export it before running motion-inspect.")

    try:
        from openai import OpenAI, OpenAIError, RateLimitError
    except ImportError as exc:
        raise VideoEditorError("OpenAI SDK is not installed. Install with: python3 -m pip install openai") from exc

    client = OpenAI(api_key=api_key)
    content: list[dict[str, Any]] = [
        {
            "type": "input_text",
            "text": _motion_prompt(metadata, frame_timestamps, start_time, end_time),
        }
    ]
    for frame_path in frame_paths:
        content.append(
            {
                "type": "input_image",
                "image_url": _image_data_url(frame_path),
                "detail": "low",
            }
        )

    try:
        response = client.responses.create(
            model=model,
            input=[
                {
                    "role": "user",
                    "content": content,
                }
            ],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "video_motion_inspection",
                    "schema": MOTION_SCHEMA,
                    "strict": True,
                }
            },
        )
    except RateLimitError as exc:
        if "insufficient_quota" in str(exc):
            raise VideoEditorError(
                "OpenAI rejected the request because this API account has no available quota. "
                "Check billing/credits on platform.openai.com."
            ) from exc
        raise VideoEditorError(f"OpenAI rate limit error: {exc}") from exc
    except OpenAIError as exc:
        raise VideoEditorError(f"OpenAI API error: {exc}") from exc

    try:
        return json.loads(response.output_text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"OpenAI returned invalid JSON: {response.output_text}") from exc


def classify_transitions_with_openai(
    *,
    metadata: dict[str, Any],
    groups: list[dict[str, Any]],
    taxonomy: list[dict[str, Any]],
    model: str,
) -> dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise VideoEditorError("OPENAI_API_KEY is missing. Put it in .env or export it before classifying transitions.")

    try:
        from openai import OpenAI, OpenAIError, RateLimitError
    except ImportError as exc:
        raise VideoEditorError("OpenAI SDK is not installed. Install with: python3 -m pip install openai") from exc

    client = OpenAI(api_key=api_key)
    content: list[dict[str, Any]] = [{"type": "input_text", "text": _transition_prompt(metadata, groups, taxonomy)}]
    for group in groups:
        offsets = [round(t - group["at"], 2) for t in group["frame_timestamps"]]
        content.append({"type": "input_text", "text": f"Cut at {group['at']}s. Frames below at relative offsets {offsets}s:"})
        for frame_path in group["frame_paths"]:
            content.append({"type": "input_image", "image_url": _image_data_url(frame_path), "detail": "low"})

    try:
        response = client.responses.create(
            model=model,
            input=[{"role": "user", "content": content}],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "video_transition_classification",
                    "schema": transition_schema([item["id"] for item in taxonomy]),
                    "strict": True,
                }
            },
        )
    except RateLimitError as exc:
        if "insufficient_quota" in str(exc):
            raise VideoEditorError(
                "OpenAI rejected the request because this API account has no available quota. "
                "Check billing/credits on platform.openai.com."
            ) from exc
        raise VideoEditorError(f"OpenAI rate limit error: {exc}") from exc
    except OpenAIError as exc:
        raise VideoEditorError(f"OpenAI API error: {exc}") from exc

    try:
        return json.loads(response.output_text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"OpenAI returned invalid JSON: {response.output_text}") from exc


def _transition_prompt(metadata: dict[str, Any], groups: list[dict[str, Any]], taxonomy: list[dict[str, Any]]) -> str:
    taxonomy_lines = "\n".join(f"- {item['id']}: {item['detect_hint']}" for item in taxonomy)
    return f"""
You are a video editing analyst classifying the exact transition effect used at each cut point
in a reference short-form video, so it can be reproduced automatically.

For each cut listed below, you are given a short burst of frames sampled right before and after
the cut (chronological order, offsets in seconds relative to the cut time). Decide which single
transition type from this fixed list best matches what you see:

{taxonomy_lines}

If frames just change instantly with no blending, wipe, slide, or blur artifact visible, classify
it as hard_cut — that is the common/default case. Only choose a fancier type when you can actually
see its signature (e.g. a moving edge for a wipe, both frames blended for a dissolve).

Return exactly one classification per cut, in the same order as the cuts are given, with the same
"at" timestamp you were given for that cut. "direction" should describe any directional quality in
a few words (e.g. "left to right", "center outward", "none"). "duration_estimate" is your best guess
of the transition's visible duration in seconds (use something small like 0.04 for hard_cut).

Video metadata:
{json.dumps(metadata, ensure_ascii=False, indent=2)}

Number of cuts to classify: {len(groups)}
Cut timestamps in seconds: {json.dumps([g['at'] for g in groups], ensure_ascii=False)}
""".strip()


def _prompt(
    name: str,
    category: str,
    opening_text: str,
    max_output_duration: float,
    metadata: dict[str, Any],
    scene_cuts: list[float],
    shot_durations: list[float],
) -> str:
    return f"""
You are the style-analysis agent for a personal AI video editor.

Analyze the reference video's visual style from its sampled frames and metadata.
Return a reusable editing style profile, not a caption of the frames.

Rules:
- Keep values practical for FFmpeg automation.
- Use the requested opening text unless the frames strongly imply another fixed opener.
- The current renderer supports these FFmpeg-friendly color filters:
  - eq=contrast=1.04:saturation=1.08:brightness=0.02
  - eq=contrast=1.08:saturation=0.92:brightness=-0.01
  - eq=contrast=1.12:saturation=1.15:brightness=0.01
- Choose one of those filters only.
- output_aspect must be 9:16 for vertical content or 16:9 for horizontal content.
- average_shot_duration should be between 0.7 and 4.0 seconds.
- transition.type should be one of: fade, cut, zoom, motion_blur.

Requested style name: {name}
Requested category hint: {category}
Requested default opening text: {opening_text}
Requested max output duration: {max_output_duration}

Video metadata:
{json.dumps(metadata, ensure_ascii=False, indent=2)}

Detected scene cuts in seconds:
{json.dumps(scene_cuts[:80], ensure_ascii=False)}

Estimated shot durations:
{json.dumps([round(x, 2) for x in shot_durations[:80]], ensure_ascii=False)}
""".strip()


def _inspection_prompt(metadata: dict[str, Any], scene_cuts: list[float], frame_timestamps: list[float]) -> str:
    return f"""
You are a senior short-form video editor and motion-graphics analyst.

The images are sampled frames from one reference video. They are provided in chronological order.
Their timestamps in seconds are:
{json.dumps(frame_timestamps, ensure_ascii=False)}

Your job is to inspect whether the reference video contains:
1. an opening sliding video effect,
2. text or image/sticker/material overlays and how they appear,
3. transitions between clips or visual states.

Be specific but honest. If sampled frames are not enough to confirm motion, say so in limitations
and describe what is inferred from adjacent frames.

Use time windows when possible. Explain how we could recreate the effect in our app using FFmpeg,
CSS/Canvas, or a future timeline renderer.

Video metadata:
{json.dumps(metadata, ensure_ascii=False, indent=2)}

Detected scene cuts in seconds:
{json.dumps(scene_cuts[:120], ensure_ascii=False)}
""".strip()


def _motion_prompt(
    metadata: dict[str, Any],
    frame_timestamps: list[float],
    start_time: float,
    end_time: float,
) -> str:
    return f"""
You are a senior motion-graphics analyst for short-form video editing.

The images are dense sampled frames from a single time range in one reference video.
They are provided in chronological order.

Time range: {start_time}s to {end_time}s.
Frame timestamps in seconds:
{json.dumps(frame_timestamps, ensure_ascii=False)}

Focus on motion, not general style. Analyze:
- whether this is a swipe, scroll, slide, zoom, 3D/perspective move, camera move, or hard cut,
- direction and approximate speed curve,
- what layers are moving versus static,
- text/image/UI overlay layers,
- practical parameters we can use to recreate the effect in a timeline renderer.

Be honest about uncertainty. If you infer motion from frame-to-frame changes, say so.
Avoid saying exact pixel values unless visually obvious; use practical transform descriptions.

Video metadata:
{json.dumps(metadata, ensure_ascii=False, indent=2)}
""".strip()


def _image_data_url(path: Path) -> str:
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/jpeg;base64,{data}"
