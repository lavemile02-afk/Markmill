"""Build a reference for a single page from the engines' consensus.

Usage:
    mm-bench-consensus DOC_ID            # show contested passages
    mm-bench-consensus DOC_ID --write    # write the base text to refs/DOC_ID.md
    mm-bench-consensus DOC_ID --no-base docling   # never use docling* as base
    mm-bench-consensus DOC_ID --base ENGINE       # force the base (most complete output)

The base is the engine output most similar to all the others (medoid). The
script then lists the short passages of the base that at least half of the
other engines disagree with, with a few words of context and each engine's
alternative. A person (or Claude, looking at the page image) checks only
those passages and fixes them in `refs/DOC_ID.md` with small edits. This
avoids transcribing whole pages by hand.

Only independent engines vote: the native text layer is ignored, and Docling
has one vote (docling-identity; docling-granite counts as its own engine).
`--no-base PREFIX` keeps an engine family out of the base, to avoid a
reference that favours the engine being evaluated.
"""

from __future__ import annotations

import sys
from collections import defaultdict
from difflib import SequenceMatcher

from rapidfuzz.distance import Levenshtein

from markmill_bench.corpus import OUTPUTS_DIR, REFS_DIR
from markmill_bench.score_pdf import words

CONTEXT = 4
IGNORED = {"native", "docling-identity", "docling-geo", "docling-native", "docling-vote", "docling-xycut"}


def load_outputs(doc_id: str) -> dict[str, str]:
    outputs = {}
    for engine_dir in sorted(p for p in OUTPUTS_DIR.iterdir() if p.is_dir()):
        name = engine_dir.name
        # One vote per engine family: Docling's own variants (re-ordering,
        # column splitting, layout models...) would otherwise outvote the rest.
        if name in IGNORED or (name.startswith("docling-") and name not in ("docling-identity", "docling-granite")):
            continue
        md = engine_dir / f"{doc_id}.md"
        if md.exists() and md.stat().st_size > 0:
            outputs[engine_dir.name] = md.read_text(encoding="utf-8")
    return outputs


def medoid(tokens: dict[str, list[str]], no_base: str | None = None) -> str:
    def mean_sim(name: str) -> float:
        others = [t for n, t in tokens.items() if n != name]
        return sum(Levenshtein.normalized_similarity(tokens[name], o) for o in others) / max(len(others), 1)

    candidates = [n for n in tokens if not (no_base and n.startswith(no_base))]
    return max(candidates, key=mean_sim)


def contested(base: list[str], others: dict[str, list[str]]) -> list[tuple[int, int, dict[str, str]]]:
    """Base spans [start, end) that at least half of the other engines contest."""
    votes = [0] * (len(base) + 1)
    alternatives: dict[int, dict[str, str]] = defaultdict(dict)
    for name, other in others.items():
        for tag, i1, i2, j1, j2 in SequenceMatcher(None, base, other, autojunk=False).get_opcodes():
            if tag == "equal":
                continue
            for i in range(i1, max(i2, i1 + 1)):
                votes[i] += 1
            alternatives[i1][name] = " ".join(other[j1:j2]) or "(nothing)"
    need = max(1, (len(others) + 1) // 2)
    spans: list[tuple[int, int, dict[str, str]]] = []
    i = 0
    while i < len(votes):
        if votes[i] >= need:
            j = i
            while j < len(votes) and votes[j] >= need:
                j += 1
            alts: dict[str, str] = {}
            for k in range(i, j):
                alts |= alternatives.get(k, {})
            spans.append((i, j, alts))
            i = j
        else:
            i += 1
    return spans


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.stdout.reconfigure(encoding="utf-8")
    doc_id, write = sys.argv[1], "--write" in sys.argv
    outputs = load_outputs(doc_id)
    if len(outputs) < 3:
        sys.exit(f"Need at least 3 engine outputs for {doc_id}, found {len(outputs)}")
    tokens = {name: words(md) for name, md in outputs.items()}
    no_base = sys.argv[sys.argv.index("--no-base") + 1] if "--no-base" in sys.argv else None
    # --base ENGINE forces the base: when most engines drop part of a page,
    # the medoid is one of the incomplete outputs.
    base_name = sys.argv[sys.argv.index("--base") + 1] if "--base" in sys.argv else medoid(tokens, no_base)
    base = tokens[base_name]
    others = {n: t for n, t in tokens.items() if n != base_name}
    spans = contested(base, others)
    print(f"Base: {base_name} ({len(base)} words); {len(spans)} contested passages")
    for start, end, alts in spans:
        left = " ".join(base[max(0, start - CONTEXT) : start])
        mid = " ".join(base[start:end]) or "(nothing)"
        right = " ".join(base[end : end + CONTEXT])
        print(f"\n[{start}] ...{left} >>{mid}<< {right}...")
        for name, alt in sorted(alts.items()):
            print(f"    {name}: {alt[:80]}")
    if write:
        REFS_DIR.mkdir(parents=True, exist_ok=True)
        target = REFS_DIR / f"{doc_id}.md"
        if target.exists():
            sys.exit(f"{target} already exists; edit it instead")
        target.write_text(outputs[base_name], encoding="utf-8")
        print(f"\nWrote {target} from {base_name}; fix the contested passages in place.")


if __name__ == "__main__":
    main()
