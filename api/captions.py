"""识别字幕: the vlogger's voice turned into subtitle lines, one small page per line, in a style from the 字幕样式 library.

    python3 -m api.captions <project> [--no-fix]        # recognise; prints the lines

Speech comes from aicut-analyzer (Whisper on Apple silicon, cached), on the cleaned voice stem when the editor made one
(`.film/aicut-audio/<name>.voice-*.flac`, same clock as the footage), else on the footage itself. Words are grouped into
short lines (portrait: at most 14 characters), and misheard words (brand names, places) are fixed by the analyzer's
Gemini corrector when GEMINI_API_KEY is set — a fix is only taken when it sounds like what was said. Lines keep the
footage's own seconds, so they stay right however the film is cut afterwards.

`.film/aicut-captions.json` keeps {src, lines: [{id, from, to, text}], style, size, y}. `write_pages` writes one page per
line under fx/cap/ (effects/subtitle.js); the editor then lays them on the film itself (placing each line on the main
clips that play that stretch), so nothing in film.html is overwritten behind the person's back.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
EFFECTS = REPO / "effects"
STORE = ".film/aicut-captions.json"
STYLES_FILE = EFFECTS / "subtitle-styles.json"

RECOG_SCRIPT = r"""
import hashlib, json, os, re, sys
from pathlib import Path
from aicut_analyzer.speech import CachedTranscriber, Line, Word, WhisperTranscriber, is_filler, join_words
cache = Path.home() / ".cache" / "aicut" / "words"
MAX = int(sys.argv[2])
words = CachedTranscriber(WhisperTranscriber(language="zh"), cache).transcribe(Path(sys.argv[1]))
words = [w for w in words if not is_filler(w)]

# Whisper splits Latin words into pieces ("Z" "immer" "man", "12" "50"): glue a piece onto the one before when it
# carries on a word (lower case after a letter, a digit after a digit) and follows with no pause
ascii_ = re.compile(r"^[A-Za-z0-9.'%$-]+$")
glued = []
for w in words:
    p = glued[-1] if glued else None
    if p and ascii_.match(p.text) and ascii_.match(w.text) and w.start - p.end < 0.12 and (
            w.text[0].islower() or (p.text[-1].isdigit() and w.text[0].isdigit())):
        glued[-1] = Word(p.text + w.text, p.start, w.end, min(p.prob, w.prob))
    else:
        glued.append(w)
words = glued

# chunks: a pause, a sentence end or a comma always breaks
END = re.compile(r"[。！？!?…，、；：,;:]$")
chunks, cur = [], []
for w in words:
    if cur and (w.start - cur[-1].end > 0.45 or END.search(cur[-1].text)):
        chunks.append(cur); cur = []
    cur.append(w)
if cur:
    chunks.append(cur)
bare = lambda t: re.sub(r"[\s。！？!?…，、；：,;:]", "", t)
text_of = lambda ws: join_words([x.text for x in ws])

# long chunks: ask Gemini where the natural breaks are (not one character changed), else the longest pauses
long_ = [i for i, c in enumerate(chunks) if len(bare(text_of(c))) > MAX]
cuts = {}
if long_ and os.environ.get("GEMINI_API_KEY") and sys.argv[3] == "1":
    ask = [bare(text_of(chunks[i])) for i in long_]
    key = hashlib.sha1(("seg2|%d|" % MAX + "\n".join(ask)).encode()).hexdigest()[:16]
    cf = cache / f"seg-{key}.json"
    try:
        if cf.exists():
            got = json.loads(cf.read_text())
        else:
            from google import genai
            prompt = (f"下面每行是一段中文口播的语音识别文字（没有标点）。请把每行切成若干条字幕短句：每条不超过{MAX}个字，"
                      "在自然的语气停顿或词语边界处切开，绝不能把一个词切成两半（如“蟑螂”“戒指”“梵克雅宝”）。"
                      "不改、不加、不删任何字。只返回 JSON：数组的数组，第 i 项是第 i 行切好的短句列表。\n\n"
                      + "\n".join(f"{k}: {t}" for k, t in enumerate(ask)))
            client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
            got = None
            for model in ("gemini-flash-latest", "gemini-flash-lite-latest"):
                try:
                    out = client.models.generate_content(model=model, contents=prompt).text
                    m = re.search(r"\[.*\]", out, re.S)
                    got = json.loads(m.group(0)); break
                except Exception:
                    continue
            if got is not None:
                cf.write_text(json.dumps(got, ensure_ascii=False))
        for k, i in enumerate(long_):
            parts = got[k] if got and k < len(got) else None
            if parts and "".join(bare(p) for p in parts) == ask[k]:
                cuts[i] = [len(bare(p)) for p in parts]
    except Exception:
        pass

def split_by_pause(ws):
    out, cur = [], []
    for w in ws:
        cur.append(w)
        if len(bare(text_of(cur))) > MAX:
            # break at the longest pause among the places that leave the first part at least ~60% full (later wins a tie)
            ok = [j for j in range(1, len(cur)) if len(bare(text_of(cur[:j]))) >= MAX * 0.6] or [len(cur) - 1]
            best = max(ok, key=lambda j: (round(cur[j].start - cur[j - 1].end, 2), j))
            out.append(cur[:best]); cur = cur[best:]
    if cur:
        out.append(cur)
    return out

def split_at(ws, sizes):
    # character counts → word boundaries (a break inside a word moves to its end)
    out, cur, count, k = [], [], 0, 0
    for w in ws:
        cur.append(w); count += len(bare(w.text))
        if k < len(sizes) - 1 and count >= sizes[k]:
            out.append(cur); cur = []; count -= sizes[k]; k += 1
    if cur:
        out.append(cur)
    return out

lines = []
for i, c in enumerate(chunks):
    pieces = split_at(c, cuts[i]) if i in cuts else (split_by_pause(c) if i in long_ else [c])
    pieces = [q for p in pieces for q in (split_by_pause(p) if len(bare(text_of(p))) > MAX + 3 else [p])]
    lines += [Line(tuple(p)) for p in pieces if p]

fixed = []
if sys.argv[3] == "1" and os.environ.get("GEMINI_API_KEY"):
    try:
        from aicut_analyzer.correct import CachedCorrector, GeminiCorrector, apply_fixes
        fx = CachedCorrector(GeminiCorrector(), cache).fixes([l.text for l in lines])
        lines, done = apply_fixes(lines, fx)
        fixed = [[f.wrong, f.right] for f in done]
    except Exception as e:
        fixed = [["!", str(e)[:200]]]
print(json.dumps({"lines": [[l.text, l.start, l.end] for l in lines], "fixed": fixed, "segmented": len(cuts), "long": len(long_)},
                 ensure_ascii=False))
"""

EDGE_PUNCT = re.compile(r"^[，。、；：！？,.;:!?…\s]+|[，。、；：,.;:…\s]+$")


def styles() -> list[dict]:
    return json.loads(STYLES_FILE.read_text(encoding="utf-8"))


def load(project: Path) -> dict:
    f = project / STORE
    if f.is_file():
        return json.loads(f.read_text(encoding="utf-8"))
    return {"src": None, "lines": [], "style": "plain", "size": 54, "y": 0.87}


def save(project: Path, d: dict) -> dict:
    (project / STORE).write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    return d


def voice_of(project: Path, src: str) -> Path:
    """The cleaned voice stem for this footage when the editor made one, else the footage."""
    stem = Path(src).name.rsplit(".", 1)[0]
    stems = sorted((project / ".film" / "aicut-audio").glob(f"{stem}.voice-*.flac")) if (project / ".film" / "aicut-audio").is_dir() else []
    return stems[-1] if stems else project / src


def footage_of(project: Path) -> str:
    """The footage the main clips play (the source with the most video clips in film.html)."""
    from api import film as F
    f = F.parse((project / "film.html").read_text(encoding="utf-8"))
    count: dict[str, int] = {}
    for s in f.sections:
        for c in s.clips:
            if c.tag == "video":
                count[c.src] = count.get(c.src, 0) + 1
    if not count:
        raise ValueError("film.html 里没有视频")
    return max(count, key=count.get)


def recognize(project: Path, fix: bool = True, env: dict | None = None, max_chars: int = 14) -> dict:
    import os
    from api.analysis import ANALYZER
    src = footage_of(project)
    media = voice_of(project, src)
    out = subprocess.run(
        ["uv", "run", "--quiet", "--project", str(ANALYZER), "--extra", "speech", "--extra", "llm", "python", "-c", RECOG_SCRIPT,
         str(media), str(max_chars), "1" if fix else "0"],
        capture_output=True, text=True, check=True, stdin=subprocess.DEVNULL, env={**os.environ, **(env or {})})
    res = json.loads(out.stdout.strip().splitlines()[-1])
    old = load(project)
    swaps = old.get("replace", [])  # the person's own word list: [[heard, meant], ...], applied on every recognition
    lines = []
    for i, (text, a, b) in enumerate(res["lines"]):
        t = EDGE_PUNCT.sub("", text).replace("，", " ").replace("。", " ").strip()
        for wrong, right in swaps:
            t = t.replace(wrong, right)
        if t:
            lines.append({"id": f"c{i:03d}", "from": round(a, 3), "to": round(max(b, a + 0.5), 3), "text": t})
    for p, q in zip(lines, lines[1:]):  # never two at once: a line ends where the next begins
        if p["to"] > q["from"]:
            p["to"] = max(p["from"] + 0.2, q["from"])
    d = {**old, "src": src, "heard_from": str(media.relative_to(project)), "lines": lines, "fixed": res["fixed"],
         "segmented": [res.get("segmented"), res.get("long")],
         "made": time.time()}
    return save(project, d)


PAGE = """<!doctype html>
<html><head><meta charset="utf-8">
<style>
@font-face {{ font-family: "{font}"; src: url("../../../_aicut/fonts/{font}.ttf"); }}
html, body {{ margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }}
</style></head>
<body>
<script>window.SUB = {spec};</script>
<script src="../../../_aicut/subtitle.js"></script>
</body></html>
"""


def write_pages(project: Path, d: dict) -> list[dict]:
    """One page per line under fx/cap/<version>/ (a new folder each time, so the editor never shows a cached old look).
    Returns [{id, page, from, to, text}] with footage seconds; the editor places them."""
    from api.fx import install_lib
    install_lib(project)  # subtitle.js and the fonts
    style = next((s for s in styles() if s["key"] == d.get("style")), styles()[0])
    ver = f"v{int(time.time() * 1000) % 10**9}"
    folder = project / "fx" / "cap" / ver
    folder.mkdir(parents=True, exist_ok=True)
    out = []
    for ln in d["lines"]:
        dur = round(ln["to"] - ln["from"], 3)
        spec = {"dur": dur, "text": ln["text"], "style": style, "size": d.get("size", 54), "y": d.get("y", 0.8)}
        (folder / f"{ln['id']}.html").write_text(PAGE.format(font=style["font"], spec=json.dumps(spec, ensure_ascii=False)), encoding="utf-8")
        out.append({**ln, "page": f"fx/cap/{ver}/{ln['id']}.html"})
    # keep the last few versions (an undo in the editor may still point at one); older ones go
    olds = sorted((p for p in (project / "fx" / "cap").iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime)
    for p in olds[:-6]:
        for x in p.glob("*"):
            x.unlink()
        p.rmdir()
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("project", type=Path)
    ap.add_argument("--no-fix", action="store_true")
    a = ap.parse_args()
    from api.editor import secrets
    d = recognize(a.project.expanduser().resolve(), fix=not a.no_fix, env=secrets())
    print(json.dumps({"lines": len(d["lines"]), "fixed": d["fixed"], "segmented": d.get("segmented")}, ensure_ascii=False))
    for ln in d["lines"]:
        print(f"{ln['from']:7.2f}–{ln['to']:7.2f}  {ln['text']}")


if __name__ == "__main__":
    main()
