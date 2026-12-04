#!/usr/bin/env python3
"""Pack California Commission on Judicial Performance (CJP) public discipline
documents into a searchable corpus dataset.

Sources (all public, keyless):
  https://cjp.ca.gov/  (+ /pub_discipline_and_decisions/, /decisions_by_judges/,
  /decisions_by_type_of_discipline/, /private_discipline_summaries/,
  /publications/, /pending_cases/)

The CJP publishes its decisions, orders, and stipulations as PDFs under
/wp-content/uploads/. This script enumerates those PDFs from the index pages,
downloads each, extracts text with pypdf, derives judge/type/date metadata from
the filename, and packs one record per document into
public/corpus/discipline/CJP.jsonl.gz.b64 + manifest update.

Usage:  python3 scripts/fetch_cjp.py [--limit N]
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

import pypdf

CORPUS_DIR = Path(__file__).resolve().parent.parent / "public" / "corpus"
OUT_KEY = "discipline/CJP.jsonl.gz"
BASE = "https://cjp.ca.gov"
INDEX_PAGES = [
    "/",
    "/pub_discipline_and_decisions/",
    "/decisions_by_judges/",
    "/decisions_by_type_of_discipline/",
    "/private_discipline_summaries/",
    "/publications/",
    "/pending_cases/",
]
UA = {"User-Agent": "Mozilla/5.0 (compatible; ca-law-corpus/1.0; research)"}

# A discipline document URL: an upload PDF whose name carries a decision/order
# signal (or lives under a decisions year folder). Annual reports, rulebooks,
# invitations-to-comment, and press releases are excluded — they are not
# per-judge discipline records.
PDF_RE = re.compile(r"https://cjp\.ca\.gov/wp-content/uploads/[^\"'\s]+?\.pdf", re.I)
SKIP_RE = re.compile(
    r"annual[-_ ]?report|rules\.pdf|constitution|invitation|proposal|press[-_ ]?re|-PR-|biennial|"
    r"livestream|budget|org[-_ ]?chart|newsletter|ca_constitution",
    re.I,
)
TYPE_RE = re.compile(
    r"(decision|order|stip|censure|suspension|removal|retire|admonition|disqualif|"
    r"public[-_ ]?adm|pub[-_ ]?adm|noh|notice[-_ ]?of)",
    re.I,
)
DATE_PATTERNS = [
    re.compile(r"(\d{1,2})[-_.](\d{1,2})[-_.](\d{2,4})"),
    re.compile(r"(20\d{2})"),
]


def fetch(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def enumerate_pdfs() -> dict[str, str]:
    """url -> first index page that linked it."""
    found: dict[str, str] = {}
    for page in INDEX_PAGES:
        url = BASE + page if page != "/" else BASE + "/"
        try:
            html = fetch(url).decode("utf-8", errors="replace")
        except Exception as exc:
            print(f"  ! {page}: {exc}")
            continue
        for m in PDF_RE.finditer(html):
            u = m.group(0)
            if SKIP_RE.search(u):
                continue
            found.setdefault(u, page)
        print(f"  {page}: {len(found)} discipline pdfs so far")
    return found


def metadata_from_filename(url: str) -> dict[str, str]:
    name = url.rsplit("/", 1)[-1]
    stem = name[:-4]
    # Judge(s): leading token(s) before the first type/date token.
    judge = ""
    m = re.match(r"^([A-Z][A-Za-z'\-.]+(?:[-_][A-Z][A-Za-z'\-.]+)*)", stem)
    if m:
        judge = m.group(1).replace("_", "-")
    # Document type
    doc_type = ""
    tm = TYPE_RE.search(stem)
    if tm:
        doc_type = tm.group(1).lower()
    # Date
    date = ""
    dm = DATE_PATTERNS[0].search(stem)
    if dm:
        a, b, c = dm.groups()
        year = c if len(c) == 4 else f"20{c}"
        date = f"{year}-{int(b):02d}-{int(a):02d}" if int(a) <= 31 and int(b) <= 12 else year
    else:
        dm2 = DATE_PATTERNS[1].search(stem)
        if dm2:
            date = dm2.group(1)
    return {"judge": judge, "doc_type": doc_type, "date": date, "file": name}


def readable_title(meta: dict[str, str], text_head: str) -> str:
    stem = meta["file"][:-4].replace("_", " ").replace("-", " ")
    stem = re.sub(r"\s+", " ", stem).strip()
    year = meta["date"][:4] if meta["date"] else ""
    parts = [p for p in [meta["judge"], meta["doc_type"].title(), year] if p]
    base = " ".join(parts) if parts else stem.title()
    return f"CJP {base}".strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=80)
    args = ap.parse_args()

    print("enumerating CJP discipline PDFs...")
    pdfs = enumerate_pdfs()
    print(f"total: {len(pdfs)} candidate documents")
    if not pdfs:
        sys.exit("no documents found — index pages changed?")

    records: list[dict] = []
    skipped = 0
    for i, (url, page) in enumerate(sorted(pdfs.items(), key=lambda kv: kv[1])):
        if len(records) >= args.limit:
            break
        meta = metadata_from_filename(url)
        try:
            data = fetch(url, timeout=90)
            if not data.startswith(b"%PDF"):
                skipped += 1
                continue
            tmp = Path("/tmp") / meta["file"]
            tmp.write_bytes(data)
            reader = pypdf.PdfReader(str(tmp))
            n_pages = len(reader.pages)
            text = "\n".join((p.extract_text() or "") for p in reader.pages).strip()
            tmp.unlink(missing_ok=True)
        except Exception as exc:
            print(f"  ! {meta['file']}: {exc}")
            skipped += 1
            continue
        if len(text) < 200:
            # Scanned image or empty stub — not searchable, skip.
            skipped += 1
            continue
        title = readable_title(meta, text)
        citation = title if meta["judge"] else f"CJP document ({meta['date'] or 'n.d.'})"
        records.append(
            {
                "id": f"CJP:{meta['file']}",
                "source_type": "judicial_discipline",
                "dataset": "CJP",
                "record_kind": "discipline_decision",
                "title": title,
                "citation": citation,
                "text": text,
                "url": url,
                "history": "",
                "ordinal": str(len(records)),
                "source_ordinal": str(i),
                "path": f"JUDICIAL DISCIPLINE > {meta['doc_type'].title() or 'Document'}",
                "extra": json.dumps(
                    {
                        "judge": meta["judge"],
                        "document_type": meta["doc_type"],
                        "date": meta["date"],
                        "source_page": page,
                        "pdf_pages": n_pages,
                    },
                    ensure_ascii=False,
                ),
                "quality_flags": "[]",
            }
        )
        print(f"  + {citation} ({len(text)} chars)")

    print(f"packed {len(records)} documents, skipped {skipped}")
    if len(records) < 3:
        sys.exit("too few records packed — refusing to write manifest")

    raw = "\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n"
    gz = gzip.compress(raw.encode("utf-8"), mtime=0)
    b64 = base64.b64encode(gz).decode("ascii")

    out_dir = CORPUS_DIR / "discipline"
    out_dir.mkdir(parents=True, exist_ok=True)
    b64_path = CORPUS_DIR / (OUT_KEY + ".b64")
    b64_path.write_text(b64)
    print(f"wrote {b64_path} ({b64_path.stat().st_size / 1e6:.2f} MB b64)")

    man_path = CORPUS_DIR / "manifest.json"
    man = json.loads(man_path.read_text())
    datasets = [d for d in man.get("datasets", []) if d.get("file") != OUT_KEY]
    datasets.append({"file": OUT_KEY, "rows": len(records), "sha256": hashlib.sha256(gz).hexdigest()})
    man["datasets"] = datasets
    man["assets"][OUT_KEY] = [OUT_KEY + ".b64"]
    man_path.write_text(json.dumps(man, indent=2, ensure_ascii=False) + "\n")
    print(f"manifest updated: {len(man['assets'])} datasets, {sum(d['rows'] for d in man['datasets'])} rows")


if __name__ == "__main__":
    main()