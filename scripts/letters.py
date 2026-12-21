"""Draws the letter tiles for raid titles (assets/letters/rb_l_*.png): gold serif letters on dark tiles.
Font: Noto Serif ExtraBold (SIL Open Font License). Run: python3 scripts/letters.py [font.ttf]"""
import os, string, sys
from PIL import Image, ImageDraw, ImageFont

FONT = sys.argv[1] if len(sys.argv) > 1 else "/usr/share/fonts/noto/NotoSerif-ExtraBold.ttf"
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "letters")
S = 128                      # Discord shows emojis at 22-48 px; draw big, it scales down

def tile(ch):
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for y in range(6, S - 6):            # dark plum gradient, top lighter
        t = (y - 6) / (S - 12)
        c = (int(58 - 28 * t), int(40 - 20 * t), int(66 - 30 * t), 255)
        d.line([(6, y), (S - 7, y)], fill=c)
    d.rounded_rectangle([3, 3, S - 4, S - 4], radius=16, outline=(207, 174, 98, 255), width=6)
    d.rounded_rectangle([11, 11, S - 12, S - 12], radius=10, outline=(120, 96, 52, 255), width=2)
    f = ImageFont.truetype(FONT, 92)
    l, t, r, b = d.textbbox((0, 0), ch, font=f)
    x, y = (S - (r - l)) / 2 - l, (S - (b - t)) / 2 - t
    d.text((x + 3, y + 4), ch, font=f, fill=(0, 0, 0, 170))                 # shadow
    d.text((x, y), ch, font=f, fill=(240, 205, 120, 255), stroke_width=2, stroke_fill=(90, 60, 20, 255))
    return im

os.makedirs(OUT, exist_ok=True)
for ch in string.ascii_uppercase + string.digits:
    tile(ch).save(os.path.join(OUT, f"rb_l_{ch.lower()}.png"), optimize=True)
print(len(os.listdir(OUT)), "tiles")
