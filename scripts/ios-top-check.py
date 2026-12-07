#!/usr/bin/env python3
"""Fail when the top of the app's screenshot is a black strip: the status bar area must show the
page's own header colour (Dec 7 2026: the safe area was counted twice, leaving a black strip and an
empty band above the header). Usage: ios-top-check.py <screenshot.png>"""
import sys
from PIL import Image

img = Image.open(sys.argv[1]).convert('RGB')
w, h = img.size
bad = []
for frac in (0.01, 0.03):  # inside the status bar on every iPhone
    y = int(h * frac)
    for x in (int(w * 0.1), int(w * 0.5), int(w * 0.9)):
        r, g, b = img.getpixel((x, y))
        if max(r, g, b) < 12:
            bad.append((x, y, (r, g, b)))
if len(bad) >= 5:
    print(f"::error::The status bar area is black {bad}: the page isn't drawn under it (contentInset).")
    sys.exit(1)
print('Top of the screen is the page, not an empty strip.')
