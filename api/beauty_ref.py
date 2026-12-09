"""照参考图美颜: learn a face reshape from a photo and its retouched copy, then use it on the video.

    python3 -m api.beauty_ref <project> <original photo> <retouched photo>

The two photos are lined up on their background (SIFT matches away from the face, so whatever the app did to the face
does not bias the fit). Each face landmark's move is then measured in the face's own frame: sideways in units of the
face's half width, downward in units of eyes→chin. Those moves, mirrored so both sides of the face get the same change,
plus a ring of fixed points well outside the face (the app leaves hair and background alone), are fitted with a smooth
thin-plate surface and kept as a small grid. On video, every face gets that grid laid over it in its own frame, so the
change follows the head and scales with the face.

Writes `.film/aicut-beauty-ref.npz` (the grid) and `.film/aicut-beauty-ref.json` (what was found, in words and numbers),
plus `.film/beauty-samples/ref-check.jpg`: original | retouched | the template applied to the original.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from api import beauty as BE

REF_NPZ = ".film/aicut-beauty-ref.npz"
REF_JSON = ".film/aicut-beauty-ref.json"
U = np.arange(-2.4, 2.4001, 0.04, dtype=np.float32)   # grid across the face, in half widths from the centre line
V = np.arange(-1.6, 2.2001, 0.04, dtype=np.float32)   # grid down the face, in eyes→chin lengths from the eyes


def _landmarks(img: np.ndarray) -> np.ndarray:
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    opts = vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(BE.MODEL)),
                                        running_mode=vision.RunningMode.IMAGE, num_faces=1)
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        r = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    if not r.face_landmarks:
        raise ValueError("照片里没找到人脸")
    h, w = img.shape[:2]
    return np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0]], np.float32)


def _align_on_background(a: np.ndarray, b: np.ndarray, pa: np.ndarray, pb: np.ndarray) -> np.ndarray:
    """2x3 similarity taking retouched-photo pixels onto the original's, fitted on the background only."""
    def mask(img, p):
        ff = BE.face_frame(p)
        m = np.full(img.shape[:2], 255, np.uint8)
        cv2.circle(m, tuple(ff["centre"].astype(int)), int(ff["half"] * 2.4), 0, -1)
        return m
    sift = cv2.SIFT_create(4000)
    ka, da = sift.detectAndCompute(cv2.cvtColor(a, cv2.COLOR_BGR2GRAY), mask(a, pa))
    kb, db = sift.detectAndCompute(cv2.cvtColor(b, cv2.COLOR_BGR2GRAY), mask(b, pb))
    if da is None or db is None:
        raise ValueError("背景太素了，对不齐两张图")
    good = [m for m, n in cv2.BFMatcher().knnMatch(db, da, k=2) if m.distance < 0.7 * n.distance]
    if len(good) < 30:
        raise ValueError("两张图背景对不上，请用同一张照片的原图和修过的图")
    src = np.float32([kb[m.queryIdx].pt for m in good])
    dst = np.float32([ka[m.trainIdx].pt for m in good])
    M, inl = cv2.estimateAffinePartial2D(src, dst, ransacReprojThreshold=2)
    if M is None or inl.sum() < 20:
        raise ValueError("两张图背景对不上，请用同一张照片的原图和修过的图")
    return M


def _frame_coords(p: np.ndarray, ff: dict) -> tuple[np.ndarray, np.ndarray]:
    u = (p - ff["centre"]) @ ff["ex"] / ff["half"]
    v = (p - ff["eye_mid"]) @ ff["ey"] / ff["drop"]
    return u, v


def fit(orig: Path, edited: Path) -> dict:
    a, b = cv2.imread(str(orig)), cv2.imread(str(edited))
    if a is None or b is None:
        raise ValueError("读不了照片")
    pa, pb = _landmarks(a), _landmarks(b)
    M = _align_on_background(a, b, pa, pb)
    pb = pb @ M[:, :2].T + M[:, 2]
    ff = BE.face_frame(pa)
    u, v = _frame_coords(pa, ff)
    d = pb - pa
    du, dv = d @ ff["ex"] / ff["half"], d @ ff["ey"] / ff["drop"]
    # both sides of the face get the same change: the photo and the video may be mirrored, and a one-sided pull
    # looks odd once the head turns
    us, vs = np.concatenate([u, -u]), np.concatenate([v, v])
    dus, dvs = np.concatenate([du, -du]), np.concatenate([dv, dv])
    # fixed ring outside the face: hair, neck and background stay where they are
    t = np.linspace(0, 2 * np.pi, 72, endpoint=False)
    ring = [(1.9 * np.cos(t), 0.3 + 1.45 * np.sin(t)), (2.4 * np.cos(t), 0.3 + 1.85 * np.sin(t))]
    ru = np.concatenate([r[0] for r in ring])
    rv = np.concatenate([r[1] for r in ring])
    X = np.column_stack([np.concatenate([us, ru]), np.concatenate([vs, rv])])
    Y = np.column_stack([np.concatenate([dus, np.zeros_like(ru)]), np.concatenate([dvs, np.zeros_like(rv)])])
    from scipy.interpolate import RBFInterpolator
    rbf = RBFInterpolator(X, Y, kernel="thin_plate_spline", smoothing=2e-3, degree=1)
    gu, gv = np.meshgrid(U, V)
    grid = rbf(np.column_stack([gu.ravel(), gv.ravel()])).reshape(len(V), len(U), 2).astype(np.float32)
    # outside the ring the move must be exactly nothing
    outside = (gu / 2.4) ** 2 + ((gv - 0.3) / 1.85) ** 2
    grid *= (1 - BE.smoothstep(0.75, 1.0, outside))[..., None]

    def ratio(i, j):
        return float(np.linalg.norm(pb[i] - pb[j]) / np.linalg.norm(pa[i] - pa[j]))
    el, er = BE.EYE_L, BE.EYE_R
    eyes = float(np.linalg.norm(pb[er].mean(0) - pb[el].mean(0)) / np.linalg.norm(pa[er].mean(0) - pa[el].mean(0)))
    mid_a, mid_b = (pa[el].mean(0) + pa[er].mean(0)) / 2, (pb[el].mean(0) + pb[er].mean(0)) / 2
    summary = {
        "background_scale": float(np.hypot(*M[0, :2])),
        "cheek_width": ratio(234, 454),
        "jaw_width": (ratio(172, 397) + ratio(58, 288)) / 2,
        "eye_distance": eyes,
        "eyes_to_chin": float(np.linalg.norm(pb[152] - mid_b) / np.linalg.norm(pa[152] - mid_a)),
        "max_move_of_half_width": float(np.abs(grid).max()),
    }
    return {"grid": grid, "summary": summary, "pa": pa, "ff": ff, "orig": a, "edited_aligned": cv2.warpAffine(b, M, (a.shape[1], a.shape[0]))}


def save(project: Path, res: dict, orig: Path, edited: Path) -> dict:
    np.savez_compressed(project / REF_NPZ, grid=res["grid"], u=U, v=V)
    meta = {"orig": str(orig), "edited": str(edited), **res["summary"]}
    (project / REF_JSON).write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return meta


_cache: dict = {}


def load(project: Path) -> np.ndarray | None:
    f = project / REF_NPZ
    if not f.is_file():
        return None
    key = (str(f), f.stat().st_mtime)
    if key not in _cache:
        _cache.clear()
        _cache[key] = np.load(f)["grid"]
    return _cache[key]


def ref_field(gx: np.ndarray, gy: np.ndarray, ff: dict, grid: np.ndarray, k: float) -> None:
    """Backward map for the learned reshape: an output pixel at face position (u, v) shows the source from (u, v) − move."""
    u = ((gx - ff["centre"][0]) * ff["ex"][0] + (gy - ff["centre"][1]) * ff["ex"][1]) / ff["half"]
    v = ((gx - ff["eye_mid"][0]) * ff["ey"][0] + (gy - ff["eye_mid"][1]) * ff["ey"][1]) / ff["drop"]
    # grid cell coordinates; remap does the bilinear lookup, and anything off the grid reads 0 (no move)
    cu = ((u - U[0]) / (U[1] - U[0])).astype(np.float32)
    cv_ = ((v - V[0]) / (V[1] - V[0])).astype(np.float32)
    mu = cv2.remap(grid[..., 0], cu, cv_, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    mv = cv2.remap(grid[..., 1], cu, cv_, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    mx = (mu * ff["half"] * ff["ex"][0] + mv * ff["drop"] * ff["ey"][0]) * k
    my = (mu * ff["half"] * ff["ex"][1] + mv * ff["drop"] * ff["ey"][1]) * k
    gx -= mx
    gy -= my


def check_image(res: dict, out: Path) -> None:
    """original | retouched | template on the original, cropped to the face."""
    a, pa, ff = res["orig"], res["pa"], res["ff"]
    prm = BE.Params(slim=0, eyes=0, smooth=0, white=0, ref=100)
    mine = BE.beautify(a, pa, prm, 1.0, ref_grid=res["grid"])
    cx, cy = ff["centre"]
    x0, x1 = int(cx - ff["half"] * 1.7), int(cx + ff["half"] * 1.7)
    y0, y1 = int(ff["eye_mid"][1] - ff["drop"] * 0.9), int(ff["eye_mid"][1] + ff["drop"] * 1.5)
    crops = [im[max(0, y0):y1, max(0, x0):x1] for im in (a, res["edited_aligned"], mine)]
    sheet = np.hstack(crops)
    s = 1350 / sheet.shape[1]
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), cv2.resize(sheet, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 90])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("project", type=Path)
    ap.add_argument("orig", type=Path)
    ap.add_argument("edited", type=Path)
    a = ap.parse_args()
    project = a.project.expanduser().resolve()
    res = fit(a.orig.expanduser(), a.edited.expanduser())
    meta = save(project, res, a.orig, a.edited)
    check_image(res, project / ".film" / "beauty-samples" / "ref-check.jpg")
    print(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
