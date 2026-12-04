#!/usr/bin/env python3
"""Pack the Judicial Council of California Civil Jury Instructions (CACI)
2026 edition into a searchable corpus dataset.

Source: https://courts.ca.gov/system/files/file/judicial_council_of_california_civil_jury_instructions_2026.pdf
Under Cal. Rules of Court, rule 2.1050(c) the instructions are freely
available for use and reproduction with appropriate citation.

Output: public/corpus/instructions/CACI.jsonl.gz.b64 + manifest update.
Record shape follows the RPC/ROC packers (id, source_type, dataset,
record_kind, title, citation, text, url, history, ordinal, source_ordinal,
path, extra, quality_flags).

Detection strategy: an instruction page carries its start line ("100.
Preliminary Admonitions") followed by the instruction body. Table-of-contents
pages carry many start lines per page and no body. We accept a start only
when its page has exactly one such line, the number increases monotonically
from the previous accepted start, and the line is followed by enough prose to
be a body.

Usage:  python3 scripts/fetch_caci.py /tmp/caci2026.pdf
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

import pypdf

PDF_URL = (
    "https://courts.ca.gov/system/files/file/"
    "judicial_council_of_california_civil_jury_instructions_2026.pdf"
)
CORPUS_DIR = Path(__file__).resolve().parent.parent / "public" / "corpus"
OUT_KEY = "instructions/CACI.jsonl.gz"

# Instruction numbers are three digits or more (100+, VF-3000+). One- and
# two-digit "N." lines inside an instruction are its numbered QUESTIONS, not
# starts — they appear hundreds of times and must never be treated as one.
START_RE = re.compile(r"^(VF-\d{3,4}|\d{3,4}[A-Z]?)\.\s+(\S[^\n]{2,90})$")
PAGE_NO_RE = re.compile(r"^\s*(?:[ivxlcdm]{1,6}|\d{1,4})\s*$")
HEADER_LINES = {
    "judicial council of california civil jury instructions (2026 ed.)",
    "judicial council advisory committee on civil jury instructions",
    "judicial council of california civil jury instructions",
}
NOISE_RE = re.compile(
    r"^(this version provided by|store\.lexisnexis|©|\(cont\.?\)|"
    r"reprint permission|cite this|judicial council of california civil jury instructions)",
    re.I,
)


def clean_lines(page_text: str) -> list[str]:
    out: list[str] = []
    for line in (page_text or "").splitlines():
        s = line.strip()
        if not s or PAGE_NO_RE.match(s) or NOISE_RE.match(s):
            continue
        if s.lower().rstrip(".") in HEADER_LINES:
            continue
        out.append(s)
    return out


def looks_like_prose(s: str) -> bool:
    """A continuation line of an instruction body runs mid-sentence: it ends
    with a word or a comma, not a question mark or a terminal period.
    Numbered questions inside an instruction ("1. Do you believe ...?") end
    with '?' and are not starts."""
    return bool(s) and s[-1] not in "?!.:" and len(s) > 30


def is_start_like(s: str) -> bool:
    """True for lines that look like another instruction/TOC entry start —
    these can never be body text."""
    return bool(START_RE.match(s))


def has_prose_run(lines: list[str], start: int, count: int = 2) -> bool:
    """True when `count` CONSECUTIVE prose lines follow index `start`.
    Instruction bodies wrap mid-sentence across lines; table-of-contents and
    index entries never form a consecutive run (their lines are either other
    entries or short titles)."""
    run = 0
    for s in lines[start : start + count]:
        if looks_like_prose(s) and not is_start_like(s):
            run += 1
            if run >= count:
                return True
        else:
            run = 0
    return False


def num_key(num: str) -> tuple[int, int, str]:
    """Sort key for instruction numbers: VF-* first, then numeric, then letter."""
    if num.startswith("VF-"):
        return (1, int(num[3:]), "")
    m = re.match(r"^(\d+)([A-Z]?)$", num)
    if not m:
        return (2, 0, "")
    return (0, int(m.group(1)), m.group(2))


def main(pdf_path: str) -> None:
    pdf = pypdf.PdfReader(pdf_path)
    n_pages = len(pdf.pages)
    print(f"read {pdf_path}: {n_pages} pages")

    page_lines = [clean_lines(pdf.pages[p].extract_text() or "") for p in range(n_pages)]

    # Candidate starts: (page, line_index, num, title)
    candidates = []
    for pno, lines in enumerate(page_lines):
        for li, s in enumerate(lines):
            m = START_RE.match(s)
            if not m:
                continue
            # An instruction's body starts on the same page as its number.
            # TOC and index entries are never followed by a prose run on
            # their own page (the following lines are more entries).
            if not has_prose_run(lines, li + 1):
                continue
            candidates.append((pno, li, m.group(1), m.group(2).strip().rstrip(".")))

    print(f"single-start pages: {len(candidates)}")

    # CACI numbering resets at each volume boundary (Volume 2 starts near
    # 1000, Volume 3 near 2000, ...), so group candidates by numeric bucket
    # and keep only those in increasing order within their bucket. Index and
    # table-of-contents strays break the run and are dropped.
    accepted: list[tuple[int, int, str, str]] = []
    buckets: dict[int, list[tuple[int, int, str, str]]] = {}
    for pno, li, num, title in candidates:
        k = num_key(num)
        if k[0] == 2:
            continue
        buckets.setdefault(k[1] // 1000, []).append((pno, li, num, title))
    for b in sorted(buckets):
        run: list[tuple[int, int, str, str]] = []
        last = -1
        for cand in sorted(buckets[b], key=lambda c: (c[0], c[1])):
            k = num_key(cand[2])
            if k[1] >= last:
                run.append(cand)
                last = k[1]
            else:
                # Out-of-order: keep the longer run, drop the stray prefix.
                if len(run) >= 3:
                    accepted.extend(run)
                run = [cand]
                last = k[1]
        if len(run) >= 3:
            accepted.extend(run)

    # Dedupe by number, keeping the first (lowest-page) occurrence.
    merged: list[tuple[int, int, str, str]] = []
    seen_nums: set[str] = set()
    for cand in sorted(accepted, key=lambda c: (c[0], c[1])):
        if cand[2] in seen_nums:
            continue
        seen_nums.add(cand[2])
        merged.append(cand)

    print(f"accepted after monotonic filter: {len(merged)}")
    if len(merged) < 500:
        sys.exit("too few instructions parsed — parser regression, refusing to write")

    seen: set[str] = set()
    out_recs: list[dict] = []
    for si, (pno, li, num, title) in enumerate(merged):
        if num in seen:
            continue
        seen.add(num)
        end_p, end_l = (n_pages - 1, 0)
        if si + 1 < len(merged):
            end_p, end_l = merged[si + 1][0], merged[si + 1][1]
        body: list[str] = []
        # Cap the body at 6 pages. Most instructions run 1-4 pages; when the
        # next accepted start is far away, the span between them contains
        # "Sources and Authority" material and even whole TOC pages that the
        # filter kept — capping keeps the record to the instruction itself.
        last_p = min(end_p, pno + 6, n_pages - 1)
        for p in range(pno, last_p + 1):
            lines = page_lines[p]
            lo = li + 1 if p == pno else 0
            hi = end_l - 1 if p == end_p else len(lines)
            body.extend(lines[lo : max(lo, hi)])
        text = "\n".join(body).strip()
        # Drop stubs: a reserved-number notice or a TOC stray that slipped
        # through, not an instruction.
        if len(text) < 120:
            continue
        chapter = title if not title[0].isupper() else ""
        out_recs.append(
            {
                "id": f"CACI:{num}",
                "source_type": "jury_instruction",
                "dataset": "CACI",
                "record_kind": "jury_instruction",
                "title": f"CACI No. {num} {title}".strip(),
                "citation": f"CACI No. {num}",
                "text": text,
                "url": PDF_URL,
                "history": "",
                "ordinal": str(len(out_recs)),
                "source_ordinal": str(pno + 1),
                "path": "JURY INSTRUCTIONS",
                "extra": json.dumps(
                    {"instruction_number": num, "pdf_page": pno + 1},
                    ensure_ascii=False,
                ),
                "quality_flags": "[]",
            }
        )

    print(f"kept {len(out_recs)} instructions")

    raw = "\n".join(json.dumps(r, ensure_ascii=False) for r in out_recs) + "\n"
    gz = gzip.compress(raw.encode("utf-8"), mtime=0)
    b64 = base64.b64encode(gz).decode("ascii")

    out_dir = CORPUS_DIR / "instructions"
    out_dir.mkdir(parents=True, exist_ok=True)
    b64_path = CORPUS_DIR / (OUT_KEY + ".b64")
    b64_path.write_text(b64)
    print(f"wrote {b64_path} ({b64_path.stat().st_size / 1e6:.1f} MB b64)")

    man_path = CORPUS_DIR / "manifest.json"
    man = json.loads(man_path.read_text())
    datasets = [d for d in man.get("datasets", []) if d.get("file") != OUT_KEY]
    datasets.append({"file": OUT_KEY, "rows": len(out_recs), "sha256": hashlib.sha256(gz).hexdigest()})
    man["datasets"] = datasets
    man["assets"][OUT_KEY] = [OUT_KEY + ".b64"]
    man_path.write_text(json.dumps(man, indent=2, ensure_ascii=False) + "\n")
    print(f"manifest updated: {len(man['assets'])} datasets")

    for r in out_recs[:2] + [r for r in out_recs if r["citation"] == "CACI No. 4100"][:1]:
        print("---", r["citation"], "|", r["title"][:60], "|", r["text"][:80].replace("\n", " "))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/caci2026.pdf")