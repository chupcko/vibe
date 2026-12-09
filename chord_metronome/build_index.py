#!/usr/bin/env python3
"""Scan songs/*.cm and write songs/index.json with file names and titles.

The song title is the first line starting with '#'.

Run again after adding or renaming song files:
    python3 build_index.py
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SONGS_DIR = ROOT / "songs"


def read_title(path):
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if line.startswith("#"):
            return line[1:].strip() or path.stem
    return path.stem


def main():
    SONGS_DIR.mkdir(exist_ok=True)
    items = []
    for pattern in ("*.cm",):
        for path in sorted(SONGS_DIR.glob(pattern)):
            title = read_title(path) or path.stem
            items.append({"file": path.name, "title": title})
    out = SONGS_DIR / "index.json"
    out.write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(items)} song(s) to songs/index.json")


if __name__ == "__main__":
    main()
