#!/usr/bin/env python3
"""Build the California Rules of Professional Conduct corpus.

Source (official, live): the State Bar of California publishes the current
Rules of Professional Conduct as a seven-part PDF series:
  https://www.calbar.ca.gov/sites/default/files/portals/0/documents/rules/Rules-of-Professional-Conduct-{0..6}.pdf

The rules are extracted page by page, split on "Rule X.Y <title>" headings,
and packed into the unified corpus format (one gzip'd JSONL stream, base64
into public/corpus, named by the manifest's "assets" map) so lib/corpus-search
and the agent tools can rank them like every other dataset.

Outputs:
  public/corpus/library/RPC.jsonl.gz.b64
  public/corpus/manifest.json  gains assets["library/RPC.jsonl.gz"] and a
                               datasets entry {file, rows, sha256}

Usage:
  python3 scripts/fetch_rpc.py                     # download + build
  python3 scripts/fetch_rpc.py --pdf-dir /tmp/rpc  # build from saved PDFs
  python3 scripts/fetch_rpc.py --out /tmp/x.b64 --no-manifest
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORPUS = ROOT / "public" / "corpus"
ASSET_KEY = "library/RPC.jsonl.gz"
ASSET_FILE = CORPUS / "library" / "RPC.jsonl.gz.b64"
MANIFEST = CORPUS / "manifest.json"

BASE = "https://www.calbar.ca.gov/sites/default/files/portals/0/documents/rules/"
PDFS = [f"Rules-of-Professional-Conduct-{i}.pdf" for i in range(7)]
SOURCE_URL = "https://www.calbar.ca.gov/legal-professionals/rules/rules-professional-conduct/current-rules-professional-conduct"
UA = "california-law-corpus-packer/1.0 (+https://github.com/saintus-create/ca)"

RULE_RE = re.compile(r"^Rule\s+(\d+(?:\.\d+){1,2})\s+(.*)$")
CHAPTER_RE = re.compile(r"^Chapter\s+(\d+)\.\s+(.*?)\s*\(Rules\s+([\d.\u2013-]+)\)\s*$")
HEADER = "RULES OF PROFESSIONAL CONDUCT"
# A heading that ends on a connective has its title wrapped to the next line.
WRAP_ENDINGS = {"and", "or", "the", "of", "for", "with", "to", "in", "a", "an", "on", "at", "by"}


def fetch(url: str, attempts: int = 4) -> bytes:
    last: Exception | None = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as resp:
                return resp.read()
        except Exception as e:  # noqa: BLE001
            last = e
            print(f"  attempt {i + 1}/{attempts} failed: {e}", file=sys.stderr)
            time.sleep(3 * (i + 1))
    raise SystemExit(f"could not download {url}: {last}")


def extract_pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        raise SystemExit("pypdf is required: pip install pypdf")
    reader = PdfReader(io.BytesIO(data))
    pages = []
    for page in reader.pages:
        try:
            pages.append(page.extract_text() or "")
        except Exception:  # noqa: BLE001 - a broken page must not kill the build
            pages.append("")
    return "\n".join(pages)


def clean_lines(text: str) -> list[str]:
    """Drop repeated page headers, stray page numbers, and blank padding."""
    out: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.upper() == HEADER:
            continue
        if re.fullmatch(r"\d{1,3}", line):  # page numbers
            continue
        out.append(line)
    return out


def parse_rules(lines: list[str]) -> list[dict]:
    rules: list[dict] = []
    chapter: dict | None = None
    current: dict | None = None
    buf: list[str] = []

    def flush() -> None:
        if current is None:
            return
        body = " ".join(buf)
        body = re.sub(r"\s+", " ", body).strip()
        current["text"] = body
        rules.append(current)

    for line in lines:
        chap = CHAPTER_RE.match(line)
        if chap:
            flush()
            current = None
            buf = []
            chapter = {
                "number": int(chap.group(1)),
                "title": chap.group(2).strip(),
                "range": chap.group(3).strip(),
            }
            continue
        rule = RULE_RE.match(line)
        if rule:
            flush()
            num, title = rule.group(1), rule.group(2).strip()
            current = {
                "number": num,
                "title": title,
                "chapter": chapter,
                "_pending": None,
            }
            buf = []
            # Title wrapped across lines: pull the continuation in when the
            # heading ends on a connective and the next line is not a
            # subsection marker.
            if title and title.split()[-1].lower().strip(".,") in WRAP_ENDINGS:
                current["_pending"] = "title"
            continue
        if current is not None and current.get("_pending") == "title":
            if line and not line.startswith("(") and not re.match(r"^\d", line):
                current["title"] = f"{current['title']} {line}".strip()
                current["_pending"] = None
                continue
            current["_pending"] = None
        if current is not None:
            buf.append(line)
    flush()

    for r in rules:
        r.pop("_pending", None)
    # Keep "[Reserved]" stubs even though their body is empty — they are part
    # of the code and their absence would mislead a reader about coverage.
    return [r for r in rules if r.get("text") or r.get("title") == "[Reserved]"]


def to_record(rule: dict, ordinal: int) -> dict:
    chap = rule.get("chapter") or {}
    number = rule["number"]
    title = rule["title"] or f"Rule {number}"
    return {
        "id": f"RPC:{number}",
        "source_type": "conduct",
        "dataset": "RPC",
        "record_kind": "conduct_rule",
        "title": title,
        "citation": f"Cal. R. Prof. Conduct {number}",
        "text": rule["text"],
        "url": SOURCE_URL,
        "history": "",
        "ordinal": str(ordinal),
        "source_ordinal": str(ordinal),
        "path": "",
        "extra": {
            **({"chapter": chap.get("title")} if chap.get("title") else {}),
            **({"chapter_range": chap.get("range")} if chap.get("range") else {}),
            "rule_number": number,
        },
        "quality_flags": [],
    }


def update_manifest(rows: int, sha: str) -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    manifest.setdefault("assets", {})[ASSET_KEY] = ["library/RPC.jsonl.gz.b64"]
    datasets = [d for d in manifest.get("datasets", []) if d.get("file") != ASSET_KEY]
    datasets.append({"file": ASSET_KEY, "rows": rows, "sha256": sha})
    datasets.sort(key=lambda d: d["file"])
    manifest["datasets"] = datasets
    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf-dir", help="directory with the saved PDFs instead of downloading")
    ap.add_argument("--out", help="write the b64 asset here instead of public/corpus")
    ap.add_argument("--no-manifest", action="store_true")
    args = ap.parse_args()

    if args.pdf_dir:
        pdf_dir = Path(args.pdf_dir)
        texts = {p.name: extract_pdf_text(p.read_bytes()) for p in sorted(pdf_dir.glob("Rules-of-Professional-Conduct-*.pdf"))}
    else:
        texts = {}
        for name in PDFS:
            print(f"fetching {name}", file=sys.stderr)
            texts[name] = extract_pdf_text(fetch(BASE + name))

    all_rules: list[dict] = []
    seen: set[str] = set()
    for name in sorted(texts):
        for rule in parse_rules(clean_lines(texts[name])):
            if rule["number"] in seen:
                continue
            seen.add(rule["number"])
            all_rules.append(rule)

    def sort_key(r: dict) -> tuple[int, ...]:
        return tuple(int(p) for p in r["number"].split("."))

    all_rules.sort(key=sort_key)
    records = [to_record(r, i) for i, r in enumerate(all_rules)]
    if not records:
        raise SystemExit("no rules parsed — PDF layout may have changed")

    payload = ("\n".join(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) for rec in records) + "\n").encode("utf-8")
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as f:
        f.write(payload)
    gz = buf.getvalue()
    import base64

    sha = hashlib.sha256(gz).hexdigest()
    out = Path(args.out) if args.out else ASSET_FILE
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(base64.b64encode(gz).decode())

    if not args.no_manifest and not args.out:
        update_manifest(len(records), sha)

    chapters = sorted({r["extra"].get("chapter") for r in records if r["extra"].get("chapter")})
    print(
        f"wrote {out} — {len(records)} rules across {len(chapters)} chapters, sha256 {sha[:12]}"
    )
    for r in records[:3]:
        print(f"  {r['citation']}: {r['title']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
