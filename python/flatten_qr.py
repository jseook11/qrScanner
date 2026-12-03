#!/usr/bin/env python3
"""사진으로 찍힌(기울어진) QR 코드를 정면으로 펴서 깔끔한 PNG로 다시 만들어 준다.

동작 방식
1. zxing-cpp 로 QR의 4개 코너(또는 3개 파인더 패턴)를 정밀 검출
2. 코너 4점 -> 정사각형 호모그래피로 원근 왜곡 제거
3. 버전(모듈 수)을 후보별로 시도해 각 모듈 중심을 샘플링 -> 0/1 행렬 복원
4. 복원된 행렬을 다시 렌더링하고 디코드가 원문과 일치하는지 검증

의존성:
    pip install opencv-python-headless numpy zxing-cpp

사용법:
    python3 flatten_qr.py IMG_0016.HEIC
    python3 flatten_qr.py photo.jpg -o out.png --scale 24 --binary
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
import zxingcpp


def load_image(path: Path) -> np.ndarray:
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img is not None:
        return img
    # HEIC/HEIF: macOS sips 로 임시 PNG 변환
    if path.suffix.lower() in {".heic", ".heif"}:
        with tempfile.TemporaryDirectory() as tmp:
            png = Path(tmp) / "converted.png"
            subprocess.run(
                ["sips", "-s", "format", "png", str(path), "--out", str(png)],
                check=True,
                capture_output=True,
            )
            img = cv2.imread(str(png), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"이미지를 읽을 수 없음: {path}")
    return img


def find_corners(img: np.ndarray) -> tuple[np.ndarray, str]:
    results = zxingcpp.read_barcodes(img)
    results = [r for r in results if r.position is not None]
    if not results:
        raise SystemExit("QR을 찾지 못했습니다.")
    r = max(results, key=lambda x: x.text and len(x.text))
    p = r.position
    corners = np.float32(
        [
            [p.top_left.x, p.top_left.y],
            [p.top_right.x, p.top_right.y],
            [p.bottom_right.x, p.bottom_right.y],
            [p.bottom_left.x, p.bottom_left.y],
        ]
    )
    return corners, r.text


def sample_modules(gray: np.ndarray, corners: np.ndarray, n: int, s: int = 24) -> np.ndarray:
    dst = np.float32([[0, 0], [n * s, 0], [n * s, n * s], [0, n * s]])
    m = cv2.getPerspectiveTransform(corners, dst)
    warped = cv2.warpPerspective(gray, m, (n * s, n * s), flags=cv2.INTER_CUBIC)
    mat = np.zeros((n, n), np.uint8)
    quarter = max(2, s // 4)
    for row in range(n):
        for col in range(n):
            cy, cx = int((row + 0.5) * s), int((col + 0.5) * s)
            patch = warped[cy - quarter : cy + quarter, cx - quarter : cx + quarter]
            mat[row, col] = 0 if np.median(patch) > 110 else 1
    return mat


def render(mat: np.ndarray, scale: int, quiet: int = 4) -> np.ndarray:
    n = mat.shape[0]
    size = (n + 2 * quiet) * scale
    canvas = np.full((size, size), 255, np.uint8)
    for row in range(n):
        for col in range(n):
            if mat[row, col]:
                y, x = (row + quiet) * scale, (col + quiet) * scale
                canvas[y : y + scale, x : x + scale] = 0
    return canvas


def flatten(img: np.ndarray, scale: int = 20) -> tuple[np.ndarray, str, int]:
    corners, text = find_corners(img)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)

    detector = cv2.QRCodeDetector()
    for n in range(21, 178, 4):
        mat = sample_modules(gray, corners, n)
        canvas = render(mat, 10)
        decoded, _, _ = detector.detectAndDecode(canvas)
        if decoded == text:
            return render(mat, scale), text, n
    raise SystemExit("모듈 그리드 복원 실패 (디코드 검증 불일치)")


def main() -> None:
    ap = argparse.ArgumentParser(description="기울어진 QR 사진을 정면으로 펴서 재생성")
    ap.add_argument("input", type=Path)
    ap.add_argument("-o", "--out", type=Path, default=None)
    ap.add_argument("--scale", type=int, default=20, help="모듈당 픽셀 (기본 20)")
    ap.add_argument("--binary", action="store_true", help="순수 흑백(2색)으로 저장")
    args = ap.parse_args()

    img = load_image(args.input)
    flat, text, version_modules = flatten(img, args.scale)

    out = args.out or args.input.with_name(args.input.stem + "_qr_flat.png")
    if args.binary:
        flat = ((flat > 127) * 255).astype(np.uint8)
    cv2.imwrite(str(out), flat)
    out.with_suffix(".txt").write_text(text + "\n", encoding="utf-8")

    print(f"모듈: {version_modules}x{version_modules} (버전 {(version_modules - 17) // 4})")
    print(f"payload({len(text)} chars): {text}")
    print(f"저장: {out}")


if __name__ == "__main__":
    sys.exit(main())
