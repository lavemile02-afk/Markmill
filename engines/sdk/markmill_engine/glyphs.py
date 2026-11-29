"""Characters the PDF's fonts did not map to Unicode (seen in the 2026-10-07 batch).

- Symbol-font characters land in the Private Use Area as U+F0xx, where xx is
  the character's code in Adobe's Symbol encoding: U+F0B0 is the degree sign,
  U+F06D is mu. They are translated with the standard Symbol table.
- Glyphs with no Unicode at all come out as U+FFFD or as control characters
  (NUL, 0x0E, 0x18…). Two cases are safe to repair from their context: a
  temperature ("20 � C" is "20 °C") and a negative exponent in units
  ("g �1 s �1" is "g −1 s −1"). Control characters are otherwise removed; the
  remaining U+FFFD are counted (the report says how many characters could not
  be read: never a silent loss).
"""

from __future__ import annotations

import re
import unicodedata

# Adobe Symbol encoding (the codes that occur in scientific text).
_SYMBOL = {
    0x20: " ", 0x21: "!", 0x22: "∀", 0x23: "#", 0x24: "∃", 0x25: "%", 0x26: "&", 0x27: "∋", 0x28: "(", 0x29: ")",
    0x2A: "∗", 0x2B: "+", 0x2C: ",", 0x2D: "−", 0x2E: ".", 0x2F: "/", 0x3A: ":", 0x3B: ";", 0x3C: "<", 0x3D: "=",
    0x3E: ">", 0x3F: "?", 0x40: "≅", 0x5B: "[", 0x5C: "∴", 0x5D: "]", 0x5E: "⊥", 0x5F: "_", 0x7B: "{", 0x7C: "|",
    0x7D: "}", 0x7E: "∼", 0xA1: "ϒ", 0xA2: "′", 0xA3: "≤", 0xA4: "⁄", 0xA5: "∞", 0xA6: "ƒ", 0xAB: "↔", 0xAC: "←",
    0xAD: "↑", 0xAE: "→", 0xAF: "↓", 0xB0: "°", 0xB1: "±", 0xB2: "″", 0xB3: "≥", 0xB4: "×", 0xB5: "∝", 0xB6: "∂",
    0xB7: "•", 0xB8: "÷", 0xB9: "≠", 0xBA: "≡", 0xBB: "≈", 0xBC: "…", 0xC4: "⊗", 0xC5: "⊕", 0xC6: "∅", 0xC7: "∩",
    0xC8: "∪", 0xCE: "∈", 0xCF: "∉", 0xD0: "∠", 0xD1: "∇", 0xD5: "∏", 0xD6: "√", 0xD7: "⋅", 0xD8: "¬", 0xD9: "∧",
    0xDA: "∨", 0xE0: "◊", 0xE1: "〈", 0xE5: "∑", 0xF1: "〉", 0xF2: "∫",
}
_GREEK = "ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ"  # Symbol codes 0x41-0x5A
_greek = "αβχδεφγηιϕκλμνοπθρστυϖωξψζ"  # Symbol codes 0x61-0x7A
for i, ch in enumerate(_GREEK):
    _SYMBOL[0x41 + i] = ch
for i, ch in enumerate(_greek):
    _SYMBOL[0x61 + i] = ch
for d in range(10):
    _SYMBOL[0x30 + d] = str(d)

_PUA = re.compile("[-]")
# C0 and C1 (U+0080-U+009F: CP1252 bytes read as Latin-1, they stood for symbols).
_CONTROL = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x80-\x9f]")
_DEGREE = re.compile("(\\d)\\s?�\\s?([CFK])\\b")
_MINUS = re.compile("(?<=[A-Za-zµμ] )�(?=\\d\\b)")


# TeX (OT1) fonts with no ToUnicode map: the accent comes out as a control code BEFORE its letter
# (0x12 grave, 0x13 acute; seen on some PDFs: "Qu\x13ebec"). Before a capital the accent may be
# followed by a space ("\x13 Ecole"). Control codes 0x14-0x18 (caron, breve, macron, ring, cedilla) are not seen yet.
_TEX_ACCENT = {"\x12": "̀", "\x13": "́"}
_TEX_ACCENT_RE = re.compile("([\x12\x13])(?:(?= [AEIOU])\\s)?([aeiouAEIOUcC])")  # c: "Naki\x13cenovi\x13c" (ć)

# TeX math-symbol font (cmsy-like, "AdvP4C4E74" in some PDFs; font names checked in docling-parse cells and the
# page images). Only the contexts where the code cannot be anything else are read: 0x00 minus before a digit
# (OT1 text fonts never put 0x00 there), 0x15 greater-or-equal before a number (in OT1 text it is a breve, always
# before a letter), 0x0f bullet at the start of a line or list item, 0x01 centred dot inside a unit
# ("m 2 \x01 ha -1"; the exponent's minus is read first).
_TEX_MINUS = re.compile("\x00(?=\\s?\\d)")
_TEX_GE = re.compile("\x15(?=\\s?\\d)")
_TEX_BULLET = re.compile("(?m)^(\\s*(?:[-*] )?)\x0f ")
_TEX_CDOT = re.compile("(?:(?<=\\d) ?\x01 ?(?=[A-Za-zµμ]{1,3}\\b)|(?<=[A-Za-zµμ]) ?\x01 ?(?=[A-Za-zµμ]{1,3} ?−\\s?\\d))")

def repair(text: str) -> tuple[str, dict[str, int]]:
    counts = {"symbol_font": 0, "unreadable": 0, "repaired": 0}

    def pua(m: re.Match) -> str:
        ch = _SYMBOL.get(ord(m.group(0)) - 0xF000)
        if ch is None:
            return m.group(0)
        counts["symbol_font"] += 1
        return ch

    text = _PUA.sub(pua, text)

    def tex_accent(m: re.Match) -> str:
        r = unicodedata.normalize("NFC", m.group(2) + _TEX_ACCENT[m.group(1)])
        if len(r) != 1:
            return m.group(0)
        counts["repaired"] += 1
        return r

    text = _TEX_ACCENT_RE.sub(tex_accent, text)
    text, n0 = _TEX_MINUS.subn("−", text)
    text, n1 = _TEX_GE.subn("≥", text)
    # A bullet already introduced by a list marker is redundant ("- \x0f text" -> "- text").
    text, n2 = _TEX_BULLET.subn(lambda m: m.group(1) if m.group(1).strip() else "• ", text)
    text, n3 = _TEX_CDOT.subn("·", text)
    counts["repaired"] += n0 + n1 + n2 + n3
    # Control characters stand for unmapped glyphs: same treatment as U+FFFD.
    text = _CONTROL.sub("�", text)
    text, n1 = _DEGREE.subn(lambda m: f"{m.group(1)} °{m.group(2)}", text)
    text, n2 = _MINUS.subn("−", text)
    counts["repaired"] += n1 + n2
    counts["unreadable"] = text.count("�")
    return text, counts
