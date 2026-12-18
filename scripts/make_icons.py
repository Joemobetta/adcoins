#!/usr/bin/env python3
"""Generate AdCoins PWA icons (pure Python, no dependencies).

Flat gold coin with a play triangle on a deep navy rounded square.
Run: python3 scripts/make_icons.py
"""
import math
import os
import struct
import zlib

OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "icons"))

NAVY = (15, 23, 42)
GOLD = (245, 179, 1)
GOLD_LIGHT = (255, 211, 77)
GOLD_DARK = (180, 120, 0)


def png_bytes(width, height, pixels):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + bytes(row) for row in pixels)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def render(size, maskable=False, rounded=True):
    ss = 2
    w = size * ss
    coin_r = w * (0.33 if maskable else 0.38)
    radius = 0 if maskable else w * 0.22
    tri_half_h = coin_r * 0.40
    tri_left = -coin_r * 0.26
    tri_right = coin_r * 0.46

    pixels = []
    for y in range(size):
        row = []
        for x in range(size):
            r_acc = g_acc = b_acc = 0
            for sy in range(ss):
                for sx in range(ss):
                    px = x * ss + sx + 0.5 - w / 2.0
                    py = y * ss + sy + 0.5 - w / 2.0
                    if not maskable:
                        dx = max(abs(px) - (w / 2.0 - radius), 0)
                        dy = max(abs(py) - (w / 2.0 - radius), 0)
                        inside_bg = (dx * dx + dy * dy) <= radius * radius
                    else:
                        inside_bg = True
                    if not inside_bg:
                        continue
                    d = math.hypot(px, py)
                    col = NAVY
                    if d <= coin_r:
                        if d > coin_r * 0.90:
                            col = GOLD_DARK
                        elif d > coin_r * 0.84:
                            col = GOLD_LIGHT
                        else:
                            col = GOLD
                        if tri_left <= px <= tri_right:
                            half = tri_half_h * (tri_right - px) / (tri_right - tri_left)
                            if abs(py) <= half:
                                col = NAVY
                    r_acc += col[0]
                    g_acc += col[1]
                    b_acc += col[2]
            n = ss * ss
            row.extend([r_acc // n, g_acc // n, b_acc // n])
        pixels.append(row)
    return png_bytes(size, size, pixels)


def main():
    os.makedirs(OUT, exist_ok=True)
    targets = [
        ("icon-192.png", 192, False, True),
        ("icon-512.png", 512, False, True),
        ("icon-maskable-512.png", 512, True, False),
        ("apple-touch-icon.png", 180, True, False),
        ("favicon-32.png", 32, False, True),
    ]
    for name, size, maskable, rounded in targets:
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(render(size, maskable=maskable, rounded=rounded))
        print("wrote", name, os.path.getsize(os.path.join(OUT, name)), "bytes")


if __name__ == "__main__":
    main()
