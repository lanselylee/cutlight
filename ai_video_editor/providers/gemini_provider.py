from __future__ import annotations

import json
import os
import random
import time
from pathlib import Path
from typing import Any

from ai_video_editor.core import VideoEditorError
from ai_video_editor.providers.openai_provider import (
    INSPECTION_SCHEMA,
    MOTION_SCHEMA,
    STYLE_SCHEMA,
    _inspection_prompt,
    _motion_prompt,
    _prompt,
    _transition_prompt,
    transition_schema,
)

_RETRYABLE_CODES = {503}
# Gemini's "high demand" 503s can come in sustained runs, not just brief blips —
# a single /api/analyze request chains 3 of these calls (inspect, motion, transitions),
# so each one needs enough retry budget on its own to not sink the whole request.
_MAX_RETRIES = 7
_RETRY_BASE_DELAY_SECONDS = 2.0
_RETRY_MAX_DELAY_SECONDS = 20.0


def _gemini_schema(schema: Any) -> Any:
    """Gemini's response_schema is an OpenAPI 3.0 subset: it rejects JSON Schema
    keywords like additionalProperties that our shared STYLE/INSPECTION/MOTION
    schemas use for OpenAI's strict mode."""
    if isinstance(schema, dict):
        return {
            key: _gemini_schema(value)
            for key, value in schema.items()
            if key not in {"additionalProperties"}
        }
    if isinstance(schema, list):
        return [_gemini_schema(item) for item in schema]
    return schema


def _client():
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise VideoEditorError("GEMINI_API_KEY is missing. Put it in .env or export it before using --provider gemini.")

    try:
        from google import genai
    except ImportError as exc:
        raise VideoEditorError("google-genai SDK is not installed. Install with: python3 -m pip install google-genai") from exc

    return genai.Client(api_key=api_key)


def _generate_content_with_retry(client, *, model: str, contents: list[Any], config: Any):
    """Calls generate_content, retrying with exponential backoff on 503 (model
    overloaded/high demand) — those are transient and usually succeed on retry.
    429 (quota/rate limit) is not retried since it won't resolve itself."""
    from google.genai.errors import APIError

    for attempt in range(_MAX_RETRIES + 1):
        try:
            return client.models.generate_content(model=model, contents=contents, config=config)
        except APIError as exc:
            code = getattr(exc, "code", None)
            if code == 429:
                raise VideoEditorError(
                    "Gemini rejected the request due to rate limiting/quota. "
                    "Check billing/quota on aistudio.google.com, or run without --ai."
                ) from exc
            if code in _RETRYABLE_CODES and attempt < _MAX_RETRIES:
                delay = min(_RETRY_BASE_DELAY_SECONDS * (2**attempt), _RETRY_MAX_DELAY_SECONDS)
                time.sleep(delay + random.uniform(0, delay * 0.25))
                continue
            raise VideoEditorError(f"Gemini API error: {exc}") from exc


def _generate_json(*, model: str, text_prompt: str, frame_paths: list[Path], schema: dict[str, Any]) -> dict[str, Any]:
    from google.genai import types

    client = _client()
    parts: list[Any] = [types.Part.from_text(text=text_prompt)]
    for frame_path in frame_paths:
        parts.append(types.Part.from_bytes(data=frame_path.read_bytes(), mime_type="image/jpeg"))

    response = _generate_content_with_retry(
        client,
        model=model,
        contents=parts,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_gemini_schema(schema),
        ),
    )

    if not response.text:
        raise VideoEditorError("Gemini returned an empty response.")
    try:
        return json.loads(response.text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"Gemini returned invalid JSON: {response.text}") from exc


def analyze_style_with_gemini(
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
    return _generate_json(
        model=model,
        text_prompt=_prompt(name, category, opening_text, max_output_duration, metadata, scene_cuts, shot_durations),
        frame_paths=frame_paths,
        schema=STYLE_SCHEMA,
    )


def inspect_video_with_gemini(
    *,
    metadata: dict[str, Any],
    scene_cuts: list[float],
    frame_paths: list[Path],
    frame_timestamps: list[float],
    model: str,
) -> dict[str, Any]:
    return _generate_json(
        model=model,
        text_prompt=_inspection_prompt(metadata, scene_cuts, frame_timestamps),
        frame_paths=frame_paths,
        schema=INSPECTION_SCHEMA,
    )


def inspect_motion_with_gemini(
    *,
    metadata: dict[str, Any],
    frame_paths: list[Path],
    frame_timestamps: list[float],
    start_time: float,
    end_time: float,
    model: str,
) -> dict[str, Any]:
    return _generate_json(
        model=model,
        text_prompt=_motion_prompt(metadata, frame_timestamps, start_time, end_time),
        frame_paths=frame_paths,
        schema=MOTION_SCHEMA,
    )


def classify_transitions_with_gemini(
    *,
    metadata: dict[str, Any],
    groups: list[dict[str, Any]],
    taxonomy: list[dict[str, Any]],
    model: str,
) -> dict[str, Any]:
    from google.genai import types

    client = _client()
    parts: list[Any] = [types.Part.from_text(text=_transition_prompt(metadata, groups, taxonomy))]
    for group in groups:
        offsets = [round(t - group["at"], 2) for t in group["frame_timestamps"]]
        parts.append(types.Part.from_text(text=f"Cut at {group['at']}s. Frames below at relative offsets {offsets}s:"))
        for frame_path in group["frame_paths"]:
            parts.append(types.Part.from_bytes(data=frame_path.read_bytes(), mime_type="image/jpeg"))

    response = _generate_content_with_retry(
        client,
        model=model,
        contents=parts,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_gemini_schema(transition_schema([item["id"] for item in taxonomy])),
        ),
    )

    if not response.text:
        raise VideoEditorError("Gemini returned an empty response.")
    try:
        return json.loads(response.text)
    except json.JSONDecodeError as exc:
        raise VideoEditorError(f"Gemini returned invalid JSON: {response.text}") from exc
