"""Build multi-resolution Windows .ico (16..256px) from assets/cresteq_icon.png (zero Pillow dependency).

Reads the master 512x512 transparent RGBA PNG (`assets/cresteq_icon.png`) using stdlib zlib/struct + numpy,
downsamples with premultiplied-alpha anti-aliased resampling, and writes `assets/cresteq.ico` plus
`frontend/public/favicon.ico`.
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

import numpy as np


def _paeth(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> np.ndarray:
    p = a + b - c
    pa = np.abs(p - a)
    pb = np.abs(p - b)
    pc = np.abs(p - c)
    return np.where((pa <= pb) & (pa <= pc), a, np.where(pb <= pc, b, c))


def _decode_rgba_png(path: Path) -> np.ndarray:
    """Minimal spec-compliant 8-bit RGBA PNG decoder (supports all 5 scanline filters)."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Not a PNG file: {path}")

    pos = 8
    width = height = 0
    idat_parts: list[bytes] = []
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        tag = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
            if bit_depth != 8 or color_type != 6 or interlace != 0:
                raise ValueError(f"Expected non-interlaced 8-bit RGBA PNG, got depth={bit_depth}, type={color_type}")
        elif tag == b"IDAT":
            idat_parts.append(chunk)
        elif tag == b"IEND":
            break

    raw = zlib.decompress(b"".join(idat_parts))
    stride = width * 4
    out = np.zeros((height, stride), dtype=np.uint8)
    bpp = 4

    for y in range(height):
        off = y * (stride + 1)
        filt = raw[off]
        row = np.frombuffer(raw, dtype=np.uint8, count=stride, offset=off + 1).astype(np.int16)
        prev = out[y - 1].astype(np.int16) if y > 0 else np.zeros(stride, dtype=np.int16)

        if filt == 0:
            recon = row
        elif filt == 1:
            recon = row.copy()
            for i in range(bpp, stride):
                recon[i] = (recon[i] + recon[i - bpp]) & 0xFF
        elif filt == 2:
            recon = (row + prev) & 0xFF
        elif filt == 3:
            recon = row.copy()
            for i in range(stride):
                left = recon[i - bpp] if i >= bpp else 0
                recon[i] = (recon[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif filt == 4:
            recon = row.copy()
            for i in range(stride):
                a = recon[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                recon[i] = (recon[i] + pr) & 0xFF
        else:
            raise ValueError(f"Unsupported PNG filter type: {filt}")
        out[y] = (recon & 0xFF).astype(np.uint8)

    return out.reshape((height, width, 4))


def _encode_rgba_png(rgba: np.ndarray) -> bytes:
    h, w, _ = rgba.shape
    raw = np.empty((h, w * 4 + 1), dtype=np.uint8)
    raw[:, 0] = 0
    raw[:, 1:] = rgba.reshape(h, w * 4)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw.tobytes(), 9))
        + chunk(b"IEND", b"")
    )


def _resize_rgba(src: np.ndarray, target: int) -> np.ndarray:
    """Premultiplied-alpha separable Lanczos-3 downsampler (crisp edges, zero fringe)."""
    h, w, _ = src.shape
    if h == target and w == target:
        return src.copy()

    # Work in premultiplied float32 space so transparent edge pixels never bleed dark color
    f = src.astype(np.float32) / 255.0
    a = f[..., 3:4]
    premul = np.concatenate([f[..., :3] * a, a], axis=-1)

    def _resample_axis0(img: np.ndarray, dst_n: int) -> np.ndarray:
        src_n = img.shape[0]
        scale = src_n / float(dst_n)
        radius = 3.0 * max(1.0, scale)
        centers = (np.arange(dst_n, dtype=np.float32) + 0.5) * scale - 0.5
        idx = np.arange(src_n, dtype=np.float32)[None, :]
        dx = (idx - centers[:, None]) / max(1.0, scale)
        abs_dx = np.abs(dx)
        w_mat = np.where(abs_dx < 3.0, np.sinc(dx) * np.sinc(dx / 3.0), 0.0).astype(np.float32)
        w_sum = np.maximum(w_mat.sum(axis=1, keepdims=True), 1e-8)
        w_mat /= w_sum
        return np.tensordot(w_mat, img, axes=([1], [0]))

    tmp = _resample_axis0(premul, target)
    tmp = np.transpose(tmp, (1, 0, 2))
    out_p = _resample_axis0(tmp, target)
    out_p = np.transpose(out_p, (1, 0, 2))

    out_a = np.clip(out_p[..., 3:4], 0.0, 1.0)
    safe_a = np.where(out_a > 1e-4, out_a, 1.0)
    out_rgb = np.where(out_a > 1e-4, np.clip(out_p[..., :3] / safe_a, 0.0, 1.0), 0.0)
    out = np.concatenate([out_rgb, out_a], axis=-1)
    return np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)


def _pack_ico(pngs: list[tuple[int, bytes]]) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(pngs))
    entries = bytearray()
    offset = 6 + 16 * len(pngs)
    for size, payload in pngs:
        dim = 0 if size == 256 else size
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(payload), offset))
        offset += len(payload)
    return header + bytes(entries) + b"".join(p for _, p in pngs)


def build_icons(root: Path) -> None:
    master_png = root / "assets" / "cresteq_icon.png"
    if not master_png.is_file():
        raise FileNotFoundError(f"Master icon PNG not found: {master_png}")

    src = _decode_rgba_png(master_png)
    sizes = [16, 32, 48, 64, 128, 256]
    pngs = [(s, _encode_rgba_png(_resize_rgba(src, s))) for s in sizes]

    ico_path = root / "assets" / "cresteq.ico"
    ico_path.write_bytes(_pack_ico(pngs))
    print(f"Generated icon: {ico_path} ({ico_path.stat().st_size} bytes)")

    # Write crisp favicon.ico (16/32/48px) for browser/WebView tabs
    pub_dir = root / "frontend" / "public"
    pub_dir.mkdir(parents=True, exist_ok=True)
    fav_path = pub_dir / "favicon.ico"
    fav_path.write_bytes(_pack_ico([item for item in pngs if item[0] in (16, 32, 48)]))
    print(f"Generated favicon: {fav_path} ({fav_path.stat().st_size} bytes)")


if __name__ == "__main__":
    build_icons(Path(__file__).resolve().parents[1])
