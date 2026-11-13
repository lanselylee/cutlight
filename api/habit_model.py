"""Learn where this user cuts, from their own rounds of edits.

A round is two versions of a film: what the user opened and what they saved. Every half second of a video on the
main track of the first is labelled cut (gone from the second, or sped up 2× or more) or kept, and described by
what the editor knows there: speech, how the picture moves, how alike it is to two seconds before, Gemini's
content label and how good it thought it was, and where it sits in its clip. A logistic regression on those is
small enough to read: its weights say what this user tends to cut.

    python -m api.habit_model            # evaluate: train on all rounds but one, test on the one left out
"""
from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

try:
    from api import analysis
except ImportError:  # pragma: no cover
    import analysis  # type: ignore

PROJECTS_ROOT = Path.home() / "Movies" / "OpenFilm" / "Projects"
LABELS = list(analysis.LABELS)
NAMES = (["说话", "画面运动", "构图不变", "精彩程度", "片段内位置", "离片段边缘", "片段长度", "已加速"]
         + [f"内容:{analysis.LABELS[k]}" for k in LABELS] + ["前60秒同类内容"])
# On the glacier film's three rounds only these pointed the same way in every round (held-out AUC 0.54/0.57/0.64);
# speech, content and Gemini's rating flipped from round to round, and with them the model did worse than chance.
# The rest are still measured, to be tried again once more films have been cut in the editor.
WHY = {"片段内位置": "在片段靠后的部分", "离片段边缘": "离剪辑点远（片段中段）", "片段长度": "所在片段很长",
       "前60秒同类内容": "前一分钟已经有很多同类画面"}
USED = ["片段内位置", "离片段边缘", "片段长度", "前60秒同类内容"]
COLS = [NAMES.index(n) for n in USED]
REPEAT_WINDOW = 60.0

CLIP_RE = re.compile(r'<video\b[^>]*\bid="([^"]+)"[^>]*\bsrc="([^"#]+)#t=([\d.]+),([\d.]+)"[^>]*>')


@dataclass
class Clip:
    id: str
    src: str
    tin: float
    tout: float
    speed: float


def main_clips(html: str) -> list[Clip]:
    """Video clips of the track with the most of them, in order."""
    best: list[Clip] = []
    for sec in re.findall(r"<section\b[^>]*>(.*?)</section>", html, re.S):
        cl = []
        for m in CLIP_RE.finditer(sec):
            sp = re.search(r'\bspeed="([\d.]+)"', m.group(0))
            cl.append(Clip(m.group(1), m.group(2), float(m.group(3)), float(m.group(4)), float(sp.group(1)) if sp else 1.0))
        if len(cl) > len(best):
            best = cl
    return best


def features(f: dict, c: Clip, t: float) -> list[float]:
    step = f["step"]
    i = min(int(t / step), len(f["motion"]) - 1)
    speech = any(a - 0.2 <= t <= b + 0.2 for a, b in f["speech"])
    lab = next((s for s in f.get("content", []) if s[0] <= t < s[1]), None)
    one = [1.0 if lab and lab[2] == k else 0.0 for k in LABELS]
    length = c.tout - c.tin
    pos = (t - c.tin) / max(length, 1e-3)
    edge = min(t - c.tin, c.tout - t)
    return [float(speech), float(np.log1p(f["motion"][i])), float(f["same"][i]), (lab[3] if lab else 3) / 5,
            pos, min(edge, 10) / 10, float(np.log1p(length)), float(c.speed > 1.5)] + one


def film_samples(html: str, feats: dict[str, dict]):
    """(clip, source second, features) for every half second of the main track, in film order; the last feature
    is how much of the same content the film showed in the minute before (repetition)."""
    seen: list[tuple[float, str | None]] = []
    t_film = 0.0
    for c in main_clips(html):
        f = feats.get(c.src)
        if not f:
            continue
        for t in np.arange(c.tin, c.tout, f["step"]):
            lab = next((x[2] for x in f.get("content", []) if x[0] <= t < x[1]), None)
            same = sum(1 for ft, l in seen if l == lab and t_film - REPEAT_WINDOW <= ft < t_film) * f["step"]
            seen.append((t_film, lab))
            t_film += f["step"] / c.speed
            yield c, float(t), features(f, c, float(t)) + [min(same, REPEAT_WINDOW) / REPEAT_WINDOW]


def samples(before: str, after: str, feats: dict[str, dict]) -> tuple[np.ndarray, np.ndarray]:
    """Features and labels (1 = the user cut it) for every half second of the first version's main track."""
    present: dict[str, list[tuple[float, float, float]]] = {}
    for c in main_clips(after):
        present.setdefault(c.src, []).append((c.tin, c.tout, c.speed))
    X, y = [], []
    for c, t, x in film_samples(before, feats):
        now = [sp for a, b, sp in present.get(c.src, []) if a <= t < b]
        # cut: gone, or sped up 2× or more by the user (a stretch already fast and left fast was not their cut)
        cut = not now or (c.speed < 2 and min(now) >= 2)
        X.append(x)
        y.append(1.0 if cut else 0.0)
    return np.array(X), np.array(y)


def project_features(p: Path) -> dict[str, dict]:
    out = {}
    d = p / ".film" / "aicut-analysis"
    for f in d.glob("*.json") if d.is_dir() else []:
        data = json.loads(f.read_text(encoding="utf-8"))
        if data.get("version") == analysis.VERSION:
            out[f.stem.replace("__", "/")] = data
    return out


def rounds(p: Path) -> list[tuple[str, str, str]]:
    """(name, before, after) for a project: listed in .film/learn/rounds.json, then the editor's own saves."""
    out = []
    listed = p / ".film" / "learn" / "rounds.json"
    if listed.is_file():
        for r in json.loads(listed.read_text()):
            a, b = p / r["before"], p / r["after"]
            if a.is_file() and b.is_file():
                out.append((f"{p.name}:{r['name']}", a.read_text(encoding="utf-8"), b.read_text(encoding="utf-8")))
    hist = sorted((p / ".film" / "aicut-history").glob("*.html")) if (p / ".film" / "aicut-history").is_dir() else []
    versions = [h.read_text(encoding="utf-8") for h in hist] + ([(p / "film.html").read_text(encoding="utf-8")] if hist else [])
    for i in range(len(versions) - 1):
        out.append((f"{p.name}:save{i + 1}", versions[i], versions[i + 1]))
    return out


def all_rounds(root: Path = PROJECTS_ROOT) -> list[tuple[str, np.ndarray, np.ndarray]]:
    out = []
    for p in sorted(root.iterdir()) if root.is_dir() else []:
        if not (p / "film.html").is_file():
            continue
        feats = project_features(p)
        for name, a, b in rounds(p):
            X, y = samples(a, b, feats)
            if len(y) and 0 < y.sum() < len(y):
                out.append((name, X, y))
    return out


class Model:
    def __init__(self, l2: float = 1.0):
        self.l2 = l2

    def fit(self, X: np.ndarray, y: np.ndarray, steps: int = 3000, lr: float = 0.3) -> "Model":
        X = X[:, COLS]
        self.mu, self.sd = X.mean(0), X.std(0) + 1e-6
        Z = (X - self.mu) / self.sd
        w, b = np.zeros(Z.shape[1]), 0.0
        pos = y.mean()
        cw = np.where(y == 1, 0.5 / pos, 0.5 / (1 - pos))  # balance cut and kept seconds
        for _ in range(steps):
            p = 1 / (1 + np.exp(-(Z @ w + b)))
            g = (p - y) * cw
            w -= lr * (Z.T @ g / len(y) + self.l2 * w / len(y))
            b -= lr * g.mean()
        self.w, self.b = w, b
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        return 1 / (1 + np.exp(-(((X[:, COLS] - self.mu) / self.sd) @ self.w + self.b)))

    def reasons(self, x: np.ndarray, k: int = 3) -> list[str]:
        """The features pushing this sample most toward 'cut'."""
        contrib = ((x[COLS] - self.mu) / self.sd) * self.w
        return [WHY[USED[i]] for i in np.argsort(-contrib)[:k] if contrib[i] > 0.15]

    def to_json(self) -> dict:
        return {"names": NAMES, "w": self.w.tolist(), "b": self.b, "mu": self.mu.tolist(), "sd": self.sd.tolist()}


def auc(p: np.ndarray, y: np.ndarray) -> float:
    order = np.argsort(p)
    ranks = np.empty(len(p))
    ranks[order] = np.arange(1, len(p) + 1)
    n1 = y.sum()
    n0 = len(y) - n1
    return float((ranks[y == 1].sum() - n1 * (n1 + 1) / 2) / max(n1 * n0, 1))


def evaluate(rs: list[tuple[str, np.ndarray, np.ndarray]]) -> list[dict]:
    """Leave one round out. Precision/recall at 0.5, and AUC (0.5 = guessing)."""
    out = []
    for i, (name, X, y) in enumerate(rs):
        train = [r for j, r in enumerate(rs) if j != i]
        if not train:
            continue
        m = Model().fit(np.vstack([r[1] for r in train]), np.concatenate([r[2] for r in train]))
        p = m.predict(X)
        cut = p >= 0.5
        tp = float((cut & (y == 1)).sum())
        out.append({"round": name, "seconds": len(y) / 2, "user_cut_share": float(y.mean()),
                    "precision": tp / max(cut.sum(), 1), "recall": tp / max(y.sum(), 1), "auc": auc(p, y)})
    return out


if __name__ == "__main__":
    rs = all_rounds()
    print(f"{len(rs)} rounds:", ", ".join(f"{n} ({len(y) / 2:.0f} s, {y.mean():.0%} cut)" for n, _, y in rs))
    for r in evaluate(rs):
        print(f"  test {r['round']:<28} precision {r['precision']:.0%}  recall {r['recall']:.0%}  AUC {r['auc']:.2f}"
              f"  (user cut {r['user_cut_share']:.0%} of {r['seconds']:.0f} s)")
    if rs:
        m = Model().fit(np.vstack([r[1] for r in rs]), np.concatenate([r[2] for r in rs]))
        print("weights:", ", ".join(f"{USED[i]} {m.w[i]:+.2f}" for i in np.argsort(-m.w)))
    sys.exit(0)
