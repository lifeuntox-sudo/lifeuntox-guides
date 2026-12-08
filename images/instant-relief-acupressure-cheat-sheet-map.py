import sys, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
ROOT = sys.argv[1]
G = os.path.join(ROOT, 'site', 'assets', 'guides')
F = os.path.join(ROOT, 'images', 'fonts')
def font(w, s): return ImageFont.truetype(os.path.join(F, f'LeagueSpartan-{w}.ttf'), s)
PAPER, FOREST, SAGE, INK, SOFT, RED, LINE = '#faf8f3', '#1a4a1a', '#dde6d6', '#1a1a1a', '#5f5f5c', '#8b2c2c', '#e2ded1'
W, H = 1200, 1600
S = 2  # supersample
img = Image.new('RGB', (W * S, H * S), PAPER)
d = ImageDraw.Draw(img)

# ---- figure silhouette (back view) on a mask, coordinates in 1x space ----
ox, oy = 30, 190
def P(x, y): return ((x + ox) * S, (y + oy) * S)
mask = Image.new('L', img.size, 0); m = ImageDraw.Draw(mask)
def ell(cx, cy, rx, ry): m.ellipse([P(cx - rx, cy - ry), P(cx + rx, cy + ry)], fill=255)
def poly(pts): m.polygon([P(*p) for p in pts], fill=255)
def limb(pts, w):
    m.line([P(*p) for p in pts], fill=255, width=w * S, joint='curve')
    for x, y in (pts[0], pts[-1]): ell(x, y, w / 2, w / 2)
ell(300, 110, 58, 72)                                   # head
poly([(268, 160), (332, 160), (338, 225), (262, 225)])  # neck
poly([(205, 215), (395, 215), (440, 245), (432, 360), (392, 470), (408, 600), (192, 600), (208, 470), (168, 360), (160, 245)])
ell(185, 255, 45, 45); ell(415, 255, 45, 45)            # shoulders
limb([(172, 270), (140, 440), (120, 610)], 54); limb([(428, 270), (460, 440), (480, 610)], 54)
ell(117, 650, 30, 46); ell(483, 650, 30, 46)            # hands
poly([(192, 580), (298, 580), (292, 860), (280, 1150), (222, 1150), (206, 860)])
poly([(302, 580), (408, 580), (394, 860), (378, 1150), (320, 1150), (308, 860)])
ell(251, 1160, 38, 22); ell(349, 1160, 38, 22)          # heels
fill = Image.new('RGB', img.size, SAGE)
img.paste(fill, (0, 0), mask)
edge = ImageChops.subtract(mask.filter(ImageFilter.MaxFilter(11)), mask)
img.paste(Image.new('RGB', img.size, FOREST), (0, 0), edge)
# soft interior lines: spine, knee creases
d.line([P(300, 235), P(300, 560)], fill='#b9c9b2', width=3 * S)
for cx in (250, 350): d.line([P(cx - 22, 860), P(cx + 22, 860)], fill=FOREST, width=2 * S)

def dot(x, y, n, r=22):
    x, y = x * S, y * S
    d.ellipse([x - (r + 5) * S, y - (r + 5) * S, x + (r + 5) * S, y + (r + 5) * S], fill=PAPER)
    d.ellipse([x - r * S, y - r * S, x + r * S, y + r * S], fill=RED)
    d.text((x, y + 2 * S), str(n), font=font('700', 26 * S), fill='white', anchor='mm')

# body points (one side shown; press both sides)
body_pts = [(2, 272, 168), (3, 222, 222), (5, 232, 565), (4, 250, 858)]
for n, x, y in body_pts: dot(x + ox, y + oy, n)
d.text((330 * S, 1412 * S), 'Back of the body', font=font('500', 26 * S), fill=SOFT, anchor='mm')

# ---- insets: hand and foot ----
def inset(path, crop, pts, box, label):
    im = Image.open(path).convert('RGB').crop(crop)
    im = Image.eval(im, lambda v: v)
    px_ = im.load()
    for yy in range(im.height):
        for xx in range(im.width):
            r,g,b = px_[xx,yy]
            if r > 232 and g > 232 and b > 220: px_[xx,yy] = (250,248,243)
    bw, bh = box[2] - box[0], box[3] - box[1]
    sc = min(bw / im.width, bh / im.height)
    im = im.resize((int(im.width * sc * S), int(im.height * sc * S)), Image.LANCZOS)
    px = box[0] * S + (bw * S - im.width) // 2; py = box[1] * S
    img.paste(im, (px, py))
    for n, x, y in pts: dot((px / S) + (x - crop[0]) * sc, (py / S) + (y - crop[1]) * sc, n, 20)
    d.text(((box[0] + box[2]) / 2 * S, (box[3] + 26) * S), label, font=font('500', 26 * S), fill=SOFT, anchor='mm')
inset(os.path.join(G, 'instant-relief-acupressure-cheat-sheet-maphand-1.jpg'), (395, 250, 805, 935),
      [(1, 553, 648)], (640, 860, 880, 1360), 'Back of the hand')
inset(os.path.join(G, 'instant-relief-acupressure-cheat-sheet-map-foot-1.jpg'), (395, 130, 805, 1065),
      [(6, 524, 224), (7, 537, 455)], (910, 860, 1150, 1360), 'Top of the foot')

# ---- header ----
d.text((60 * S, 62 * S), 'The Instant Relief Acupressure Map', font=font('700', 54 * S), fill=FOREST, anchor='ls')
d.text((60 * S, 112 * S), '7 points for back pain, headaches, a stiff neck and sciatica', font=font('500', 30 * S), fill=SOFT, anchor='ls')
d.line([60 * S, 146 * S, 1140 * S, 146 * S], fill=LINE, width=2 * S)

# ---- legend ----
legend = [(1, 'LI4', 'Web of the hand', 'Tension headache'),
          (2, 'GB20', 'Hollows under the skull', 'Headache, stiff neck'),
          (3, 'GB21', 'Top of the shoulder', 'Stiff neck'),
          (4, 'BL40', 'Crease behind the knee', 'Lower back pain'),
          (5, 'GB30', 'Side of the buttock', 'Sciatica'),
          (6, 'Liver 1', 'Corner of the big toenail', 'Starting point'),
          (7, 'Liver 3', 'Groove on top of the foot', 'Tension headache')]
y = 205
for n, code, where, pain in legend:
    dot(670, y + 8, n, 20)
    d.text((708 * S, y * S), code, font=font('700', 30 * S), fill=INK, anchor='ls')
    d.text((708 * S + d.textlength(code + '  ', font=font('700', 30 * S)), y * S), pain, font=font('500', 24 * S), fill=FOREST, anchor='ls')
    d.text((708 * S, (y + 32) * S), where, font=font('500', 24 * S), fill=SOFT, anchor='ls')
    y += 88

# ---- footer ----
d.rectangle([0, 1440 * S, W * S, H * S], fill=FOREST)
d.text((W / 2 * S, 1495 * S), 'Press 30 seconds  |  both sides  |  up to 5 times a day  |  firm, never painful',
       font=font('500', 28 * S), fill='white', anchor='mm')
d.text((W / 2 * S, 1545 * S), 'Skip points 1 and 3 if pregnant. Education, not medical advice.  guides.lifeuntox.com',
       font=font('500', 22 * S), fill='#cfe0c6', anchor='mm')

out = img.resize((W, H), Image.LANCZOS)
out.save(os.path.join(G, 'instant-relief-acupressure-cheat-sheet-map-1.jpg'), quality=88, optimize=True, progressive=True)
print('ok')
