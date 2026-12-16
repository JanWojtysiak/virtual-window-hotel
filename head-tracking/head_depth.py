import math
from dataclasses import dataclass
from typing import Optional


# Typical ratio of nose-tip forward protrusion to half inter-pupillary distance (~28mm / 32mm).
NOSE_PROTRUSION_RATIO = 0.88
# Up to this |yaw_ratio|, nose asymmetry is mild and face-height calibration is trusted.
FRONTAL_YAW_LIMIT = 0.25
# Above this |yaw_ratio|, the head is strongly turned and Z freezes to avoid landmark noise.
FREEZE_YAW_LIMIT = 0.65
# Default eye-width / eye-to-mouth height ratio before frontal calibration settles.
DEFAULT_WIDTH_TO_HEIGHT_RATIO = 1.05


@dataclass
class DepthEstimate:
    """Yaw- and pitch-stabilized face scale measurement sent as `eyeDist`."""

    eye_dist: float
    raw_eye_dist: float
    yaw_ratio: float
    frozen: bool


class HeadDepthEstimator:
    """
    Combines all three yaw-compensation strategies using YuNet's 5 landmarks
    (right eye, left eye, nose tip, right mouth corner, left mouth corner):

    1. Nose-asymmetry yaw correction: estimates cos(yaw) from nose offset along the eye line
       and restores `eye_dist / cos(yaw)`.
    2. Vertical face height (eye midpoint <-> mouth midpoint): yaw-invariant height scaled
       by the user's frontal width/height ratio so turning sideways does not shrink distance,
       while nodding up/down still preserves horizontal eye width.
    3. Z-axis freeze at extreme head turns (`|yaw_ratio| > FREEZE_YAW_LIMIT`): keeps the last
       reliable `eyeDist` until the user faces back toward the screen.
    """

    def __init__(self, ema_alpha: float = 0.35) -> None:
        self._ema_alpha = ema_alpha
        self._width_to_height_ratio: float = DEFAULT_WIDTH_TO_HEIGHT_RATIO
        self._has_calibrated_ratio: bool = False
        self._last_stable_eye_dist: Optional[float] = None

    def reset(self) -> None:
        self._last_stable_eye_dist = None

    def update(self, face) -> DepthEstimate:
        re_x, re_y = float(face[4]), float(face[5])
        le_x, le_y = float(face[6]), float(face[7])
        nose_x, nose_y = float(face[8]), float(face[9])
        rm_x, rm_y = float(face[10]), float(face[11])
        lm_x, lm_y = float(face[12]), float(face[13])

        eye_dx = le_x - re_x
        eye_dy = le_y - re_y
        raw_eye_dist = math.hypot(eye_dx, eye_dy)
        if raw_eye_dist < 1e-3:
            fallback = self._last_stable_eye_dist or 0.0
            return DepthEstimate(fallback, raw_eye_dist, 0.0, frozen=True)

        eye_mid_x = (re_x + le_x) * 0.5
        eye_mid_y = (re_y + le_y) * 0.5
        mouth_mid_x = (rm_x + lm_x) * 0.5
        mouth_mid_y = (rm_y + lm_y) * 0.5

        # 1. Roll-invariant nose asymmetry along the eye-to-eye axis.
        ux = eye_dx / raw_eye_dist
        uy = eye_dy / raw_eye_dist
        nose_along_eye = (nose_x - eye_mid_x) * ux + (nose_y - eye_mid_y) * uy
        yaw_ratio = max(-1.2, min(1.2, nose_along_eye / (0.5 * raw_eye_dist)))
        abs_yaw = abs(yaw_ratio)

        # 2. Yaw-invariant vertical face height (eye midpoint <-> mouth midpoint).
        eye_to_mouth_px = math.hypot(mouth_mid_x - eye_mid_x, mouth_mid_y - eye_mid_y)

        # Calibrate personal width/height ratio only when facing straight ahead and not pitching.
        if abs_yaw <= 0.15 and eye_to_mouth_px > 5.0:
            measured_ratio = max(0.7, min(1.5, raw_eye_dist / eye_to_mouth_px))
            if not self._has_calibrated_ratio:
                self._width_to_height_ratio = measured_ratio
                self._has_calibrated_ratio = True
            elif measured_ratio <= self._width_to_height_ratio * 1.08:
                # Ignore pitch nods (which shrink eye_to_mouth_px and artificially spike the ratio).
                self._width_to_height_ratio = (
                    self._width_to_height_ratio * 0.92 + measured_ratio * 0.08
                )

        # 3. Freeze Z when the head is strongly turned (profile view is noisy).
        if abs_yaw > FREEZE_YAW_LIMIT and self._last_stable_eye_dist is not None:
            return DepthEstimate(
                eye_dist=self._last_stable_eye_dist,
                raw_eye_dist=raw_eye_dist,
                yaw_ratio=yaw_ratio,
                frozen=True,
            )

        # Method 1: cos(theta) = 1 / sqrt(1 + tan^2(theta)), tan(theta) ~= yaw_ratio / alpha.
        tan_yaw = min(abs_yaw, FREEZE_YAW_LIMIT) / NOSE_PROTRUSION_RATIO
        cos_yaw = 1.0 / math.sqrt(1.0 + tan_yaw * tan_yaw)
        yaw_corrected_width = raw_eye_dist / cos_yaw

        # Method 2: height-derived equivalent eye distance (unaffected by horizontal yaw).
        if eye_to_mouth_px > 5.0 and abs_yaw > FRONTAL_YAW_LIMIT:
            height_equiv_dist = eye_to_mouth_px * self._width_to_height_ratio
            t = (abs_yaw - FRONTAL_YAW_LIMIT) / (FREEZE_YAW_LIMIT - FRONTAL_YAW_LIMIT)
            combined = yaw_corrected_width * (1.0 - 0.55 * t) + height_equiv_dist * (0.55 * t)
        else:
            # Facing forward: horizontal eye width is already pitch-invariant and most accurate.
            combined = yaw_corrected_width

        # Light temporal smoothing to suppress 1-px quantization jitter at 640x360.
        if self._last_stable_eye_dist is None:
            smoothed = combined
        else:
            smoothed = (
                self._last_stable_eye_dist * (1.0 - self._ema_alpha)
                + combined * self._ema_alpha
            )

        self._last_stable_eye_dist = smoothed
        return DepthEstimate(
            eye_dist=smoothed,
            raw_eye_dist=raw_eye_dist,
            yaw_ratio=yaw_ratio,
            frozen=False,
        )
