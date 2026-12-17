"""
Draws the app icon (app/src-tauri/app-icon.png, 1024 px): three rows of a rounded bar and a dot,
in the colours of the app. Needs Pillow. Then generate all platform sizes with

    python scripts/make-app-icon.py
    pnpm --filter @prompti/app tauri icon src-tauri/app-icon.png
"""
from pathlib import Path

from PIL import Image, ImageDraw
S, k = 1024, 4
TOP, BOTTOM = (0x4C, 0x97, 0xFF), (0x33, 0x73, 0xCC)  # --accent, --accent-dark
BAR, DOT = (255, 255, 255), (0xFF, 0xAB, 0x19)        # white bars, task orange dots
U = 11
gw, gh = 50 * U, 54 * U
ox, oy = (S - gw) / 2, (S - gh) / 2
# vertical gradient, masked to a rounded square
grad = Image.new("RGBA", (1, S * k))
for y in range(S * k):
    t = y / (S * k - 1)
    grad.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
grad = grad.resize((S * k, S * k))
mask = Image.new("L", (S * k, S * k), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S * k - 1, S * k - 1], radius=int(0.22 * S * k), fill=255)
img = Image.new("RGBA", (S * k, S * k), (0, 0, 0, 0))
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
def bar(x0, y0, x1, y1):
    d.rounded_rectangle([(ox + x0 * U) * k, (oy + y0 * U) * k, (ox + x1 * U) * k, (oy + y1 * U) * k], radius=int(2.5 * U * k), fill=BAR)
def dot(cx, cy, r=7):
    d.ellipse([(ox + (cx - r) * U) * k, (oy + (cy - r) * U) * k, (ox + (cx + r) * U) * k, (oy + (cy + r) * U) * k], fill=DOT)
bar(0, 0, 32, 14); dot(43, 7)
dot(7, 27); bar(18, 20, 50, 34)
bar(0, 40, 32, 54); dot(43, 47)
img.resize((S, S), Image.LANCZOS).save(Path(__file__).resolve().parent.parent / "app" / "src-tauri" / "app-icon.png")
