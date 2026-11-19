"""film.html (the OpenFilm format) on the Python side: read the clips, write sections back.

The editor front end (frontend/lib/film/model.ts) is the full editor model; this one is what the import, effects and
export tools need: every clip with where it sits and what it plays, and a way to replace whole sections.
"""
from __future__ import annotations

import html as htmllib
import json
import re
import subprocess
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

ATTR_RE = re.compile(r'([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+)))?')
CLIP_RE = re.compile(r"<(video|audio|iframe|img)\b([^>]*)>(?:\s*</\1>)?")
SECTION_RE = re.compile(r"<section\b([^>]*)>([\s\S]*?)</section>")


def parse_attrs(s: str) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for m in ATTR_RE.finditer(s):
        v = m.group(2) if m.group(2) is not None else m.group(3) if m.group(3) is not None else m.group(4)
        out[m.group(1)] = None if v is None else htmllib.unescape(v)
    return out


def attrs_text(attrs: dict[str, str | None]) -> str:
    out = []
    for k, v in attrs.items():
        if v is None:
            out.append(f" {k}")
        elif '"' not in v:
            out.append(f' {k}="{v.replace("&", "&amp;")}"')
        else:
            out.append(f" {k}='{v}'")
    return "".join(out)


@dataclass
class Clip:
    tag: str
    id: str
    src: str
    tin: float = 0.0
    tout: float | None = None
    at: float = 0.0
    speed: float = 1.0
    attrs: dict[str, str | None] = field(default_factory=dict)  # everything but id/src/at/speed

    @property
    def muted(self) -> bool:
        return "muted" in self.attrs or self.attrs.get("volume") == "0"

    @property
    def volume(self) -> float:
        return 0.0 if self.muted else float(self.attrs.get("volume") or 1)

    def fade(self) -> tuple[float, float]:
        try:
            for o in json.loads(self.attrs.get("overrides") or "[]"):
                if not o.get("at") and o.get("fade"):
                    return float(o["fade"][0]), float(o["fade"][1])
        except (ValueError, TypeError, KeyError, IndexError):
            pass
        return 0.0, 0.0

    def length(self, durations: dict[str, float] | None = None) -> float:
        end = self.tout if self.tout is not None else (durations or {}).get(self.src)
        return 0.0 if end is None else max(0.0, (end - self.tin) / (self.speed or 1))

    def text(self) -> str:
        frag = f"#t={num(self.tin)},{num(self.tout)}" if self.tout is not None else (f"#t={num(self.tin)}" if self.tin else "")
        a: dict[str, str | None] = {"id": self.id, "src": self.src + frag}
        if round(self.at, 3):
            a["at"] = num(self.at)
        if self.speed != 1:
            a["speed"] = num(self.speed)
        a.update(self.attrs)
        return f"<{self.tag}{attrs_text(a)}>" + ("" if self.tag == "img" else f"</{self.tag}>")


def num(x: float) -> str:
    return f"{round(x, 3):g}"


@dataclass
class Section:
    attrs: dict[str, str | None]
    clips: list[Clip]
    span: tuple[int, int]  # where it is in the file

    def text(self) -> str:
        body = "".join(f"\n  {c.text()}" for c in self.clips)
        return f"<section{attrs_text(self.attrs)}>{body}\n</section>"


def parse_clip(tag: str, attr_text: str) -> Clip | None:
    a = parse_attrs(attr_text)
    cid, src_full = a.pop("id", None), a.pop("src", None)
    if not src_full:
        return None
    src, _, frag = src_full.partition("#")
    tin, tout = 0.0, None
    m = re.match(r"^t=([\d.]*)(?:,([\d.]+))?$", frag)
    if m:
        tin = float(m.group(1) or 0)
        tout = float(m.group(2)) if m.group(2) else None
    at, speed = float(a.pop("at", None) or 0), float(a.pop("speed", None) or 1)
    return Clip(tag, cid or Path(src).name, src, tin, tout, at, speed, a)


@dataclass
class Film:
    html: str
    sections: list[Section]
    width: int
    height: int

    def clips(self):
        for i, s in enumerate(self.sections):
            for c in s.clips:
                yield i, c

    @property
    def main(self) -> int:
        """The picture track everything else is laid on: the one with the most video clips (as the editor)."""
        best, n = 0, -1
        for i, s in enumerate(self.sections):
            k = sum(c.tag == "video" for c in s.clips)
            if k > n:
                best, n = i, k
        return best

    def find(self, attr: str, value: str) -> int | None:
        for i, s in enumerate(self.sections):
            if s.attrs.get(attr) == value:
                return i
        return None


def parse(html: str) -> Film:
    vp = re.search(r'<meta name="viewport" content="width=(\d+), height=(\d+)"', html)
    sections = []
    for m in SECTION_RE.finditer(html):
        clips = [c for cm in CLIP_RE.finditer(m.group(2)) if (c := parse_clip(cm.group(1), cm.group(2)))]
        sections.append(Section(parse_attrs(m.group(1)), clips, m.span()))
    return Film(html, sections, int(vp.group(1)) if vp else 1920, int(vp.group(2)) if vp else 1080)


def with_sections(f: Film, replace: dict[int, Section | None], prepend: list[Section] = (), append: list[Section] = ()) -> str:
    """The film's html with sections replaced (None removes), new ones put first (on top) or last (underneath)."""
    body_open = f.html.index(">", f.html.index("<body")) + 1
    start = f.sections[0].span[0] if f.sections else body_open
    out = [f.html[:start]]
    if not f.sections:
        out.append("\n")
    out += [p.text() + "\n" for p in prepend]
    last = start
    for i, s in enumerate(f.sections):
        a, b = s.span
        out.append(f.html[last:a])
        if i not in replace:
            out.append(f.html[a:b])
        elif replace[i] is not None:
            out.append(replace[i].text())
        last = b
    tail = f.html[last:]
    if append:
        k = tail.rfind("</body>")
        tail = tail[:k].rstrip("\n") + "\n" + "".join(a.text() + "\n" for a in append) + tail[k:]
    out.append(tail)
    return re.sub(r"\n{3,}", "\n\n", "".join(out))


def new_film_html(width: int, height: int, sections: list[Section], title: str = "") -> str:
    body = "\n".join(s.text() for s in sections)
    return (f'<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n'
            f'<meta name="viewport" content="width={width}, height={height}">\n'
            f"<title>{htmllib.escape(title)}</title>\n</head>\n<body>\n{body}\n</body>\n</html>\n")


# ---------------------------------------------------------------- media facts

@lru_cache(maxsize=256)
def probe(path: str) -> dict:
    """Duration, display size (rotation applied) and whether there is sound."""
    r = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
                       capture_output=True, text=True, check=True)
    j = json.loads(r.stdout)
    v = next((s for s in j["streams"] if s["codec_type"] == "video"), None)
    out = {"duration": float(j["format"].get("duration", 0)), "audio": any(s["codec_type"] == "audio" for s in j["streams"])}
    if v:
        w, h = int(v["width"]), int(v["height"])
        rot = 0
        for sd in v.get("side_data_list", []):
            rot = int(sd.get("rotation", rot) or rot)
        rot = int(v.get("tags", {}).get("rotate", rot) or rot)
        if abs(rot) % 180 == 90:
            w, h = h, w
        num_, den = (v.get("r_frame_rate") or "30/1").split("/")
        out.update(width=w, height=h, fps=float(num_) / float(den or 1))
    return out


def durations(project: Path, f: Film) -> dict[str, float]:
    """Seconds of each file a clip plays without an end in its fragment (sounds, whole videos)."""
    out = {}
    for _, c in f.clips():
        if c.tout is None and c.src not in out and c.tag in ("video", "audio"):
            p = project / c.src
            if p.is_file():
                out[c.src] = probe(str(p))["duration"]
    return out
