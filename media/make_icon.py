"""Draws icon.png. Run once: python make_icon.py"""
from PIL import Image, ImageDraw
S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=96, fill=(17, 110, 104))
d.line([(196, 150), (92, 256), (196, 362)], fill=(255, 255, 255), width=42, joint="curve")
d.line([(316, 150), (420, 256), (316, 362)], fill=(255, 255, 255), width=42, joint="curve")
d.rounded_rectangle([206, 226, 306, 286], radius=16, fill=(255, 211, 60))
img.resize((256, 256), Image.LANCZOS).save("icon.png")
