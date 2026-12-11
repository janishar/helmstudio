"""Changed by helmstudio (packs/ideogram/vendor/VENDORED.md, patches/mps.diff): OpenCV is not in the runner's env,
so its four calls are numpy + scipy.ndimage here: the Gaussian blur (same kernel: radius 4 sigma, reflect-101 edges),
the distance transform (exact Euclidean instead of OpenCV's 5 x 5 mask), the elliptical dilation (the pixels within
`feather` of the core, from that distance) and the sRGB <-> CIE Lab conversion (OpenCV's D65 formulas)."""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy import ndimage
from numpy.typing import NDArray
from PIL import Image

CHANGE_THRESHOLD = 15.0
BLUR = 8.0
FEATHER = 60.0


def diff_snapback(
  output: Image.Image,
  reference: Image.Image,
  mask: Image.Image | None = None,
  *,
  change_thr: float = CHANGE_THRESHOLD,
  blur: float = BLUR,
  feather: float = FEATHER,
  shade_match: bool = True,
  change_reference: Image.Image | None = None,
) -> Image.Image:
  """Restore the pixels of output that the edit did not change from reference."""
  out = np.asarray(output.convert("RGB"), np.float32)
  ref_img = reference.convert("RGB")
  if ref_img.size != output.size:
    ref_img = ref_img.resize(output.size, Image.Resampling.LANCZOS)
  ref = np.asarray(ref_img, np.float32)

  cref_img = (change_reference or reference).convert("RGB")
  if cref_img.size != output.size:
    cref_img = cref_img.resize(output.size, Image.Resampling.LANCZOS)
  cref = np.asarray(cref_img, np.float32)

  d: NDArray[Any] = np.abs(out - cref).mean(-1)
  if blur > 0:
    d = ndimage.gaussian_filter(d, blur, mode="mirror", truncate=4.0)
  core: NDArray[Any] = d >= change_thr
  if mask is not None:
    m = mask.convert("L")
    if m.size != output.size:
      m = m.resize(output.size, Image.Resampling.NEAREST)
    core = core | (np.asarray(m) > 127)
  core = core.astype(np.uint8)

  if feather > 0:
    # no core: scipy would measure to the image border, OpenCV answers "far": nothing changed
    if core.any():
      dist = ndimage.distance_transform_edt(1 - core).astype(np.float32)
    else:
      dist = np.full(core.shape, np.inf, np.float32)
    a = np.clip(1.0 - dist / feather, 0.0, 1.0)
    a = a * a * (3 - 2 * a)
  else:
    a = core.astype(np.float32)

  if shade_match and core.any():
    r = max(int(round(feather)), 1)
    near = dist <= r if feather > 0 else ndimage.distance_transform_edt(1 - core) <= r
    ring = near & ~core.astype(bool)
    if ring.sum() > 50:
      lo_lab = _to_lab(out.astype(np.uint8))
      lr_lab = _to_lab(ref.astype(np.uint8))
      for c in range(3):
        lo_lab[..., c] += float(
          lr_lab[..., c][ring].mean() - lo_lab[..., c][ring].mean()
        )
      out = np.asarray(_from_lab(lo_lab), np.float32)

  a = a[..., None]
  res = ref * (1 - a) + out * a
  return Image.fromarray(res.clip(0, 255).astype(np.uint8))


# OpenCV's float RGB <-> Lab: sRGB gamma, D65 white, L in 0..100.
_RGB2XYZ = np.array(
  [[0.412453, 0.357580, 0.180423], [0.212671, 0.715160, 0.072169], [0.019334, 0.119193, 0.950227]],
  np.float64,
)
_WHITE = np.array([0.950456, 1.0, 1.088754])
_EPS = 0.008856


def _to_lab(rgb_uint8: NDArray[Any]) -> NDArray[Any]:
  c = rgb_uint8.astype(np.float64) / 255.0
  c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
  xyz = (c @ _RGB2XYZ.T) / _WHITE
  f = np.where(xyz > _EPS, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
  y = xyz[..., 1]
  lab = np.stack(
    [np.where(y > _EPS, 116 * f[..., 1] - 16, 903.3 * y), 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])],
    axis=-1,
  )
  return lab.astype(np.float32)


def _from_lab(lab: NDArray[Any]) -> NDArray[Any]:
  lab = lab.astype(np.float64)
  big_l = lab[..., 0]
  y = np.where(big_l > 903.3 * _EPS, ((big_l + 16) / 116) ** 3, big_l / 903.3)
  fy = np.where(y > _EPS, np.cbrt(y), 7.787 * y + 16 / 116)
  fx, fz = fy + lab[..., 1] / 500, fy - lab[..., 2] / 200
  inv = lambda f: np.where(f**3 > _EPS, f**3, (f - 16 / 116) / 7.787)  # noqa: E731
  xyz = np.stack([inv(fx), y, inv(fz)], axis=-1) * _WHITE
  c = xyz @ np.linalg.inv(_RGB2XYZ).T
  c = np.clip(c, 0, 1)
  c = np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)
  return np.asarray((c.clip(0, 1) * 255).round().astype(np.uint8))
