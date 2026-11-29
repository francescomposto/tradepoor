"""Build web/icon.ico from the shapes of web/icon.svg (rounded rectangles only), no extra packages.

Run: python tools/make_icon.py   (keep the shapes below in step with icon.svg)
"""
import struct
import zlib
from pathlib import Path

CREAM, INK = (0xef, 0xe9, 0xdc), (0x18, 0x20, 0x2a)
# (x, y, w, h, radius, colour) on a 256 grid, drawn in order, as in icon.svg
SHAPES = [(8, 8, 240, 240, 56, CREAM), (118, 36, 20, 184, 10, INK), (80, 80, 96, 100, 18, INK)]
SIZES = (16, 24, 32, 48, 64, 256)
SS = 4  # 4x4 samples per pixel for smooth edges


def inside(px, py, x, y, w, h, r):
    cx = min(max(px, x + r), x + w - r)  # nearest point of the inner rectangle
    cy = min(max(py, y + r), y + h - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def render(size):
    k = 256 / size
    rows = []
    for j in range(size):
        row = bytearray([0])  # PNG filter byte
        for i in range(size):
            acc = [0, 0, 0, 0]  # premultiplied r, g, b and coverage
            for sj in range(SS):
                for si in range(SS):
                    px, py = (i + (si + .5) / SS) * k, (j + (sj + .5) / SS) * k
                    col = None
                    for x, y, w, h, r, c in SHAPES:
                        if inside(px, py, x, y, w, h, r):
                            col = c
                    if col:
                        acc = [acc[0] + col[0], acc[1] + col[1], acc[2] + col[2], acc[3] + 1]
            n = acc[3]
            row += bytes([round(acc[0] / n), round(acc[1] / n), round(acc[2] / n)] if n else [0, 0, 0])
            row.append(round(255 * n / SS ** 2))
        rows.append(bytes(row))
    return png(size, b"".join(rows))


def png(size, raw):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def ico(images):
    out, off = [struct.pack("<HHH", 0, 1, len(images))], 6 + 16 * len(images)
    for size, data in images:
        out.append(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), off))
        off += len(data)
    return b"".join(out + [d for _, d in images])


if __name__ == "__main__":
    images = [(s, render(s)) for s in SIZES]
    dest = Path(__file__).parent.parent / "web" / "icon.ico"
    dest.write_bytes(ico(images))
    assert dest.read_bytes()[:4] == b"\0\0\1\0" and len(images) == len(SIZES)
    print("ok", dest, dest.stat().st_size, "bytes")
