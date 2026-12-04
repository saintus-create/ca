#!/usr/bin/env python3
"""Pack the Family Code cross-reference graph into the unified corpus.

Source (public, versioned): the saintus-create/family-x1oh1xy2 repository
publishes fam_cross_references.json — 3,054 official cross-references between
Family Code sections (each: the referencing section, its annotation, the
referenced code+section, and the LegInfo URL).

The graph feeds lib/related.ts ("authorities that discuss this section"),
which also indexes West's Digest citations and the family case annotations,
so the agent can answer "what else talks about this?" without a network call.

Outputs:
  public/corpus/library/CROSSREF.jsonl.gz.b64
  public/corpus/manifest.json  gains assets["library/CROSSREF.jsonl.gz"] and
                               a datasets entry {file, rows, sha256}

Usage:
  python3 scripts/fetch_authority_graph.py            # download + build
  python3 scripts/fetch_authority_graph.py --input saved.json --no-manifest
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORPUS = ROOT / "public" / "corpus"
ASSET_KEY = "library/CROSSREF.jsonl.gz"
ASSET_FILE = CORPUS / "library" / "CROSSREF.jsonl.gz.b64"
MANIFEST = CORPUS / "manifest.json"

RAW = "https://raw.githubusercontent.com/saintus-create/family-x1oh1xy2/main/fam_cross_references.json"
SOURCE_URL = "https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=FAM"
UA = "california-law-corpus-packer/1.0 (+https://github.com/saintus-create/ca)"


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


SECTION_RE = re.compile(r"([A-Z]{2,5})\s*(?:§|Section)?\s*(\d+(?:\.\d+)*)", re.IGNORECASE)


def parse_section(text: str) -> dict | None:
    """'FAM § 891' / 'Section 1600' -> {code, section} (code defaults to FAM)."""
    m = SECTION_RE.search(str(text or ""))
    if not m:
        return None
    code = m.group(1).upper()
    if code in {"SECTION", "RULES", "CALIFORNIA"}:
        code = "FAM"
    return {"code": code, "section": m.group(2)}


def build(payload: bytes) -> list[dict]:
    data = json.loads(payload.decode("utf-8"))
    entries = data.get("cross_references") if isinstance(data, dict) else data
    if not isinstance(entries, list):
        raise SystemExit("unexpected payload: expected cross_references array")

    records: list[dict] = []
    seen: set[tuple] = set()
    for i, e in enumerate(entries):
        src = parse_section(e.get("fam_section") or "")
        dst_code = (e.get("referenced_code") or "FAM").upper()
        dst = parse_section(e.get("referenced_section") or "")
        if not src or not dst:
            continue
        dst["code"] = dst_code
        key = (src["code"], src["section"], dst["code"], dst["section"])
        if key in seen:
            continue
        seen.add(key)
        frm, to = f"{src['code']} § {src['section']}", f"{dst['code']} § {dst['section']}"
        annotation = " ".join(str(e.get("fam_text") or "").split())
        records.append(
            {
                "id": f"XREF:{i}",
                "source_type": "cross_reference",
                "dataset": "CROSSREF",
                "record_kind": "cross_reference",
                "title": f"{frm} references {to}",
                "citation": f"{frm} → {to}",
                "text": annotation,
                "url": e.get("referenced_url") or "",
                "history": "",
                "ordinal": str(i),
                "source_ordinal": str(i),
                "path": "",
                "extra": {"from": src, "to": dst},
                "quality_flags": [],
            }
        )
    return records


def update_manifest(rows: int, sha: str) -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    manifest.setdefault("assets", {})[ASSET_KEY] = ["library/CROSSREF.jsonl.gz.b64"]
    datasets = [d for d in manifest.get("datasets", []) if d.get("file") != ASSET_KEY]
    datasets.append({"file": ASSET_KEY, "rows": rows, "sha256": sha})
    datasets.sort(key=lambda d: d["file"])
    manifest["datasets"] = datasets
    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", help="read a saved JSON payload instead of downloading")
    ap.add_argument("--out", help="write the b64 asset here instead of public/corpus")
    ap.add_argument("--no-manifest", action="store_true")
    args = ap.parse_args()

    raw = Path(args.input).read_bytes() if args.input else fetch(RAW)
    records = build(raw)
    if not records:
        raise SystemExit("no cross-references parsed")

    payload = (
        "\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in records) + "\n"
    ).encode("utf-8")
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as f:
        f.write(payload)
    gz = buf.getvalue()
    sha = hashlib.sha256(gz).hexdigest()

    out = Path(args.out) if args.out else ASSET_FILE
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(base64.b64encode(gz).decode())
    if not args.no_manifest and not args.out:
        update_manifest(len(records), sha)

    print(f"wrote {out} — {len(records)} cross-references, sha256 {sha[:12]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
