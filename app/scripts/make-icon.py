"""Draw the Markmill icon: a white "M" and a down arrow (the Markdown mark,
public domain) on a rounded square in the interface's accent colour.

Usage: python scripts/make-icon.py   (Pillow) -> build/icon.ico, build/icon.png
"""

from pathlib import Path

from PIL import Image, ImageDraw

ACCENT = (59, 110, 91)  # --accent in styles.css
S = 1024
OUT = Path(__file__).resolve().parents[1] / "build"


def draw() -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((40, 40, S - 40, S - 40), radius=200, fill=ACCENT)
    white = (255, 255, 255)
    # "M" as one outline: left post, V to the middle, right post.
    top, bottom, w = 330, 700, 70
    x0, x1 = 190, 560
    mid = (x0 + x1) / 2
    d.polygon([
        (x0, bottom), (x0, top), (x0 + w, top), (mid, 500), (x1 - w, top), (x1, top),
        (x1, bottom), (x1 - w, bottom), (x1 - w, top + 140), (mid, 600), (x0 + w, top + 140), (x0 + w, bottom),
    ], fill=white)
    # Down arrow.
    ax = 735
    d.rectangle((ax - w / 2, top, ax + w / 2, 560), fill=white)
    d.polygon([(ax - 140, 540), (ax + 140, 540), (ax, bottom)], fill=white)
    return img


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    img = draw()
    img.resize((512, 512), Image.LANCZOS).save(OUT / "icon.png")
    img.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print(OUT / "icon.ico")
