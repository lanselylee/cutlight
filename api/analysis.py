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
VERSION = 3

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
        ["uv", "run", "--quiet", "--project", str(ANALYZER), "--extra", "speech", "--extra", "llm", "python", "-c", SPEECH_SCRIPT,
         str(media), language],
        capture_output=True, text=True, check=True, stdin=subprocess.DEVNULL)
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


LABELS = {
    "ride": "坐车/交通工具上", "walk": "赶路/行走", "scenery": "风景空镜", "explore": "探索冰洞冰缝等奇景",
    "talk": "对镜头讲话或讲解", "chat": "同伴闲聊/摆拍", "laugh": "搞笑/大笑", "fall": "摔倒/滑倒",
    "action": "攀爬/滑行等动作", "eat": "吃东西", "setup": "调试相机/准备", "other": "其他",
}

CONTENT_SCRIPT = r"""
import json, re, sys
from pathlib import Path
from aicut_analyzer.gemini import GeminiMedia
labels = json.loads(sys.argv[2])
prompt = (
    "这是一段旅行 vlog 的素材。把整段视频从头到尾切成连续的片段（每段 2 到 20 秒，不留空隙），"
    "给每段一个内容标签和精彩程度。标签只能从下面选：\n"
    + "\n".join(f"- {k}: {v}" for k, v in labels.items())
    + "\n精彩程度 1 到 5：5 = 一定要放进成片的高光，1 = 废片。"
    "时间写成「分:秒」格式的字符串，例如 1:44.5，不要写成秒数。note 用一句中文说明画面内容。"
)
schema = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
    "start": {"type": "STRING"}, "end": {"type": "STRING"}, "label": {"type": "STRING", "enum": list(labels)},
    "value": {"type": "INTEGER"}, "note": {"type": "STRING"}}, "required": ["start", "end", "label", "value"]}}
def sec(s):
    m = re.match(r"^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$", str(s))
    return int(m.group(1) or 0) * 60 + float(m.group(2)) if m else None
media = GeminiMedia(Path(sys.argv[1]), fps=1.0)
import time
for wait in (10, 20, 40, 60, 0):          # Gemini answers 503 when it is busy: try again a few times
    try:
        answer = media.cached("aicut-content", prompt, schema)
        break
    except RuntimeError:
        if not wait:
            raise
        time.sleep(wait)
out = []
for seg in json.loads(answer):
    a, b = sec(seg.get("start")), sec(seg.get("end"))
    if a is None or b is None or b <= a or seg.get("label") not in labels:
        continue
    out.append([round(a, 2), round(b, 2), seg["label"], int(seg.get("value", 3)), seg.get("note", "")])
print(json.dumps(out, ensure_ascii=False))
"""


def content_of(media: Path, env: dict | None = None) -> list[list]:
    """[[start, end, label, value 1-5, note], ...] from Gemini watching the video (cached by aicut-analyzer)."""
    out = subprocess.run(
        ["uv", "run", "--quiet", "--project", str(ANALYZER), "--extra", "speech", "--extra", "llm", "python", "-c", CONTENT_SCRIPT,
         str(media), json.dumps(LABELS, ensure_ascii=False)],
        capture_output=True, text=True, check=True, stdin=subprocess.DEVNULL, env={**os.environ, **(env or {})})
    return json.loads(out.stdout.strip().splitlines()[-1])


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


def analyse(media: Path, proxy: Path | None, language: str = "zh", env: dict | None = None) -> dict:
    small = proxy if proxy and proxy.is_file() else media
    words = words_of(media, language)
    try:
        content = content_of(small, env)
    except subprocess.CalledProcessError as e:  # no key, no network: the rest still helps
        content = []
        print("content labels failed:", (e.stderr or "")[-400:], file=sys.stderr)
    return {"version": VERSION, "step": STEP, "words": words, "speech": speech_spans(words), "content": content,
            **picture(small)}


if __name__ == "__main__":       # python -m api.analysis <video> [proxy]
    print(json.dumps(analyse(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None))[:2000])
