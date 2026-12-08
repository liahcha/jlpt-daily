#!/usr/bin/env python3
"""PWA PNG 아이콘 생성 (표준 라이브러리만: zlib + struct, Pillow 불필요)

출력: assets/icons/icon-192.png, icon-512.png, maskable-512.png
디자인: 파란 라운드 사각형 + 흰색 '日' 도형 + 노란 점. maskable 은 전체 배경 + 안전영역(80%) 안에 도형.
사용법: python tools/make_icons.py
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
BLUE = (79, 124, 255, 255)
WHITE = (255, 255, 255, 255)
YELLOW = (245, 181, 68, 255)
CLEAR = (0, 0, 0, 0)


def png(path, w, h, px):
    raw = b"".join(b"\x00" + bytes(c for p in px[y * w:(y + 1) * w] for c in p) for y in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def draw(size, maskable=False):
    px = [CLEAR] * (size * size)
    r = 0 if maskable else size * 0.22
    def inside_round(x, y):
        cx = min(max(x, r), size - r)
        cy = min(max(y, r), size - r)
        return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
    scale = 0.62 if maskable else 0.78     # 글리프 영역 비율
    gw, gh = size * scale * 0.62, size * scale
    gx0, gy0 = (size - gw) / 2, (size - gh) / 2
    t = size * scale * 0.11                 # 획 두께
    dot_c, dot_r = (gx0 + gw + t * 1.2, gy0 + t * 0.2), t * 0.85
    for y in range(size):
        for x in range(size):
            fx, fy = x + 0.5, y + 0.5
            if not inside_round(fx, fy):
                continue
            col = BLUE
            inx, iny = gx0 <= fx <= gx0 + gw, gy0 <= fy <= gy0 + gh
            if inx and iny:
                edge = fx < gx0 + t or fx > gx0 + gw - t or fy < gy0 + t or fy > gy0 + gh - t
                mid = abs(fy - (gy0 + gh / 2)) < t / 2
                if edge or mid:
                    col = WHITE
            if (fx - dot_c[0]) ** 2 + (fy - dot_c[1]) ** 2 <= dot_r ** 2:
                col = YELLOW
            px[y * size + x] = col
    return px


def main():
    for name, size, mask in (("icon-192.png", 192, False), ("icon-512.png", 512, False), ("maskable-512.png", 512, True)):
        png(OUT / name, size, size, draw(size, mask))
        print("[icon]", OUT / name)


if __name__ == "__main__":
    main()
