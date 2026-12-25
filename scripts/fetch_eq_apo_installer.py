"""Ensure official verified Equalizer APO x64 installer is staged for bundling inside AuraTune Studio."""
from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

EQ_APO_VERSION = "1.4.2"
EQ_APO_FILENAME = f"EqualizerAPO-x64-{EQ_APO_VERSION}.exe"
EQ_APO_SHA256 = "7403BE7427BBE1936A40DDED082829B6E217FC4F5990FEE5CBA501F0AE055AFA"
EQ_APO_URL = f"https://downloads.sourceforge.net/project/equalizerapo/{EQ_APO_VERSION}/{EQ_APO_FILENAME}"

ROOT = Path(__file__).resolve().parents[1]
TARGET_PATH = ROOT / "assets" / "installers" / EQ_APO_FILENAME


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def ensure_installer() -> Path:
    TARGET_PATH.parent.mkdir(parents=True, exist_ok=True)

    if TARGET_PATH.exists():
        digest = sha256_file(TARGET_PATH)
        if digest == EQ_APO_SHA256:
            size_mb = TARGET_PATH.stat().st_size / (1024 * 1024)
            print(f"[OK] Verified bundled installer already staged: {TARGET_PATH} ({size_mb:.2f} MB)")
            return TARGET_PATH
        print(f"[WARN] Staged file checksum mismatch ({digest}), re-downloading...", file=sys.stderr)
        TARGET_PATH.unlink(missing_ok=True)

    tmp_path = TARGET_PATH.with_suffix(".exe.tmp")
    print(f"[INFO] Downloading official {EQ_APO_FILENAME} from SourceForge...")
    downloaded = False

    if shutil.which("curl") or shutil.which("curl.exe"):
        curl_bin = shutil.which("curl.exe") or shutil.which("curl") or "curl"
        res = subprocess.run(
            [curl_bin, "-fL", "--retry", "3", "--connect-timeout", "20", "-o", str(tmp_path), EQ_APO_URL],
            check=False,
        )
        downloaded = res.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 1_000_000

    if not downloaded:
        req = urllib.request.Request(EQ_APO_URL, headers={"User-Agent": "curl/8.0"})
        with urllib.request.urlopen(req, timeout=60) as resp, tmp_path.open("wb") as out:
            shutil.copyfileobj(resp, out)

    digest = sha256_file(tmp_path)
    if digest != EQ_APO_SHA256:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"SHA-256 verification failed for {EQ_APO_FILENAME}: got {digest}, expected {EQ_APO_SHA256}")

    tmp_path.replace(TARGET_PATH)
    size_mb = TARGET_PATH.stat().st_size / (1024 * 1024)
    print(f"[OK] Downloaded & SHA-256 verified: {TARGET_PATH} ({size_mb:.2f} MB)")
    return TARGET_PATH


if __name__ == "__main__":
    ensure_installer()
