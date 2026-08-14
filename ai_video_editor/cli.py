from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .beat_grid import detect_beat_grid
from .color_grade import apply_color_grade, learn_color_grade
from .core import (
    VideoEditorError,
    analyze_template_effects,
    classify_transitions,
    create_opening_recipe_from_report,
    create_asset_manifest,
    inspect_motion_segment,
    inspect_reference_video,
    inspect_text_layers,
    inspect_transition_points,
    inspect_template_assets,
    import_text_layers_to_template,
    extract_template,
    learn_style,
    learn_template_assets,
    list_asset_library_effects,
    list_styles,
    load_dotenv,
    match_template_library,
    normalize_template_effects,
    render_recipe_preview,
    render_ordered_assets,
    render_structured_template,
    render_template_with_assets,
    render_video,
    review_template_layers,
    set_template_layer_state,
    sync_template_audio_events,
    update_template_library,
)


def _default_model(provider: str) -> str:
    if provider == "gemini":
        return os.environ.get("AI_VIDEO_EDITOR_GEMINI_MODEL", "gemini-flash-latest")
    return os.environ.get("AI_VIDEO_EDITOR_OPENAI_MODEL", "gpt-4.1")


def build_parser() -> argparse.ArgumentParser:
    load_dotenv()
    parser = argparse.ArgumentParser(
        prog="ai-video-editor",
        description="Personal AI-style video editing MVP.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    learn = subparsers.add_parser("learn", help="Analyze a reference video and save a reusable style.")
    learn.add_argument("--name", required=True, help="Style name, e.g. my-vlog.")
    learn.add_argument("--reference", required=True, type=Path, help="Reference edited video path.")
    learn.add_argument("--category", default="vlog", help="Style category, e.g. vlog, cinematic, transition.")
    learn.add_argument("--opening-text", default="spend the day with me", help="Default opening text.")
    learn.add_argument("--max-output-duration", default=30.0, type=float, help="Target edited duration in seconds.")
    learn.add_argument("--ai", action="store_true", help="Use an AI provider to analyze sampled reference frames.")
    learn.add_argument(
        "--provider",
        choices=["openai", "gemini"],
        default=os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
        help="AI provider to use when --ai is enabled.",
    )
    learn.add_argument(
        "--model",
        default=None,
        help="Model to use when --ai is enabled. Defaults depend on --provider.",
    )

    edit = subparsers.add_parser("edit", help="Edit a raw video using a saved style.")
    edit.add_argument("--style", required=True, help="Saved style name.")
    edit.add_argument("--input", required=True, type=Path, help="Raw source video path.")
    edit.add_argument("--output", required=True, type=Path, help="Output video path.")

    inspect = subparsers.add_parser("inspect", help="Use AI to inspect detailed effects in a reference video.")
    inspect.add_argument("--name", required=True, help="Report name.")
    inspect.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    inspect.add_argument(
        "--provider",
        choices=["openai", "gemini"],
        default=os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
        help="AI provider to use.",
    )
    inspect.add_argument("--model", default=None, help="Model to use. Defaults depend on --provider.")

    motion = subparsers.add_parser("motion-inspect", help="Use AI to inspect motion in a dense sampled time range.")
    motion.add_argument("--name", required=True, help="Report name.")
    motion.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    motion.add_argument("--start", required=True, type=float, help="Start time in seconds.")
    motion.add_argument("--end", required=True, type=float, help="End time in seconds.")
    motion.add_argument("--step", default=0.2, type=float, help="Sampling step in seconds.")
    motion.add_argument(
        "--provider",
        choices=["openai", "gemini"],
        default=os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
        help="AI provider to use.",
    )
    motion.add_argument("--model", default=None, help="Model to use. Defaults depend on --provider.")

    text_layers = subparsers.add_parser("inspect-text-layers", help="Locally scan a reference video for visible text layers.")
    text_layers.add_argument("--name", required=True, help="Report name.")
    text_layers.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    text_layers.add_argument("--max-frames", default=16, type=int, help="Maximum sampled frames to scan.")
    text_layers.add_argument("--lang", default="eng+chi_sim", help="Tesseract OCR language list when available.")
    text_layers.add_argument("--min-confidence", default=45.0, type=float, help="Minimum OCR confidence for text detections.")

    transitions = subparsers.add_parser("inspect-transitions", help="Locally detect visual cuts with nearby audio evidence.")
    transitions.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    transitions.add_argument("--scene-threshold", default=0.18, type=float, help="Lower catches more visual cuts; higher is stricter.")
    transitions.add_argument("--frame-fps", default=6.0, type=float, help="Sampling fps for frame-difference transition detection.")

    recipe = subparsers.add_parser("recipe-from-report", help="Convert a motion inspection report into an effect recipe.")
    recipe.add_argument("--name", required=True, help="Recipe name.")
    recipe.add_argument("--report", required=True, type=Path, help="Motion inspection report JSON path.")

    preview = subparsers.add_parser("render-recipe-preview", help="Render a low-fidelity preview video from an effect recipe.")
    preview.add_argument("--recipe", required=True, type=Path, help="Recipe JSON path.")
    preview.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    preview.add_argument("--fps", default=24, type=int, help="Preview frames per second.")

    manifest = subparsers.add_parser("assets-manifest", help="Scan an ordered assets folder and save a manifest.")
    manifest.add_argument("--name", required=True, help="Manifest name.")
    manifest.add_argument("--assets-dir", required=True, type=Path, help="Directory containing ordered source videos.")

    ordered = subparsers.add_parser("render-ordered", help="Render source videos in manifest order.")
    ordered.add_argument("--manifest", required=True, type=Path, help="Asset manifest JSON path.")
    ordered.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    ordered.add_argument("--max-clip-duration", default=3.0, type=float, help="Maximum seconds to take from each source clip.")

    template = subparsers.add_parser("render-template", help="Render an effect recipe with ordered replacement assets.")
    template.add_argument("--recipe", required=True, type=Path, help="Recipe JSON path.")
    template.add_argument("--manifest", required=True, type=Path, help="Asset manifest JSON path.")
    template.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    template.add_argument("--max-clip-duration", default=3.0, type=float, help="Maximum seconds to take from non-opening clips.")
    template.add_argument("--no-template-audio", action="store_true", help="Do not use the reference template audio.")
    template.add_argument("--no-template-text", action="store_true", help="Do not render detected template text overlays.")

    extract = subparsers.add_parser("extract-template", help="Build a structured template directory from reports and recipes.")
    extract.add_argument("--name", required=True, help="Template name.")
    extract.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    extract.add_argument("--inspection-report", required=True, type=Path, help="General inspection JSON path.")
    extract.add_argument("--motion-report", required=True, type=Path, help="Motion inspection JSON path.")
    extract.add_argument("--recipe", required=True, type=Path, help="Opening effect recipe JSON path.")
    extract.add_argument("--transition-report", type=Path, help="Optional classify-transitions report JSON path.")
    extract.add_argument("--beat-report", type=Path, help="Optional detect-beat-grid report JSON path.")

    beat = subparsers.add_parser("detect-beat-grid", help="Detect BPM and beat timestamps from a video's audio track.")
    beat.add_argument("--name", required=True, help="Report name.")
    beat.add_argument("--reference", required=True, type=Path, help="Reference video (or audio) path.")

    classify = subparsers.add_parser("classify-transitions", help="Use AI to classify the transition type at each detected cut.")
    classify.add_argument("--name", required=True, help="Report name.")
    classify.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    classify.add_argument("--cuts", required=True, help="Comma-separated cut timestamps in seconds, e.g. 2.1,5.4,9.0.")
    classify.add_argument(
        "--provider",
        choices=["openai", "gemini"],
        default=os.environ.get("AI_VIDEO_EDITOR_PROVIDER", "openai"),
        help="AI provider to use.",
    )
    classify.add_argument("--model", default=None, help="Model to use. Defaults depend on --provider.")

    structured = subparsers.add_parser("render-structured-template", help="Render using template.json slots, text layers, and audio layers.")
    structured.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    structured.add_argument("--manifest", required=True, type=Path, help="Asset manifest JSON path.")
    structured.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    structured.add_argument("--no-template-audio", action="store_true", help="Do not use template audio layer.")
    structured.add_argument("--no-template-text", action="store_true", help="Do not render template text layers.")
    structured.add_argument("--lut", type=Path, help="Optional .cube 3D LUT to apply for color grading (see apply-color-grade).")

    assets = subparsers.add_parser("template-assets", help="Inspect required assets and built-in library components for a template.")
    assets.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    assets.add_argument("--manifest", type=Path, help="Optional replacement asset manifest JSON path.")

    effects = subparsers.add_parser("analyze-template-effects", help="Explain which built-in effects a structured template uses.")
    effects.add_argument("--template", required=True, type=Path, help="Structured template.json path.")

    match_library = subparsers.add_parser("match-template-library", help="Match a structured template against the reusable asset library.")
    match_library.add_argument("--template", required=True, type=Path, help="Structured template.json path.")

    subparsers.add_parser("effects-library", help="List built-in reusable effects and matching hints.")

    normalize = subparsers.add_parser("normalize-template-effects", help="Infer and write missing effect refs into a template.")
    normalize.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    normalize.add_argument("--output", type=Path, help="Optional output path. If omitted, overwrites the template.")
    normalize.add_argument("--add-transition-overlays", action="store_true", help="Add built-in flash overlays at hard-cut transition points.")
    normalize.add_argument(
        "--transition-overlay-min-strength",
        default=0.75,
        type=float,
        help="Only add transition overlays near audio peaks at or above this strength.",
    )

    import_text = subparsers.add_parser("import-text-layers", help="Import high-confidence OCR text layers into a structured template.")
    import_text.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    import_text.add_argument("--text-report", required=True, type=Path, help="Text inspection report JSON path.")
    import_text.add_argument("--output", type=Path, help="Optional output path. If omitted, overwrites the template.")
    import_text.add_argument("--min-confidence", default=80.0, type=float, help="Minimum OCR confidence to import a text layer.")
    import_text.add_argument("--include-watermarks", action="store_true", help="Also import watermark/account-like text.")
    import_text.add_argument("--enable-imported-layers", action="store_true", help="Render imported OCR layers immediately instead of keeping them as disabled drafts.")

    review_layers = subparsers.add_parser("review-template-layers", help="Review active and draft template layers with recommendations.")
    review_layers.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    review_layers.add_argument("--text-report", type=Path, help="Optional OCR text report for frame references.")

    set_layer = subparsers.add_parser("set-layer-state", help="Enable or disable one or more template layers.")
    set_layer.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    set_layer.add_argument("--layer-id", action="append", required=True, help="Layer id to update. Can be passed more than once.")
    state = set_layer.add_mutually_exclusive_group(required=True)
    state.add_argument("--enable", action="store_true", help="Enable the selected layer(s).")
    state.add_argument("--disable", action="store_true", help="Disable the selected layer(s).")
    set_layer.add_argument("--output", type=Path, help="Optional output path. If omitted, overwrites the template.")

    sync_audio = subparsers.add_parser("sync-template-audio", help="Refresh template audio peaks/onsets for more accurate cut snapping.")
    sync_audio.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    sync_audio.add_argument("--output", type=Path, help="Optional output path. If omitted, overwrites the template.")

    learn_assets = subparsers.add_parser("learn-template-assets", help="Add reusable sounds/effects from a structured template into the asset library.")
    learn_assets.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    learn_assets.add_argument("--sfx-window", default=0.44, type=float, help="Seconds to extract around each visual cut for transition sound effects.")

    update_library = subparsers.add_parser("update-template-library", help="Match a template, then learn only unmatched visual/sound assets.")
    update_library.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    update_library.add_argument("--sfx-window", default=0.44, type=float, help="Seconds to extract around unmatched visual cuts.")

    subparsers.add_parser("styles", help="List saved styles.")

    learn_color = subparsers.add_parser("learn-color-grade", help="Extract a reusable color grade profile from a reference video.")
    learn_color.add_argument("--name", required=True, help="Color profile name, e.g. white-lotus-resort.")
    learn_color.add_argument("--reference", required=True, type=Path, help="Reference video with the target look.")
    learn_color.add_argument("--samples", default=10, type=int, help="Number of sampled frames to analyze.")

    apply_color = subparsers.add_parser("apply-color-grade", help="Match a source video's colors to a saved color grade profile.")
    apply_color.add_argument("--profile", required=True, help="Saved color profile name or path to its JSON file.")
    apply_color.add_argument("--source", required=True, type=Path, help="Your own video to re-grade.")
    apply_color.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    apply_color.add_argument("--samples", default=10, type=int, help="Number of sampled frames to analyze from the source video.")
    apply_color.add_argument("--lut-size", default=33, type=int, help="3D LUT grid size (higher is smoother but slower to build).")
    apply_color.add_argument("--strength", default=1.0, type=float, help="0-1 blend between original color and the fully matched grade.")

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        if args.command == "learn":
            profile = learn_style(
                name=args.name,
                reference_video=args.reference,
                category=args.category,
                opening_text=args.opening_text,
                max_output_duration=args.max_output_duration,
                use_ai=args.ai,
                model=args.model or _default_model(args.provider),
                provider=args.provider,
            )
            print(json.dumps({"saved": profile.name, "profile": profile.__dict__}, default=lambda o: o.__dict__, indent=2, ensure_ascii=False))
            return 0

        if args.command == "edit":
            result = render_video(args.style, args.input, args.output)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "inspect":
            result = inspect_reference_video(
                args.name,
                args.reference,
                args.model or _default_model(args.provider),
                args.provider,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "motion-inspect":
            result = inspect_motion_segment(
                args.name,
                args.reference,
                args.start,
                args.end,
                args.step,
                args.model or _default_model(args.provider),
                args.provider,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "inspect-text-layers":
            result = inspect_text_layers(args.name, args.reference, args.max_frames, args.lang, args.min_confidence)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "inspect-transitions":
            result = inspect_transition_points(args.reference, args.scene_threshold, args.frame_fps)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "recipe-from-report":
            result = create_opening_recipe_from_report(args.name, args.report)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "render-recipe-preview":
            result = render_recipe_preview(args.recipe, args.output, args.fps)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "assets-manifest":
            result = create_asset_manifest(args.name, args.assets_dir)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "render-ordered":
            result = render_ordered_assets(args.manifest, args.output, args.max_clip_duration)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "render-template":
            result = render_template_with_assets(
                args.recipe,
                args.manifest,
                args.output,
                args.max_clip_duration,
                use_template_audio=not args.no_template_audio,
                use_template_text=not args.no_template_text,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "extract-template":
            result = extract_template(
                args.name,
                args.reference,
                args.inspection_report,
                args.motion_report,
                args.recipe,
                args.transition_report,
                args.beat_report,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "detect-beat-grid":
            result = detect_beat_grid(args.name, args.reference)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "classify-transitions":
            cuts = [float(value) for value in args.cuts.split(",") if value.strip()]
            result = classify_transitions(
                args.name,
                args.reference,
                cuts,
                model=args.model or _default_model(args.provider),
                provider=args.provider,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "render-structured-template":
            result = render_structured_template(
                args.template,
                args.manifest,
                args.output,
                use_template_audio=not args.no_template_audio,
                use_template_text=not args.no_template_text,
                lut_path=args.lut,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "template-assets":
            result = inspect_template_assets(args.template, args.manifest)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "analyze-template-effects":
            result = analyze_template_effects(args.template)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "match-template-library":
            result = match_template_library(args.template)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "effects-library":
            result = list_asset_library_effects()
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "normalize-template-effects":
            result = normalize_template_effects(
                args.template,
                args.output,
                args.add_transition_overlays,
                args.transition_overlay_min_strength,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "import-text-layers":
            result = import_text_layers_to_template(
                args.template,
                args.text_report,
                args.output,
                args.min_confidence,
                args.include_watermarks,
                args.enable_imported_layers,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "review-template-layers":
            result = review_template_layers(args.template, args.text_report)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "set-layer-state":
            result = set_template_layer_state(args.template, args.layer_id, args.enable, args.output)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "sync-template-audio":
            result = sync_template_audio_events(args.template, args.output)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "learn-template-assets":
            result = learn_template_assets(args.template, args.sfx_window)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "update-template-library":
            result = update_template_library(args.template, args.sfx_window)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "styles":
            print(json.dumps(list_styles(), indent=2, ensure_ascii=False))
            return 0

        if args.command == "learn-color-grade":
            result = learn_color_grade(args.name, args.reference, args.samples)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "apply-color-grade":
            result = apply_color_grade(
                args.profile,
                args.source,
                args.output,
                lut_size=args.lut_size,
                sample_count=args.samples,
                strength=args.strength,
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0
    except VideoEditorError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
