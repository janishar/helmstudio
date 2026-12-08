import numpy as np
from PIL import Image, ImageDraw, ImageFilter
# logo: original geometric mark
im = Image.new("RGB", (512, 512), "white"); d = ImageDraw.Draw(im)
d.ellipse((56, 56, 456, 456), fill=(20, 60, 140))
d.polygon([(256, 110), (400, 360), (112, 360)], fill=(250, 180, 30))
d.rectangle((216, 250, 296, 360), fill=(255, 255, 255))
im.save("logo.png")
# photo-like: gradient sky, blurred sun, noisy hills, grain
W, H = 768, 512; y = np.linspace(0, 1, H)[:, None, None]
sky = (1 - y) * np.array([90, 150, 230]) + y * np.array([250, 200, 160])
a = np.broadcast_to(sky, (H, W, 3)).copy()
xx, yy = np.meshgrid(np.arange(W), np.arange(H))
sun = np.exp(-((xx - 560) ** 2 + (yy - 170) ** 2) / (2 * 40 ** 2))[..., None]
a = a * (1 - sun) + sun * np.array([255, 240, 200])
rng = np.random.default_rng(0)
for k, (base, col) in enumerate([(330, [60, 100, 70]), (400, [35, 70, 45])]):
    h = base + 30 * np.sin(xx[0] / (90 + 40 * k) + k) + np.cumsum(rng.normal(0, 2, W))
    a[yy > h[None, :]] = col
a += rng.normal(0, 8, a.shape)
Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)).save("photo.png")
