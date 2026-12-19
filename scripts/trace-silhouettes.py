# Traces the Blender silhouette renders (scripts/silhouettes/*.png) into compact SVG paths
# and merges them into src/data/icons.json.   python3 scripts/trace-silhouettes.py
import json, pathlib
import numpy as np
from PIL import Image, ImageOps
import potrace

root = pathlib.Path(__file__).resolve().parent.parent
FLIP = {"opera"}  # rendered from below; flip so the sails rise from the podium

def trace(png, flip=False):
    im = Image.open(png).convert("L")
    if flip:
        im = ImageOps.flip(im)
    bbox = ImageOps.invert(im).getbbox()
    im = im.crop(bbox)
    w, h = im.size
    s = 470 / max(w, h)
    im = im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    canvas = Image.new("L", (512, 512), 255)
    ox, oy = (512 - im.size[0]) // 2, 512 - 21 - im.size[1]  # sit on the ground line
    canvas.paste(im, (ox, oy))
    bmp = potrace.Bitmap(np.array(canvas) >= 128)
    path = bmp.trace(turdsize=6, alphamax=1.0, opticurve=True, opttolerance=0.4)
    d = []
    for curve in path:
        sp = curve.start_point
        d.append(f"M{sp.x:.1f} {sp.y:.1f}")
        for seg in curve.segments:
            if seg.is_corner:
                d.append(f"L{seg.c.x:.1f} {seg.c.y:.1f}L{seg.end_point.x:.1f} {seg.end_point.y:.1f}")
            else:
                d.append(f"C{seg.c1.x:.1f} {seg.c1.y:.1f} {seg.c2.x:.1f} {seg.c2.y:.1f} {seg.end_point.x:.1f} {seg.end_point.y:.1f}")
        d.append("Z")
    return "".join(d)

icons_path = root / "src/data/icons.json"
icons = json.loads(icons_path.read_text())
for png in sorted((root / "scripts/silhouettes").glob("*.png")):
    name = png.stem
    d = trace(png, name in FLIP)
    icons[name] = {"body": f'<path fill="currentColor" fill-rule="evenodd" d="{d}"/>'}
    print(name, len(d))

# hand-drawn sakura: five notched petals
petal = "M0 0C-62 -48 -64 -128 -20 -170L0 -146L20 -170C64 -128 62 -48 0 0Z"
icons["sakura"] = {"body": '<g fill="currentColor" transform="translate(256 262)">' + "".join(f'<path d="{petal}" transform="rotate({a})"/>' for a in range(0, 360, 72)) + '<circle r="22" fill="#fff" opacity=".7"/></g>'}
icons_path.write_text(json.dumps(icons))
print("icons", len(icons))
