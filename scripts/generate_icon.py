"""Generate a crisp multi-resolution Windows .ico icon for AuraTune Studio (zero external deps)."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _encode_png(width: int, height: int, rgba: bytearray) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def _render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    cx = (size - 1) * 0.5
    cy = (size - 1) * 0.5
    r_outer = size * 0.46

    for y in range(size):
        for x in range(size):
            nx = (x - cx) / r_outer
            ny = (y - cy) / r_outer
            dist = math.hypot(nx, ny)

            # Rounded squircle/circle anodized chassis badge
            squircle = (abs(nx) ** 4.2 + abs(ny) ** 4.2) ** (1.0 / 4.2)
            if squircle > 1.03:
                continue

            alpha = 255 if squircle < 0.97 else int(max(0.0, min(1.0, (1.03 - squircle) / 0.06)) * 255)
            # Obsidian machined metal gradient background
            bg_glow = max(0.0, 1.0 - dist * 0.9)
            r = int(12 + 18 * bg_glow)
            g = int(16 + 22 * bg_glow)
            b = int(24 + 32 * bg_glow)

            # Gold outer chamfer ring
            if 0.87 <= squircle <= 0.97:
                t = 1.0 - abs(squircle - 0.92) / 0.05
                r = int(r * (1 - t) + 245 * t)
                g = int(g * (1 - t) + 184 * t)
                b = int(b * (1 - t) + 81 * t)

            # Headphone arch (upper semicircle centered slightly above center)
            arch_r = math.hypot(nx, ny + 0.04)
            in_arch = (0.48 <= arch_r <= 0.62) and (ny <= 0.14)
            # Left & Right earcups
            in_left_cup = (-0.64 <= nx <= -0.44) and (0.04 <= ny <= 0.46)
            in_right_cup = (0.44 <= nx <= 0.64) and (0.04 <= ny <= 0.46)

            if in_arch or in_left_cup or in_right_cup:
                r, g, b = 245, 184, 81  # Champagne gold

            # Center luminous acoustic cyan EQ wave
            if -0.36 <= nx <= 0.36:
                wave_y = 0.14 - 0.24 * math.exp(-((nx * 3.1) ** 2)) * math.cos(nx * 9.0)
                d_wave = abs(ny - wave_y)
                if d_wave < 0.065:
                    w = 1.0 - d_wave / 0.065
                    r = int(r * (1 - w) + 56 * w)
                    g = int(g * (1 - w) + 217 * w)
                    b = int(b * (1 - w) + 245 * w)

            idx = (y * size + x) * 4
            buf[idx] = min(255, max(0, r))
            buf[idx + 1] = min(255, max(0, g))
            buf[idx + 2] = min(255, max(0, b))
            buf[idx + 3] = alpha

    return _encode_png(size, size, buf)


def build_ico(out_path: Path) -> None:
    sizes = [16, 32, 48, 64, 128, 256]
    pngs = [_render_icon(s) for s in sizes]

    header = struct.pack("<HHH", 0, 1, len(sizes))
    entries = bytearray()
    offset = 6 + 16 * len(sizes)
    for s, data in zip(sizes, pngs):
        dim = 0 if s == 256 else s
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        offset += len(data)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(header + bytes(entries) + b"".join(pngs))
    print(f"Generated icon: {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    build_ico(root / "assets" / "auratune.ico")
