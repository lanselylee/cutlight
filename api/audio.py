"""Cleaner sound for a project's source files: denoised copies, and voice/music split apart.

Both make a processed copy of a WHOLE source file in .film/aicut-audio/ (cached by what made it); the editor then
mutes the clip and plays the copy in step with it (frontend/lib/film/audio.ts), so cuts never need reprocessing.

Denoise modes, strength 10–100:
  voice  RNNoise (ffmpeg arnndn, model asset_library/models/sh.rnnn) mixed in by strength, after a 70 Hz high-pass:
         keeps speech, takes out wind, air conditioning, crowd hum
  hiss   FFT denoise (afftdn) with noise tracking: steady hiss and hum, gentle on music
  wind   high-pass rising with strength (80–250 Hz) against wind rumble and plosives, then light FFT denoise
Voice/music: Demucs (htdemucs, two stems) run in aicut-analyzer's environment, which has torch.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MODEL = REPO / "asset_library" / "models" / "sh.rnnn"
ANALYZER = Path(os.environ.get("AICUT_ANALYZER", Path.home() / "projects" / "aicut-analyzer"))
OUT = ".film/aicut-audio"
MODES = ("voice", "hiss", "wind")


def stem(src: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]", "_", Path(src).stem)


def clean_filter(mode: str, strength: int) -> str:
    s = max(10, min(100, int(strength))) / 100
    if mode == "voice":
        return f"aresample=48000,highpass=f=70,arnndn=m={MODEL}:mix={s:.2f}"
    if mode == "hiss":
        return f"aresample=48000,afftdn=nr={6 + 24 * s:.1f}:nf=-50:tn=1"
    if mode == "wind":
        return f"aresample=48000,highpass=f={80 + 170 * s:.0f}:p=2,afftdn=nr={4 + 16 * s:.1f}:nf=-45:tn=1"
    raise ValueError(f"unknown mode {mode!r}")


def clean(project: Path, src: str, mode: str, strength: int) -> str:
    """Project path of the denoised copy of src (made now unless made before)."""
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    strength = max(10, min(100, int(round(strength / 10) * 10)))
    rel = f"{OUT}/{stem(src)}.{mode}-{strength}.flac"
    out = project / rel
    if out.is_file():
        return rel
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".part.flac")
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(project / src), "-vn", "-af", clean_filter(mode, strength),
                        "-ac", "2", "-c:a", "flac", str(tmp)], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[-600:])
    os.replace(tmp, out)
    return rel


def separated(project: Path, src: str) -> dict | None:
    v, m = f"{OUT}/{stem(src)}.voice.flac", f"{OUT}/{stem(src)}.music.flac"
    return {"voice": v, "music": m} if (project / v).is_file() and (project / m).is_file() else None


def demucs_ready() -> str | None:
    """None when Demucs can run, else what to do about it."""
    if not (ANALYZER / "pyproject.toml").is_file():
        return f"找不到 aicut-analyzer（{ANALYZER}）"
    r = subprocess.run(["uv", "run", "--project", str(ANALYZER), "python", "-c", "import demucs"], capture_output=True, text=True,
                       stdin=subprocess.DEVNULL)
    if r.returncode:
        return f"还没装 Demucs：在终端运行  cd {ANALYZER} && uv pip install demucs soundfile"
    return None


def separate(project: Path, src: str) -> dict:
    """Voice and music of src as two copies; returns their project paths."""
    done = separated(project, src)
    if done:
        return done
    work = project / OUT / f"sep-{stem(src)}"
    work.mkdir(parents=True, exist_ok=True)
    wav = work / "in.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(project / src), "-vn", "-ac", "2", "-ar", "44100", str(wav)], check=True)
    r = subprocess.run(["uv", "run", "--project", str(ANALYZER), "python", "-m", "demucs", "--two-stems=vocals", "-n", "htdemucs",
                        "-d", "mps", "-o", str(work), str(wav)], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise RuntimeError(r.stderr[-800:])
    res = work / "htdemucs" / "in"
    out = {}
    for kind, name in (("voice", "vocals.wav"), ("music", "no_vocals.wav")):
        rel = f"{OUT}/{stem(src)}.{kind}.flac"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(res / name), "-ar", "48000", "-c:a", "flac", str(project / rel)], check=True)
        out[kind] = rel
    shutil.rmtree(work, ignore_errors=True)
    return out
