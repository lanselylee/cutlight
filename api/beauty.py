"""Beauty pass on the vlogger's face, set with sliders like a phone editor's: 瘦脸 slim, 大眼 eyes, 磨皮 smooth, 美白 white.

    python3 -m api.beauty <project> [--slim 25] [--eyes 20] [--smooth 35] [--white 15] [--exclude 113.5-116.1 ...] [--sample 12,80]

Every slider runs 0–100 (0 = off). The settings live in `.film/aicut-beauty.json`, which the editor's 美颜 panel reads
and writes; the command line overrides them for one run.

Face landmarks come from MediaPipe's Face Landmarker (asset_library/models/face_landmarker.task), found on a small copy of
each frame; the warps and smoothing are done at full size on the face's box only. Only the largest face in the frame is
touched, and only when it is big enough to be the person filming; `exclude` skips stretches of the footage (seconds) where
someone else fills the frame.

The slimming is one smooth field over the lower face in the face's own frame (turned with the head): every pixel moves a
little toward the face's centre line, most at the jaw, fading out above the cheekbones, below the chin and away from the
face. Nothing is pulled point by point, so the jaw line cannot dent or kink. The effect fades out as the head turns to
profile or leaves the frame, and changes in strength are eased over a few frames, so it never pops on or off.

The result is `assets/<name>.beauty.mov` beside the footage, same size, frame timing and sound; `.film/aicut-cut.json`'s
"from" points at it. `--sample` writes before/after stills to `.film/beauty-samples/` instead.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

REPO = Path(__file__).resolve().parent.parent
MODEL = REPO / "asset_library" / "models" / "face_landmarker.task"
DETECT_W = 540  # landmarks are found on a frame this wide
SETTINGS = ".film/aicut-beauty.json"

FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
             172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
EYE_L = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
EYE_R = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
BROW_L = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
BROW_R = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
NOSE, CHIN, FOREHEAD, BRIDGE = 4, 152, 10, 168
CHEEK_L, CHEEK_R = 234, 454  # widest points of the face, at the cheekbones


@dataclass
class Params:
    """Slider values, 0–100 each, as the person sets them."""
    slim: float = 25
    eyes: float = 20
    smooth: float = 35
    white: float = 15
    circles: float = 0  # 黑眼圈: under-eye shadows evened out to the cheek's tone
    folds: float = 0  # 法令纹: the nose-to-mouth lines softened
    fill: float = 0  # 丰盈: hollows (temples, under the cheekbones) filled with light
    dehaze: float = 0  # 画质 去灰 (whole picture, every frame; api.grade)
    clear: float = 0  # 画质 清晰
    ref: float = 0  # 照参考图: how much of the reshape learned from the person's retouched photo (100 = as in the photo)
    exclude: list = field(default_factory=list)  # [[from, to], ...] footage seconds left alone
    min_width: float = 0.12  # smallest face (fraction of frame width) that counts as the person filming

    # what each slider means inside: a full slider is about the most a phone app goes, never more
    @property
    def k_slim(self) -> float: return self.slim / 100 * 0.11      # lower face narrows by up to ~11%
    @property
    def k_eyes(self) -> float: return self.eyes / 100 * 0.22      # eye centres magnified by up to 22%
    @property
    def k_smooth(self) -> float: return self.smooth / 100 * 0.85
    @property
    def k_white(self) -> float: return self.white / 100 * 0.35
    @property
    def k_ref(self) -> float: return self.ref / 100


def load_params(project: Path) -> Params:
    f = project / SETTINGS
    if not f.is_file():
        return Params()
    d = json.loads(f.read_text(encoding="utf-8"))
    return Params(**{k: d[k] for k in ("slim", "eyes", "smooth", "white", "ref", "circles", "folds", "fill", "dehaze", "clear", "exclude", "min_width") if k in d})


def save_params(project: Path, prm: Params, **extra) -> dict:
    f = project / SETTINGS
    old = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    d = {**old, **asdict(prm), **extra}
    f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    return d


def probe(path: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,nb_frames:format=duration",
                          "-of", "json", str(path)], capture_output=True, text=True, check=True)
    j = json.loads(out.stdout)
    s = j["streams"][0]
    n, d = s["r_frame_rate"].split("/")
    return {"w": int(s["width"]), "h": int(s["height"]), "fps": float(n) / float(d), "duration": float(j["format"]["duration"]),
            "frames": int(s.get("nb_frames") or 0)}


def landmarker():
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    opts = vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(MODEL)), running_mode=vision.RunningMode.VIDEO,
                                        num_faces=3, min_face_detection_confidence=0.5, min_tracking_confidence=0.5)
    return mp, vision.FaceLandmarker.create_from_options(opts)


def original_of(project: Path) -> Path:
    """The untouched footage: the cut's "from", or what its beauty copy was made from."""
    cut = json.loads((project / ".film" / "aicut-cut.json").read_text(encoding="utf-8"))
    rel = cut["from"]
    if rel.endswith(".beauty.mov"):
        stem = rel[: -len(".beauty.mov")]
        for ext in (".MOV", ".mov", ".MP4", ".mp4"):
            if (project / (stem + ext)).is_file():
                return project / (stem + ext)
    return project / rel


# ---------------------------------------------------------------- the face's own frame

def face_frame(p: np.ndarray) -> dict:
    """Axes turned with the head, the centre line, the face's half width, and how far it is turned (1 = facing us)."""
    eye_l, eye_r = p[EYE_L].mean(axis=0), p[EYE_R].mean(axis=0)
    ex = eye_r - eye_l
    ex = ex / (np.linalg.norm(ex) + 1e-6)
    ey = np.array([-ex[1], ex[0]], dtype=np.float32)
    if np.dot(p[CHIN] - p[FOREHEAD], ey) < 0:
        ey = -ey
    eye_mid = (eye_l + eye_r) / 2
    # centre line through the nose bridge, nose tip and chin, so a turned head keeps its line on the face
    centre = (p[NOSE] + p[CHIN] + p[BRIDGE]) / 3
    half = abs(float(np.dot(p[CHEEK_R] - p[CHEEK_L], ex))) / 2
    drop = float(np.dot(p[CHIN] - eye_mid, ey))  # eyes to chin
    dl = abs(float(np.dot(p[NOSE] - p[CHEEK_L], ex)))
    dr = abs(float(np.dot(p[CHEEK_R] - p[NOSE], ex)))
    facing = min(dl, dr) / (max(dl, dr) + 1e-6)  # 1 straight on, ~0.4 three-quarter, → 0 in profile
    return {"ex": ex, "ey": ey, "centre": centre, "eye_mid": eye_mid, "half": max(half, 1.0), "drop": max(drop, 1.0), "facing": facing}


def smoothstep(a: float, b: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def slim_field(gx: np.ndarray, gy: np.ndarray, ff: dict, k: float) -> None:
    """Backward map for a slimmer lower face: each output pixel samples a little farther from the centre line.

    The sideways move is g(u) = u·(1-(u/R)²)² — zero on the line, largest near the jaw, back to zero at R (well past the
    face), smooth everywhere and monotone for any k a slider can give, so edges stay continuous and nothing folds."""
    dx, dy = gx - ff["centre"][0], gy - ff["centre"][1]
    u = dx * ff["ex"][0] + dy * ff["ex"][1]
    rel = (gx - ff["eye_mid"][0]) * ff["ey"][0] + (gy - ff["eye_mid"][1]) * ff["ey"][1]
    v = rel / ff["drop"]  # 0 at the eyes, 1 at the chin
    R = ff["half"] * 1.75
    x = np.clip(u / R, -1, 1)
    g = u * (1 - x * x) ** 2
    wv = smoothstep(0.05, 0.75, v) * (1 - smoothstep(1.05, 1.65, v))  # cheekbones → full at the jaw → fades down the neck
    m = k * wv * g
    gx += m * ff["ex"][0]
    gy += m * ff["ex"][1]


def eye_field(gx: np.ndarray, gy: np.ndarray, c: np.ndarray, r: float, a: float) -> None:
    """Backward map magnifying around c: up to a at the centre, easing to none at r."""
    dx, dy = gx - c[0], gy - c[1]
    w = np.clip(1 - (dx * dx + dy * dy) / (r * r), 0, 1) ** 2
    f = 1 - a * w
    gx[:] = c[0] + dx * f
    gy[:] = c[1] + dy * f


def beautify(frame: np.ndarray, pts: np.ndarray, prm: Params, gain: float = 1.0, ref_grid: np.ndarray | None = None) -> np.ndarray:
    """pts: 478x2 landmark positions in this frame's pixels; gain 0–1 scales every effect (turned heads, fades);
    ref_grid: the reshape learned from a retouched photo (api.beauty_ref), used when prm.ref > 0."""
    if gain <= 0.01:
        return frame
    h, w = frame.shape[:2]
    oval = pts[FACE_OVAL]
    fw = float(np.ptp(oval[:, 0]))
    pad = max(fw, float(np.ptp(oval[:, 1]))) * 0.6
    x0, y0 = oval.min(axis=0) - pad
    x1, y1 = oval.max(axis=0) + pad
    x0, y0 = int(max(0, x0)), int(max(0, y0))
    x1, y1 = int(min(w, x1)), int(min(h, y1))
    if x1 - x0 < 20 or y1 - y0 < 20:
        return frame
    roi = frame[y0:y1, x0:x1]
    p = (pts - np.array([x0, y0], dtype=np.float32)).astype(np.float32)
    ff = face_frame(p)
    iy, ix = np.mgrid[0:y1 - y0, 0:x1 - x0].astype(np.float32)
    gx, gy = ix.copy(), iy.copy()
    use_ref = ref_grid is not None and prm.k_ref > 0
    if use_ref:
        from api.beauty_ref import ref_field
        ref_field(gx, gy, ff, ref_grid, prm.k_ref * gain)
    if prm.k_slim > 0:
        slim_field(gx, gy, ff, prm.k_slim * gain)
    if prm.k_eyes > 0:
        for eye in (EYE_L, EYE_R):
            e = p[eye]
            ew = float(np.linalg.norm(e[0] - e[8]))  # corner to corner
            # applied on top of the coordinates the slim field chose, so both moves make one remap
            eye_field(gx, gy, e.mean(axis=0), ew * 1.1, prm.k_eyes * gain)
    if prm.k_slim > 0 or prm.k_eyes > 0 or use_ref:
        # the box's border must stay exactly in place, or the patch shows a seam: fade the move out near its edges
        bh, bw = gx.shape
        wb = smoothstep(0, min(bw, bh) * 0.12, np.minimum.reduce([ix, iy, bw - 1 - ix, bh - 1 - iy]))
        out = cv2.remap(roi, ix + (gx - ix) * wb, iy + (gy - iy) * wb, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    else:
        out = roi.copy()

    tone = prm.circles > 0 or prm.folds > 0 or prm.fill > 0
    if prm.k_smooth > 0 or prm.k_white > 0 or tone:
        mask = np.zeros(out.shape[:2], np.uint8)
        cv2.fillPoly(mask, [p[FACE_OVAL].astype(np.int32)], 255)
        keep = int(max(3, fw * 0.025))
        for part in (EYE_L, EYE_R, BROW_L, BROW_R, LIPS):
            hull = cv2.convexHull(p[part].astype(np.int32))
            cv2.fillPoly(mask, [hull], 0)
            cv2.polylines(mask, [hull], True, 0, thickness=keep)
        m2 = cv2.GaussianBlur(mask, (0, 0), max(1.0, fw * 0.035)).astype(np.float32) / 255.0
        o = out.astype(np.float32)
        if prm.k_smooth > 0:
            small = cv2.resize(out, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
            sm = cv2.bilateralFilter(small, d=0, sigmaColor=24, sigmaSpace=max(2.0, fw * 0.012))
            sm = cv2.resize(sm, (out.shape[1], out.shape[0]), interpolation=cv2.INTER_LINEAR).astype(np.float32)
            # keep a little fine texture, so it reads as skin and not plastic
            sm += (o - cv2.GaussianBlur(o, (0, 0), max(1.0, fw * 0.004))) * 0.35
            a = (m2 * prm.k_smooth * gain)[..., None]
            o = o * (1 - a) + sm * a
        if prm.k_white > 0:
            # a soft lift of the darker tones (gamma), a hint cooler, on the skin only, widely feathered so no edge shows
            wide = cv2.GaussianBlur(m2, (0, 0), max(1.0, fw * 0.06))[..., None]
            lifted = 255.0 * np.power(np.clip(o / 255.0, 0, 1), 1 - 0.45 * prm.k_white)
            lifted[..., 0] += 4 * prm.k_white  # BGR: a touch more blue keeps lifted skin from going yellow
            a = wide * gain
            o = o * (1 - a) + lifted * a
        if tone:
            o = retouch(o, p, ff, m2, prm, gain)
        out = o.clip(0, 255).astype(np.uint8)

    res = frame.copy()
    res[y0:y1, x0:x1] = out
    return res


# ---------------------------------------------------------------- 黑眼圈 / 法令纹 / 丰盈: shadows filled, like concealer

def _soft_ellipse(shape, c, rx, ry, angle_deg, blur) -> np.ndarray:
    m = np.zeros(shape, np.uint8)
    cv2.ellipse(m, (int(c[0]), int(c[1])), (max(1, int(rx)), max(1, int(ry))), angle_deg, 0, 360, 255, -1)
    return cv2.GaussianBlur(m, (0, 0), max(1.0, blur)).astype(np.float32) / 255.0


def _soft_line(shape, a, b, width, blur) -> np.ndarray:
    m = np.zeros(shape, np.uint8)
    cv2.line(m, (int(a[0]), int(a[1])), (int(b[0]), int(b[1])), 255, max(1, int(width)), cv2.LINE_AA)
    return cv2.GaussianBlur(m, (0, 0), max(1.0, blur)).astype(np.float32) / 255.0


def retouch(o: np.ndarray, p: np.ndarray, ff: dict, skin: np.ndarray, prm: Params, gain: float) -> np.ndarray:
    """Fill shadows where they age a face: each area's smooth light (a wide blur of L) is lifted toward the face's own
    skin light, and its colour drawn toward the skin's, as an even offset — the skin's texture stays on top, so it
    reads as concealer, not as a blur. o is float BGR 0–255 of the face box; skin the box's soft skin mask."""
    h, w = o.shape[:2]
    lab = cv2.cvtColor((o / 255.0).astype(np.float32), cv2.COLOR_BGR2LAB)
    L = lab[..., 0]
    half, drop = ff["half"], ff["drop"]
    ang = float(np.degrees(np.arctan2(ff["ex"][1], ff["ex"][0])))
    sk = skin > 0.5
    if sk.sum() < 50:
        return o
    ref_L = float(np.percentile(L[sk], 72))  # the face's own skin light: its brighter side, where the light falls
    ref_a, ref_b = float(np.median(lab[..., 1][sk])), float(np.median(lab[..., 2][sk]))
    total = np.zeros((h, w), np.float32)     # how much of the deficit to remove, per pixel
    g = min(1.0, gain * 1.6)  # filling light cannot bend a face, so a half-turned head may keep most of it
    k_c, k_f, k_p = prm.circles / 100 * g, prm.folds / 100 * g, prm.fill / 100 * g
    if k_c > 0:
        for eye, low in ((EYE_L, 145), (EYE_R, 374)):
            e = p[eye]
            ew = float(np.linalg.norm(e[0] - e[8]))
            c = p[low] + ff["ey"] * ew * 0.42
            m = _soft_ellipse((h, w), c, ew * 0.62, ew * 0.3, ang, ew * 0.12)
            # never on the eye itself, nor the lashes just under it
            eye_m = np.zeros((h, w), np.uint8)
            cv2.fillPoly(eye_m, [cv2.convexHull(e.astype(np.int32))], 255)
            eye_m = cv2.dilate(eye_m, np.ones((max(3, int(ew * 0.12)),) * 2, np.uint8))
            m *= 1 - cv2.GaussianBlur(eye_m, (0, 0), max(1.0, ew * 0.05)).astype(np.float32) / 255.0
            total = np.maximum(total, m * k_c)
    if k_f > 0:
        for wing, corner, sd in ((98, 61, -1), (327, 291, 1)):
            a = p[wing] + ff["ex"] * sd * half * 0.06
            b = p[corner] + ff["ex"] * sd * half * 0.1 + ff["ey"] * drop * 0.04
            m = _soft_line((h, w), a, b, half * 0.12, half * 0.07)
            total = np.maximum(total, m * k_f * 0.9)
    if k_p > 0:
        for cheek, corner, brow, edge in ((234, 61, 70, 21), (454, 291, 300, 251)):
            hollow = p[cheek] * 0.5 + p[corner] * 0.5 + ff["ey"] * drop * 0.06
            total = np.maximum(total, _soft_ellipse((h, w), hollow, half * 0.28, half * 0.2, ang, half * 0.12) * k_p * 0.7)
            temple = p[edge] * 0.6 + p[brow] * 0.4
            total = np.maximum(total, _soft_ellipse((h, w), temple, half * 0.2, half * 0.26, ang, half * 0.1) * k_p * 0.6)
    if total.max() <= 0.01:
        return o
    total *= np.clip(skin * 1.5, 0, 1)  # skin only (not brows, lips, hair)
    sig = max(2.0, half * 0.05)
    low = cv2.GaussianBlur(L, (0, 0), sig)
    lift = np.clip((ref_L - low) * 1.25, 0, 40) * total  # only ever lighter, and only by the shadow's own depth
    lab[..., 0] = L + lift
    for ch, ref in ((1, ref_a), (2, ref_b)):  # dark circles are bluish-purple: draw the colour toward the skin's
        lowc = cv2.GaussianBlur(lab[..., ch], (0, 0), sig)
        lab[..., ch] += (ref - lowc) * total * 0.6
    out = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR) * 255.0
    if k_f > 0:  # the fold's crease itself: a little extra smoothing just along it
        sm = cv2.GaussianBlur(out, (0, 0), max(1.0, half * 0.012))
        a3 = (total * 0.5)[..., None]
        out = out * (1 - a3) + sm * a3
    return out


# ---------------------------------------------------------------- picking the face and keeping it steady

class Tracker:
    """Picks the person filming, steadies the landmarks, and eases the strength so nothing pops."""

    def __init__(self, min_width: float):
        self.min_width = min_width
        self.reset()

    def reset(self) -> None:
        self.prev: np.ndarray | None = None
        self.gain = 0.0

    def pick(self, faces: list[np.ndarray], w: int, h: int) -> tuple[np.ndarray | None, float]:
        best, bw = None, 0.0
        for f in faces:
            fw = float(np.ptp(f[FACE_OVAL, 0]))
            if fw > bw:
                best, bw = f, fw
        target = 0.0
        if best is not None and bw >= self.min_width * w:
            if self.prev is not None:
                move = float(np.abs(best[FACE_OVAL] - self.prev[FACE_OVAL]).mean())
                if move < bw * 0.04:  # a small move is jitter: steady it; a bigger one is real motion, follow at once
                    best = self.prev * 0.4 + best * 0.6
            self.prev = best
            ff = face_frame(best)
            turn = float(np.clip((ff["facing"] - 0.35) / 0.3, 0, 1))  # full from ~0.65, none below 0.35 (near profile)
            o = best[FACE_OVAL]
            inside = float(np.mean((o[:, 0] > 0) & (o[:, 0] < w) & (o[:, 1] > 0) & (o[:, 1] < h)))
            target = turn * float(np.clip((inside - 0.75) / 0.2, 0, 1))  # a face cut by the frame edge gets less
        # ease toward the target, about 6 frames to fade in or out; when the face is lost, the fade-out holds the last one
        self.gain += (target - self.gain) * 0.3
        if target == 0 and self.gain < 0.05:
            self.gain = 0.0
        if self.gain == 0.0:
            self.prev = None if best is None or bw < self.min_width * w else self.prev
            return None, 0.0
        return self.prev, self.gain


def faces_in(lm, mp, frame: np.ndarray, t_ms: int, scale: float) -> list[np.ndarray]:
    small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
    res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), t_ms)
    h, w = frame.shape[:2]
    return [np.array([[q.x * w, q.y * h] for q in face], dtype=np.float32) for face in res.face_landmarks]


def excluded(t: float, ranges) -> bool:
    return any(a <= t < b for a, b in ranges)


def grab(src: Path, t: float, w: int, h: int) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t}", "-i", str(src), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).copy()


def ref_grid_of(project: Path) -> np.ndarray | None:
    from api import beauty_ref
    return beauty_ref.load(project)


# ---------------------------------------------------------------- one still, for the editor's preview

def preview(project: Path, t: float, prm: Params, out: Path) -> dict:
    """Before | after of the face at footage second t, as a JPEG. The tracker first runs over the half second before t,
    so the still shows the same eased strength and steadied landmarks the full pass would give there."""
    src = original_of(project)
    info = probe(src)
    w, h = info["w"], info["h"]
    mp, lm = landmarker()
    from api.grade import Grader
    gr = Grader(prm.dehaze, prm.clear)
    tr = Tracker(prm.min_width)
    tr.gain = 1.0  # mid-shot the fade-in is long over: start settled, and let a turned head ease it down
    frame, pick, gain = None, None, 0.0
    for i, tt in enumerate(np.linspace(max(0.0, t - 0.4), t, 5)):
        frame = grab(src, float(tt), w, h)
        graded = gr.apply(frame)  # every step, so the eased levels settle the way the full pass has them
        pick, gain = tr.pick(faces_in(lm, mp, frame, i * 100, DETECT_W / w), w, h)
    lm.close()
    if excluded(t, prm.exclude):
        pick = None
    grid = ref_grid_of(project)
    after = beautify(graded, pick, prm, gain, grid) if pick is not None else graded
    rows = []
    if pick is not None:  # the face, cropped, so the difference shows at panel size
        o = pick[FACE_OVAL]
        cx, cy = o.mean(axis=0)
        s = int(min(max(np.ptp(o[:, 0]), np.ptp(o[:, 1])) * 1.9, w, h))
        x0 = int(np.clip(cx - s / 2, 0, w - s))
        y0 = int(np.clip(cy - s * 0.45, 0, h - s))
        face = np.hstack([frame[y0:y0 + s, x0:x0 + s], after[y0:y0 + s, x0:x0 + s]])
        rows.append(cv2.resize(face, None, fx=900 / face.shape[1], fy=900 / face.shape[1], interpolation=cv2.INTER_AREA))
    if gr.active or pick is None:  # the whole picture too, where 画质 shows
        full = np.hstack([frame, after])
        rows.append(cv2.resize(full, None, fx=900 / full.shape[1], fy=900 / full.shape[1], interpolation=cv2.INTER_AREA))
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 88])
    return {"face": pick is not None, "gain": round(gain, 2)}


# ---------------------------------------------------------------- the whole footage

def run(project: Path, prm: Params, progress: Callable[[int, int], None] | None = None) -> dict:
    src = original_of(project)
    info = probe(src)
    w, h, fps = info["w"], info["h"], info["fps"]
    scale = DETECT_W / w
    mp, lm = landmarker()
    out = src.with_name(src.stem + ".beauty.mov")
    tmp = out.with_name(out.stem + ".part.mov")
    vonly = out.with_name(out.stem + ".video.mov")
    # PyAV, not a raw pipe: phone footage has a variable frame rate, and every frame must keep its own timestamp, or
    # the film's cuts (seconds of the original) land a frame or two off and the voice drifts
    import av
    inp = av.open(str(src))
    vin = inp.streams.video[0]
    vin.thread_type = "AUTO"
    outc = av.open(str(vonly), "w")
    vout = outc.add_stream("hevc_videotoolbox", rate=round(fps))  # nominal; the frames carry their real timestamps
    vout.width, vout.height, vout.pix_fmt = w, h, "nv12"
    vout.time_base = vin.time_base
    vout.codec_context.time_base = vin.time_base
    vout.bit_rate = 45_000_000
    tr = Tracker(prm.min_width)
    grid = ref_grid_of(project)
    from api.grade import Grader
    gr = Grader(prm.dehaze, prm.clear)
    n, touched, started = 0, 0, time.time()
    total = vin.frames or info["frames"] or int(info["duration"] * fps)
    last_ms = -1
    for fr in inp.decode(vin):
        t = float(fr.pts * vin.time_base) if fr.pts is not None else n / fps
        img = gr.apply(fr.to_ndarray(format="bgr24"))  # 画质 first, so the skin smoothing has the last word on the face
        if not excluded(t, prm.exclude):
            ms = max(last_ms + 1, int(t * 1000))  # the landmarker wants strictly rising times
            last_ms = ms
            pick, gain = tr.pick(faces_in(lm, mp, img, ms, scale), w, h)
            if pick is not None:
                img = beautify(img, pick, prm, gain, grid)
                touched += 1
        else:
            tr.reset()
        nf = av.VideoFrame.from_ndarray(img, format="bgr24").reformat(format="nv12")
        nf.pts, nf.time_base = fr.pts, vin.time_base
        for pkt in vout.encode(nf):
            outc.mux(pkt)
        n += 1
        if progress and n % 15 == 0:
            progress(n, total)
        if not progress and n % 150 == 0:
            el = time.time() - started
            print(json.dumps({"frame": n, "of": total, "elapsed": round(el), "eta": round(el / n * max(0, total - n))}), flush=True)
    for pkt in vout.encode():
        outc.mux(pkt)
    outc.close()
    inp.close()
    lm.close()
    # the original sound, and bt709 tags on the picture, copied in without re-encoding
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(vonly), "-i", str(src), "-map", "0:v", "-map", "1:a?", "-c", "copy",
                    "-bsf:v", "hevc_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
                    "-tag:v", "hvc1", str(tmp)], check=True)
    vonly.unlink()
    tmp.replace(out)
    save_params(project, prm, applied=asdict(prm), applied_at=time.time())
    return {"out": str(out.relative_to(project)), "frames": n, "with_face": touched, "seconds": round(time.time() - started)}


def main() -> None:
    ap = argparse.ArgumentParser(description="瘦脸 / 大眼 / 磨皮 / 美白 on the vlogger's face (sliders 0–100)")
    ap.add_argument("project", type=Path)
    for k in ("slim", "eyes", "smooth", "white", "ref", "circles", "folds", "fill", "dehaze", "clear"):
        ap.add_argument(f"--{k}", type=float)
    ap.add_argument("--min-width", type=float)
    ap.add_argument("--exclude", nargs="*", help="footage seconds to leave alone, e.g. 113.5-116.1")
    ap.add_argument("--sample", type=str, help="comma-separated footage seconds: write before/after stills only")
    a = ap.parse_args()
    project = a.project.expanduser().resolve()
    prm = load_params(project)
    for k in ("slim", "eyes", "smooth", "white", "ref", "circles", "folds", "fill", "dehaze", "clear", "min_width"):
        if getattr(a, k) is not None:
            setattr(prm, k, getattr(a, k))
    if a.exclude is not None:
        prm.exclude = [[float(x) for x in r.split("-")] for r in a.exclude]
    if a.sample:
        outdir = project / ".film" / "beauty-samples"
        res = [preview(project, float(t), prm, outdir / f"{float(t):07.2f}.jpg") for t in a.sample.split(",")]
        print(json.dumps({"samples": str(outdir), "stills": res}))
        return
    save_params(project, prm)
    print(json.dumps(run(project, prm), ensure_ascii=False))


if __name__ == "__main__":
    main()
