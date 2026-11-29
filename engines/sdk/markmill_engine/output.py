"""Output helpers shared by the engines: safe, unique note names; frontmatter.

Rules:
- a note never overwrites an existing file: "<name> (2).md", "(3)"…, since
  the user may have edited the earlier note; a file or folder named like any
  output of the note (its pictures folder, its subtitles, "<name>" alone)
  takes the next "(n)" too, for the note, its pictures folder and pictures;
- characters that break Obsidian links (# ^ [ ] |) or Windows paths are
  replaced in the note's name;
- names reserved by Windows (CON, NUL, COM1…) get a trailing "-";
- the name is shortened so that the longest path Markmill writes for it
  (a picture in "<name> (n) images") stays under Windows' 260-character
  limit, which still applies when long paths are not enabled;
- frontmatter values are written as quoted YAML strings when needed.
"""

from __future__ import annotations

import re
from pathlib import Path

_BAD = re.compile(r'[#^\[\]|<>:"/\\?*\x00-\x1f]')
_RESERVED = re.compile(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])$")
MAX_PATH = 259
# The longest picture name: "<note name, 40 characters at most> page0001-hq-12.png".
LONGEST_TAIL = len(" (99) images") + 1 + 72


def safe_stem(stem: str) -> str:
    """The note name for a source file name: no character that breaks a link or a path."""
    name = _BAD.sub("-", stem).strip(" .")
    if _RESERVED.match(name):
        name += "-"
    return name or "note"


def fit_stem(out_dir: Path, stem: str) -> str:
    """Shorten stem so that out_dir/<stem> (n) images/<picture> fits in MAX_PATH."""
    room = MAX_PATH - len(str(out_dir)) - 1 - LONGEST_TAIL
    if len(stem) <= room:
        return stem
    return stem[: max(room, 16)].rstrip(" .") or "note"


# Names Markmill writes for one note: the note, its
# subtitles, its pictures folder, and an entry named exactly like the note
# (a folder "<name>", a file without extension). Any of them already present,
# file or folder, makes the next "(n)" taken for all of them.
OUTPUT_TAILS = ("", ".md", ".srt", ".vtt", " images")


def _taken(folder: Path | None, names: list[str]) -> bool:
    """One of these names exists in folder, file or folder, whatever the case
    (Windows and macOS ignore it: "Brown.md" and "brown.md" are one file)."""
    if folder is None or not folder.is_dir():
        return False
    try:
        present = {entry.name.casefold() for entry in folder.iterdir()}
    except OSError:
        return any((folder / n).exists() for n in names)
    return any(n.casefold() in present for n in names)


def unique_target(out_dir: Path, stem: str, suffix: str = ".md", also: Path | None = None) -> Path:
    """out_dir/<stem><suffix>, or "<stem> (2)<suffix>"… if that name is taken.

    Taken: a file or folder, in out_dir, named like one of the outputs of a
    note (OUTPUT_TAILS: "<stem>", "<stem>.md", "<stem>.srt", "<stem>.vtt",
    "<stem> images"), whatever the case. Files of
    another type with the same stem (the source "<stem>.pdf" itself, often in
    the same folder) do not count.
    `also`: a second folder where these names must be free too (the pictures
    folder, when it is not the notes folder): a name taken there is never
    reused, so that note, pictures folder and pictures share one name.
    """
    stem = fit_stem(out_dir, safe_stem(stem))
    tails = list(dict.fromkeys((suffix, *OUTPUT_TAILS)))
    n = 1
    while True:
        name = stem if n == 1 else f"{stem} ({n})"
        names = [f"{name}{t}" for t in tails]
        if not _taken(out_dir, names) and not (also and also != out_dir and _taken(also, names)):
            return out_dir / f"{name}{suffix}"
        n += 1


def yaml_value(value: object) -> str:
    """A scalar as YAML: numbers and simple words as is, anything else quoted."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    text = str(value)
    if re.fullmatch(r"[A-Za-z0-9_.-]+", text) and text.lower() not in {"yes", "no", "true", "false", "null", "on", "off"}:
        return text
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def frontmatter(fields: dict[str, object], tags: list[str]) -> str:
    """A YAML frontmatter block (empty values skipped), ending with a blank line."""
    lines = ["---"]
    for key, value in fields.items():
        if value is None or value == "":
            continue
        lines.append(f"{key}: {yaml_value(value)}")
    lines.append(f"tags: [{', '.join(tags)}]")
    lines += ["---", ""]
    return "\n".join(lines) + "\n"


# Frontmatter profiles (app/src/shared/frontmatter.ts renders the same way for
# the Settings preview; engines/tests/frontmatter_vectors.json checks both).
# A profile is an ordered list of {key, value}; a value is a template of text
# and variables. Without a profile (or Minimal), `frontmatter` above is used.
PROFILE_VARIABLES = ("title", "source", "date", "engine", "pages", "duration", "language", "tags")
_PROFILE_KEY = re.compile(r"\w[\w .-]*")


def profile_error(properties: object) -> str | None:
    """Why a list of properties cannot be written, or None."""
    if not isinstance(properties, list) or len(properties) > 40:
        return "A profile has at most 40 properties."
    seen: set[str] = set()
    for p in properties:
        key, value = (p.get("key"), p.get("value")) if isinstance(p, dict) else (None, None)
        if not isinstance(key, str) or not isinstance(value, str):
            return "A property needs a key and a value."
        if len(key) > 64 or not _PROFILE_KEY.fullmatch(key) or key != key.strip():
            return f"The key {key!r} is empty or has characters YAML cannot take as a key."
        if key in seen:
            return f"The key {key!r} appears twice."
        seen.add(key)
        if len(value) > 500 or re.search(r"[\x00-\x1f]", value):
            return f"The value of {key!r} is too long or has a line break."
    return None


def _profile_value(template: str, values: dict[str, object]) -> str:
    if template == "{tags}":
        return "[" + ", ".join(values["tags"]) + "]"  # type: ignore[arg-type]
    def text(m: re.Match) -> str:
        v = values.get(m.group(1))
        if v is None:
            return m.group(0) if m.group(1) not in PROFILE_VARIABLES else ""
        return ", ".join(v) if isinstance(v, list) else str(v)
    out = " ".join(_VARIABLE.sub(text, template).split())
    return yaml_value(out) if out else ""


def profile_frontmatter(properties: list[dict], fields: dict[str, object], tags: list[str]) -> str:
    """A frontmatter block from a profile: a property without a value keeps its key."""
    values: dict[str, object] = {k: fields.get(k) for k in ("title", "source", "engine", "pages", "duration", "language")}
    values["date"] = fields.get("converted") or fields.get("transcribed")
    values["tags"] = tags
    lines = ["---"]
    for p in properties:
        value = _profile_value(p["value"], values)
        lines.append(f"{p['key']}: {value}" if value else f"{p['key']}:")
    lines += ["---", ""]
    return "\n".join(lines) + "\n"


def render_frontmatter(options: dict, fields: dict[str, object], tags: list[str], warnings: list[str]) -> str:
    """The note's frontmatter as the job's options ask: none, the profile, or
    (no profile, or one that cannot be used: a warning for the report) Minimal."""
    if not options.get("frontmatter", True):
        return ""
    profile = options.get("frontmatter_profile")
    if profile is None:
        return frontmatter(fields, tags)
    props = profile.get("properties") if isinstance(profile, dict) else None
    error = profile_error(props)
    if error:
        message = f"The frontmatter profile could not be used ({error}): the default properties were written."
        if message not in warnings:
            warnings.append(message)
        return frontmatter(fields, tags)
    return profile_frontmatter(props, fields, tags)


# Picture links. Obsidian finds a picture by its
# name anywhere in the vault; other applications need a standard Markdown link,
# with the path when they do not search by name. A custom template uses the
# variables {name} {folder} {alt} {path} {page}; app/src/shared/imageLinks.ts
# holds the same formats and checks (keep them alike).
LINK_FORMATS = {
    "obsidian": "![[{name}]]",
    "markdown": "![{alt}](<{name}>)",
    "markdown-path": "![{alt}](<{path}>)",
}
LINK_VARIABLES = ("name", "folder", "alt", "path", "page")
_VARIABLE = re.compile(r"\{([^{}]*)\}")


def template_error(template: str) -> str | None:
    """Why a custom template cannot be used, or None."""
    if not isinstance(template, str) or not template.strip():
        return "The template is empty."
    if len(template) > 200:
        return "The template is longer than 200 characters."
    if any(ord(c) < 32 for c in template):
        return "The template must stay on one line."
    unknown = [v for v in _VARIABLE.findall(template) if v not in LINK_VARIABLES]
    if unknown:
        return f"Unknown variable {{{unknown[0]}}}."
    if "{name}" not in template and "{path}" not in template:
        return "The template must contain {name} or {path}."
    return None


def link_template(fmt: str | None, custom: str | None = None) -> str:
    """The template of a format; an unknown format or a bad custom template: Obsidian's."""
    if fmt == "custom" and custom and template_error(custom) is None:
        return custom
    return LINK_FORMATS.get(fmt or "", LINK_FORMATS["obsidian"])


def picture_link(template: str, name: str, folder: str = "", alt: str = "", path: str = "", page: int | None = None) -> str:
    """One picture link from a template. The alternative text loses the
    characters that would end it early ([ ] and line breaks)."""
    values = {"name": name, "folder": folder, "alt": " ".join(re.sub(r"[\[\]\r\n]+", " ", alt).split()), "path": path or name, "page": "" if page is None else str(page)}
    return _VARIABLE.sub(lambda m: values.get(m.group(1), m.group(0)), template)
