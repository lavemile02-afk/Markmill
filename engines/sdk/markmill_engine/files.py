"""File helpers shared by the engines. Standard library only."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path


def write_text(target: Path, text: str) -> None:
    """Never a half-written file: written beside, then renamed. LF, as in Obsidian notes."""
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, target)


def write_json(target: Path, value: object) -> None:
    write_text(target, json.dumps(value, ensure_ascii=False))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 22), b""):
            h.update(block)
    return h.hexdigest()
