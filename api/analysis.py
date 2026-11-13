"""What the editor knows about each video a film uses: where people talk, and how the picture moves.

Speech comes from aicut-analyzer (Whisper on Apple silicon, words cached in ~/.cache/aicut/words), run in that
project's own environment so its heavy dependencies stay out of this one. The picture is read from the small
proxy when there is one: every half second a 32×18 grey thumbnail, how much it changed since the last one, and
how alike it is to the one two seconds before (a framing that does not change).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

ANALYZER = Path(os.environ.get("AICUT_ANALYZER", Path.home() / "projects" / "aicut-analyzer"))
STEP = 0.5          # seconds between picture samples
SAME_LAG = 4        # samples: "alike to two seconds before"
VERSION = 2

SPEECH_SCRIPT = r"""
import json, sys
from pathlib import Path
from aicut_analyzer.speech import CachedTranscriber, WhisperTranscriber
t = CachedTranscriber(WhisperTranscriber(language=sys.argv[2] or None), Path.home() / ".cache" / "aicut" / "words")
print(json.dumps([[w.text, w.start, w.end] for w in t.transcribe(Path(sys.argv[1]))], ensure_ascii=False))
"""


def words_of(media: Path, language: str = "zh") -> list[list]:
    """[[text, start, end], ...] in the file's own seconds."""
    out = subprocess.run(
        ["uv", "run", "--quiet", "--project", str(ANALYZER), "--extra", "speech", "python", "-c", SPEECH_SCRIPT,
         str(media), language],
        capture_output=True, text=True, check=True)
    return json.loads(out.stdout.strip().splitlines()[-1])


CJK = re.compile(r"[\u3400-\u9fff]")


def speech_spans(words: list[list], bridge: float = 0.5, lyrics: float = 6.0) -> list[list[float]]:
    """Where people talk. In a Chinese film, a long stretch without a single Chinese character is a song's
    lyrics (Whisper writes them out from the background music), not talk."""
    out: list[list] = []
    for text, a, b in sorted(words, key=lambda w: w[1]):
        if out and a - out[-1][1] <= bridge:
            out[-1][1] = max(out[-1][1], b)
            out[-1][2] += text
        else:
            out.append([a, b, text])
    return [[round(a, 2), round(b, 2)] for a, b, t in out if CJK.search(t) or b - a < lyrics]


def thumbnails(media: Path) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(media), "-an", "-vf",
         f"fps={1 / STEP},scale=32:18:flags=area,format=gray", "-f", "rawvideo", "-"],
        capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, 18 * 32).astype(np.float32)


def picture(media: Path) -> dict:
    a = thumbnails(media)
    if len(a) == 0:
        return {"motion": [], "same": []}
    motion = np.r_[0, np.abs(np.diff(a, axis=0)).mean(1)]
    z = a - a.mean(1, keepdims=True)
    z /= np.maximum(np.linalg.norm(z, axis=1, keepdims=True), 1e-3)
    same = np.zeros(len(a))
    same[SAME_LAG:] = (z[SAME_LAG:] * z[:-SAME_LAG]).sum(1)
    return {"motion": np.round(motion, 2).tolist(), "same": np.round(same, 3).tolist()}


def analyse(media: Path, proxy: Path | None, language: str = "zh") -> dict:
    words = words_of(media, language)
    return {"version": VERSION, "step": STEP, "words": words, "speech": speech_spans(words),
            **picture(proxy if proxy and proxy.is_file() else media)}


if __name__ == "__main__":       # python -m api.analysis <video> [proxy]
    print(json.dumps(analyse(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None))[:2000])
