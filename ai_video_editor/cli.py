from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .core import (
    VideoEditorError,
    create_opening_recipe_from_report,
    create_asset_manifest,
    inspect_motion_segment,
    inspect_reference_video,
    extract_template,
    learn_style,
    list_styles,
    load_dotenv,
    render_recipe_preview,
    render_ordered_assets,
    render_structured_template,
    render_template_with_assets,
    render_video,
)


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
    learn.add_argument("--ai", action="store_true", help="Use OpenAI to analyze sampled reference frames.")
    learn.add_argument(
        "--model",
        default=os.environ.get("AI_VIDEO_EDITOR_OPENAI_MODEL", "gpt-4.1"),
        help="OpenAI model to use when --ai is enabled.",
    )

    edit = subparsers.add_parser("edit", help="Edit a raw video using a saved style.")
    edit.add_argument("--style", required=True, help="Saved style name.")
    edit.add_argument("--input", required=True, type=Path, help="Raw source video path.")
    edit.add_argument("--output", required=True, type=Path, help="Output video path.")

    inspect = subparsers.add_parser("inspect", help="Use AI to inspect detailed effects in a reference video.")
    inspect.add_argument("--name", required=True, help="Report name.")
    inspect.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    inspect.add_argument(
        "--model",
        default=os.environ.get("AI_VIDEO_EDITOR_OPENAI_MODEL", "gpt-4.1"),
        help="OpenAI model to use.",
    )

    motion = subparsers.add_parser("motion-inspect", help="Use AI to inspect motion in a dense sampled time range.")
    motion.add_argument("--name", required=True, help="Report name.")
    motion.add_argument("--reference", required=True, type=Path, help="Reference video path.")
    motion.add_argument("--start", required=True, type=float, help="Start time in seconds.")
    motion.add_argument("--end", required=True, type=float, help="End time in seconds.")
    motion.add_argument("--step", default=0.2, type=float, help="Sampling step in seconds.")
    motion.add_argument(
        "--model",
        default=os.environ.get("AI_VIDEO_EDITOR_OPENAI_MODEL", "gpt-4.1"),
        help="OpenAI model to use.",
    )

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

    structured = subparsers.add_parser("render-structured-template", help="Render using template.json slots, text layers, and audio layers.")
    structured.add_argument("--template", required=True, type=Path, help="Structured template.json path.")
    structured.add_argument("--manifest", required=True, type=Path, help="Asset manifest JSON path.")
    structured.add_argument("--output", required=True, type=Path, help="Output MP4 path.")
    structured.add_argument("--no-template-audio", action="store_true", help="Do not use template audio layer.")
    structured.add_argument("--no-template-text", action="store_true", help="Do not render template text layers.")

    subparsers.add_parser("styles", help="List saved styles.")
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
                model=args.model,
            )
            print(json.dumps({"saved": profile.name, "profile": profile.__dict__}, default=lambda o: o.__dict__, indent=2, ensure_ascii=False))
            return 0

        if args.command == "edit":
            result = render_video(args.style, args.input, args.output)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "inspect":
            result = inspect_reference_video(args.name, args.reference, args.model)
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "motion-inspect":
            result = inspect_motion_segment(args.name, args.reference, args.start, args.end, args.step, args.model)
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
            )
            print(json.dumps(result, indent=2, ensure_ascii=False))
            return 0

        if args.command == "styles":
            print(json.dumps(list_styles(), indent=2, ensure_ascii=False))
            return 0
    except VideoEditorError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
