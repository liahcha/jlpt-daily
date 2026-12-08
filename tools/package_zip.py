#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""프로젝트 전체(앱 + data 폴더 + 도구 + 문서)를 zip 으로 묶는다.

사용법:
  python tools/package_zip.py            # dist/jlpt-daily.zip 생성
  python tools/package_zip.py --no-raw   # data/raw(원본) 제외
  python tools/package_zip.py --out ../jlpt-daily.zip   # 저장 위치 지정
"""
import io
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOP = "jlpt-daily"
EXCLUDE_DIRS = {"dist", "__pycache__", ".git", ".ipynb_checkpoints", "node_modules"}
EXCLUDE_FILES = {".DS_Store", "Thumbs.db"}


def iter_files(include_raw=True):
    for p in sorted(ROOT.rglob("*")):
        rel = p.relative_to(ROOT)
        if any(part in EXCLUDE_DIRS for part in rel.parts):
            continue
        if not include_raw and rel.parts[:2] == ("data", "raw"):
            continue
        if p.is_file() and p.name not in EXCLUDE_FILES:
            yield p, rel


def build_zip_bytes(include_raw=True):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for p, rel in iter_files(include_raw):
            z.write(p, f"{TOP}/{rel.as_posix()}")
    return buf.getvalue()


def main():
    include_raw = "--no-raw" not in sys.argv
    out = ROOT / "dist" / "jlpt-daily.zip"
    if "--out" in sys.argv:  # 예: --out ../jlpt-daily.zip
        out = Path(sys.argv[sys.argv.index("--out") + 1]).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    data = build_zip_bytes(include_raw)
    out.write_bytes(data)
    n = sum(1 for _ in iter_files(include_raw))
    print(f"[zip] {out} ({len(data) / 1024 / 1024:.1f} MB, {n} files)")
    return out


if __name__ == "__main__":
    main()
