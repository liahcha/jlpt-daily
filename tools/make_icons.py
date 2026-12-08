#!/usr/bin/env python3
"""PWA PNG 아이콘 생성 (표준 라이브러리만: zlib + struct, Pillow 불필요)

출력: assets/icons/icon-192.png, icon-512.png, maskable-512.png
디자인: 딥 인디고 그라데이션 + 문제집 카드 실루엣 + 제본 스파인 + 붉은 책갈피 + '日' 도형.
사용법: python3 tools/make_icons.py
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
WHITE = (255, 255, 255, 255)
SPINE = (226, 232, 240, 255)
DARK = (15, 23, 42, 255)
RED = (239, 68, 68, 255)
NAVY = (30, 58, 138, 255)
CLEAR = (0, 0, 0, 0)


def png(path, w, h, px):
    raw = b"".join(b"\x00" + bytes(c for p in px[y * w:(y + 1) * w] for c in p) for y in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def in_round_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def draw(size, maskable=False):
    px = [CLEAR] * (size * size)
    r = 0 if maskable else size * 0.22
    sc = 0.78 if maskable else 1.0
    pad_x = (size - size * sc * 0.625) / 2
    pad_y = (size - size * sc * 0.6875) / 2
    bx0, by0 = pad_x, pad_y
    bx1, by1 = size - pad_x, size - pad_y
    br = size * sc * 0.0625
    spine_x = bx0 + (bx1 - bx0) * 0.085
    # Red bookmark ribbon
    rx0, rx1 = bx0 + (bx1 - bx0) * 0.76, bx0 + (bx1 - bx0) * 0.89
    ry0, ry1 = by0, by0 + (by1 - by0) * 0.22
    rmid = (rx0 + rx1) / 2
    # '日' glyph inside book
    gw = (bx1 - spine_x) * 0.48
    gh = (by1 - by0) * 0.48
    gx0 = spine_x + ((bx1 - spine_x) - gw) / 2
    gy0 = by0 + (by1 - by0) * 0.19
    t = max(2.0, gw * 0.16)
    # Bottom pill
    px0, px1 = spine_x + ((bx1 - spine_x) - gw * 1.08) / 2, spine_x + ((bx1 - spine_x) + gw * 1.08) / 2
    py0, py1 = gy0 + gh + (by1 - by0) * 0.08, gy0 + gh + (by1 - by0) * 0.17

    for y in range(size):
        for x in range(size):
            fx, fy = x + 0.5, y + 0.5
            if not in_round_rect(fx, fy, 0, 0, size, size, r):
                continue
            u = (fx + fy) / (2 * size)
            col = (
                int(30 + u * (79 - 30)),
                int(58 + u * (70 - 58)),
                int(138 + u * (229 - 138)),
                255,
            )
            if in_round_rect(fx, fy, bx0, by0, bx1, by1, br):
                col = SPINE if fx < spine_x else WHITE
                if rx0 <= fx <= rx1 and ry0 <= fy <= ry1:
                    notch = ry1 - (ry1 - ry0) * 0.18 * (1 - abs(fx - rmid) / ((rx1 - rx0) / 2))
                    if fy <= notch:
                        col = RED
                if gx0 <= fx <= gx0 + gw and gy0 <= fy <= gy0 + gh:
                    edge = fx < gx0 + t or fx > gx0 + gw - t or fy < gy0 + t or fy > gy0 + gh - t
                    mid = abs(fy - (gy0 + gh / 2)) < t * 0.48
                    if edge or mid:
                        col = DARK
                if in_round_rect(fx, fy, px0, py0, px1, py1, (py1 - py0) / 2):
                    col = NAVY
            px[y * size + x] = col
    return px


def main():
    for name, size, mask in (("icon-192.png", 192, False), ("icon-512.png", 512, False), ("maskable-512.png", 512, True)):
        png(OUT / name, size, size, draw(size, mask))
        print("[icon]", OUT / name)


if __name__ == "__main__":
    main()
