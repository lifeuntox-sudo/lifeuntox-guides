#!/usr/bin/env python3
"""Draws the Hidden Sugar Fruit Index chart: 25 fruits ranked by sugar-to-fiber ratio.

    python images/hidden-sugar-fruit-index-chart.py

Values are USDA FoodData Central SR Legacy, raw fruit, grams per 100 g (sugar, fiber).
Also prints the Markdown table rows for the guide. Output:
site/assets/guides/hidden-sugar-fruit-index-chart-1.jpg (1200 px wide). Needs Pillow.
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = os.path.join(ROOT, 'images', 'fonts')
OUT = os.path.join(ROOT, 'site', 'assets', 'guides', 'hidden-sugar-fruit-index-chart-1.jpg')

# name: (sugar g, fiber g, FoodData Central id)
FRUITS = {
    'Avocado': (0.66, 6.7, 171705), 'Raspberries': (4.42, 6.5, 167755),
    'Blackberries': (4.88, 5.3, 173946), 'Cranberries': (4.04, 3.6, 171722),
    'Strawberries': (4.89, 2.0, 167762), 'Kiwi': (8.99, 3.0, 168153),
    'Pears': (9.75, 3.1, 169118), 'Pomegranate': (13.67, 4.0, 169134),
    'Oranges': (9.35, 2.4, 169097), 'Blueberries': (9.96, 2.4, 171711),
    'Apples': (10.39, 2.4, 171688), 'Grapefruit': (6.89, 1.6, 174673),
    'Papaya': (7.82, 1.7, 169926), 'Nectarines': (7.89, 1.7, 169914),
    'Bananas': (12.23, 2.6, 173944), 'Peaches': (8.39, 1.5, 169928),
    'Mandarins': (10.58, 1.8, 169105), 'Cherries': (12.82, 2.1, 171719),
    'Pineapple': (9.85, 1.4, 169124), 'Plums': (9.92, 1.4, 169949),
    'Mango': (13.66, 1.6, 169910), 'Cantaloupe': (7.86, 0.9, 169092),
    'Honeydew': (8.12, 0.8, 169911), 'Watermelon': (6.2, 0.4, 167765),
    'Grapes': (15.48, 0.9, 174683),
}
PAPER, LINE, INK, SOFT = '#faf8f3', '#e2ded1', '#1a1a1a', '#5f5f5c'
TIERS = [(3.5, '#2d5a2d', 'Close to wild'), (7.0, '#a8871c', 'Middle ground'), (999, '#8b2c2c', 'Acts like candy')]


def font(w, s):
    w = 700 if w >= 600 else 500
    return ImageFont.truetype(os.path.join(FONTS, f'LeagueSpartan-{w}.ttf'), s)


def tier(r):
    return next(t for t in TIERS if round(r, 1) < t[0])


rows = sorted(((n, s, f, s / f, i) for n, (s, f, i) in FRUITS.items()), key=lambda x: x[3])
W, M, RH, TOP = 1200, 48, 44, 250
H = TOP + RH * len(rows) + 120
im = Image.new('RGB', (W, H), PAPER); d = ImageDraw.Draw(im)
d.text((M, 44), 'The Hidden Sugar Fruit Index', font=font(800, 54), fill='#1a4a1a')
d.text((M, 112), 'Grams of sugar for every gram of fiber, raw fruit. Lower is closer to wild.', font=font(400, 28), fill=SOFT)
x = M
for _, c, label in TIERS:
    d.rounded_rectangle((x, 168, x + 26, 194), 6, fill=c)
    d.text((x + 38, 182), label, font=font(600, 26), fill=INK, anchor='lm')
    x += 38 + d.textlength(label, font=font(600, 26)) + 44
LX, BX = M + 200, M + 230
BW = W - BX - M - 70
mx = max(r[3] for r in rows)
for k, (n, s, f, r, _) in enumerate(rows):
    y = TOP + k * RH
    if k % 2 == 0:
        d.rectangle((M - 12, y, W - M + 12, y + RH), fill='#f5f2ea')
    c = tier(r)[1]
    d.text((LX, y + RH / 2), f'{k + 1}. {n}', font=font(500, 26), fill=INK, anchor='rm')
    bw = max(6, int(BW * r / mx))
    d.rounded_rectangle((BX, y + 9, BX + bw, y + RH - 9), 8, fill=c)
    d.text((BX + bw + 12, y + RH / 2), f'{r:.1f}', font=font(700, 26), fill=c, anchor='lm')
fy = TOP + RH * len(rows) + 36
d.text((M, fy), 'Source: USDA FoodData Central (SR Legacy), per 100 g of raw fruit.', font=font(400, 22), fill=SOFT)
d.text((M, fy + 34), 'Lifeuntox  |  guides.lifeuntox.com', font=font(600, 22), fill='#1a4a1a')
im.save(OUT, quality=88, optimize=True, progressive=True)
print('saved', OUT, im.size)
for k, (n, s, f, r, i) in enumerate(rows):
    print(f'| {k + 1} | {n} |{s:.1f} | {f:.1f} | {r:.1f} | {tier(r)[2]} |')
