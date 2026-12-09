"""画质: 去灰 (take the grey veil off: true blacks, brighter whites, a little more colour) and 清晰 (local contrast + fine sharpening).

Used by the beauty pass (api.beauty), which already rewrites every frame, so the whole footage is done in one go.

去灰 measures each frame's darkest and brightest tones (on a small copy) and stretches them toward real black and white.
The measurements are eased over about a second and snap only at a cut, so the picture never pumps. The stretch is capped,
so a dim, moody shot gets clearer but does not turn into daylight. 清晰 adds back a share of the picture's mid-size detail
(edges of things) plus a fine unsharp mask. Both sliders run 0–100. The work is done with lookup tables and blurs on small
copies, so 4K stays affordable.
"""
from __future__ import annotations

import cv2
import numpy as np


class Grader:
    def __init__(self, dehaze: float, clear: float):
        self.k_haze = max(0.0, min(1.0, dehaze / 100))
        self.k_clear = max(0.0, min(1.0, clear / 100))
        self.lo: float | None = None
        self.hi: float | None = None

    @property
    def active(self) -> bool:
        return self.k_haze > 0 or self.k_clear > 0

    def _levels(self, img: np.ndarray) -> np.ndarray:
        small = cv2.resize(img, (img.shape[1] // 8, img.shape[0] // 8), interpolation=cv2.INTER_AREA)
        y = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        lo, hi = (float(v) for v in np.percentile(y, [0.7, 99.5]))
        if self.lo is None or abs(lo - self.lo) > 25 or abs(hi - self.hi) > 30:  # first frame or a cut: snap
            self.lo, self.hi = lo, hi
        else:  # ~1 s at 30 fps
            self.lo += (lo - self.lo) * 0.06
            self.hi += (hi - self.hi) * 0.06
        k = self.k_haze
        black = max(0.0, self.lo - 3) * 0.9 * k                     # most of the lifted black goes
        white = self.hi + (min(248.0, max(self.hi, 240.0)) - self.hi) * k  # whites up toward 240–248
        g = min(1.0 + 0.3 * k, (white - black) / max(1.0, self.hi - black))  # hi lands on white, capped
        x = np.arange(256, dtype=np.float32)
        n = np.clip((x - black) * max(1.0, g) / 255, 0, 1)
        # a gentle S for body: slope 1 + c in the middle, flatter at the ends, never folds
        c = 0.25 * k
        y = 255 * (n - c * np.sin(2 * np.pi * n) / (2 * np.pi))
        return np.clip(y, 0, 255).astype(np.uint8)

    def apply(self, img: np.ndarray) -> np.ndarray:
        if not self.active:
            return img
        out = img
        if self.k_haze > 0:
            out = cv2.LUT(out, self._levels(out))
            # a little more colour: push each pixel away from its own grey
            gray = cv2.cvtColor(cv2.cvtColor(out, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
            s = 0.12 * self.k_haze
            out = cv2.addWeighted(out, 1 + s, gray, -s, 0)
        if self.k_clear > 0:
            h, w = out.shape[:2]
            # mid-size detail: the picture minus a wide blur (done on an 1/8 copy, upscaled)
            small = cv2.resize(out, (w // 8, h // 8), interpolation=cv2.INTER_AREA)
            wide = cv2.resize(cv2.GaussianBlur(small, (0, 0), 4), (w, h), interpolation=cv2.INTER_LINEAR)
            a = 0.35 * self.k_clear
            out = cv2.addWeighted(out, 1 + a, wide, -a, 0)
            # fine edges: unsharp mask
            fine = cv2.GaussianBlur(out, (0, 0), max(1.0, w / 2160 * 1.3))
            b = 0.7 * self.k_clear
            out = cv2.addWeighted(out, 1 + b, fine, -b, 0)
        return out
