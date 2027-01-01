#!/usr/bin/env node
/**
 * Refresh the Judicial Council forms corpus in public/corpus/forms/.
 *
 * Source (official, live): the Judicial Council's self-help portal exposes the
 * complete statewide Judicial Council forms catalog as JSON —
 *   https://selfhelp.courts.ca.gov/json/jcc-forms
 *
 * Ported from CALEGINFO's scripts/fetch_forms.py, adapted to this repo's
 * unified corpus format: one gzip'd JSONL stream per dataset, base64-encoded
 * into public/corpus (the manifest's "assets" map names the file(s)), with
 * per-dataset records carrying the common shape (id, citation, title, text,
 * url, extra{...}) so lib/dataset-search.ts can rank them.
 *
 * The sandboxed dev environment may not reach courts.ca.gov, so the refresh
 * normally runs in .github/workflows/update-forms.yml on a GitHub runner,
 * which produces a reviewable refresh artifact. Locally:
 *
 *   node scripts/update-forms.mjs                  # fetch live
 *   node scripts/update-forms.mjs --input saved.json
 *   node scripts/update-forms.mjs --out /tmp/FORMS.jsonl.gz.b64 --no-manifest
 */

import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CORPUS = resolve(ROOT, 'public', 'corpus')
const ASSET = 'forms/FORMS.jsonl.gz'
const ASSET_FILE = resolve(CORPUS, 'forms', 'FORMS.jsonl.gz.b64')
const MANIFEST_PATH = resolve(CORPUS, 'manifest.json')

const SOURCE_URL = 'https://selfhelp.courts.ca.gov/json/jcc-forms'
const UA = 'california-law-forms-packer/1.0 (+https://github.com/saintus-create/ca)'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function parseArgs(argv) {
  const args = { input: null, out: null, noManifest: false, verifiedAt: null }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input') args.input = argv[++i]
    else if (argv[i] === '--out') args.out = argv[++i]
    else if (argv[i] === '--no-manifest') args.noManifest = true
    else if (argv[i] === '--verified-at') args.verifiedAt = argv[++i]
  }
  return args
}

async function fetchJson(url, attempts = 4) {
  let last = null
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(120_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (e) {
      last = e
      console.error(`  attempt ${i + 1}/${attempts} failed: ${e.message}`)
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)))
    }
  }
  throw new Error(`could not download ${url}: ${last?.message ?? 'unknown error'}`)
}

function parseDate(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s)
  if (m) {
    let [, mm, dd, yyyy] = m
    let year = Number(yyyy)
    if (year < 100) year += year > 50 ? 1900 : 2000
    return `${MONTHS[Number(mm) - 1]} ${Number(dd)}, ${year}`
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (iso) return `${MONTHS[Number(iso[2]) - 1]} ${Number(iso[3])}, ${iso[1]}`
  return s
}

function sortKeyDate(raw) {
  const s = String(raw || '').trim()
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s)
  if (m) {
    let year = Number(m[3])
    if (year < 100) year += year > 50 ? 1900 : 2000
    return year * 10000 + Number(m[1]) * 100 + Number(m[2])
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (iso) return Number(iso[1]) * 10000 + Number(iso[2]) * 100 + Number(iso[3])
  return 0
}

const clean = (text) => String(text ?? '').trim().replace(/\s+/g, ' ')

/** Form family: 'FL-1XX' -> 'FL', 'CP10' -> 'CP'. */
function seriesOf(number, prefix) {
  const head = String(prefix || '').split('-')[0]
  if (/^[A-Z]+$/.test(head)) return head
  const m = /^([A-Z]+)/.exec(String(number || ''))
  return m ? m[1] : String(prefix || '')
}

function normalize(rec) {
  const number = clean(rec.id).toUpperCase()
  if (!number) return null
  const title = clean(rec.title)
  if (!title) return null

  const rawDates = String(rec.field_date_effective || '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean)
    .sort((a, b) => sortKeyDate(b) - sortKeyDate(a))
  const effective = rawDates.length ? parseDate(rawDates[0]) : null

  const languages = {}
  const other = rec.other_languages || {}
  for (const [k, v] of Object.entries(other)) {
    const key = clean(k).toLowerCase()
    if (key && v) languages[key] = v
  }

  const mandatory = ['true', '1', 'yes'].includes(String(rec.field_mandatory ?? '').trim().toLowerCase())

  const out = {
    number,
    title,
    mandatory,
    series: seriesOf(number, clean(rec.form_prefix).toUpperCase()),
    category: clean(rec.form_category) || clean(rec.form_prefix_category),
    prefix: clean(rec.form_prefix).toUpperCase(),
    effective,
    effective_dates: rawDates,
    description: clean(rec.description),
    pdf_url: clean(rec.url),
    info_url: clean(rec.alias),
    languages: Object.keys(languages).sort(),
    language_urls: languages,
  }
  // Drop empties, matching the shipped corpus's extra shape.
  for (const [key, value] of Object.entries(out)) {
    if (value === '' || value == null || (Array.isArray(value) && value.length === 0) || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)) {
      delete out[key]
    }
  }
  return out
}

function build(records) {
  const byNumber = new Map()
  for (const rec of records) {
    const norm = normalize(rec)
    if (!norm) continue
    const prev = byNumber.get(norm.number)
    // Keep the richer record for duplicate numbers (more fields populated).
    if (!prev || Object.keys(norm).length > Object.keys(prev).length) byNumber.set(norm.number, norm)
  }
  return [...byNumber.values()].sort(
    (a, b) => String(a.series).localeCompare(String(b.series)) || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }),
  )
}

/** A normalized form -> one unified corpus record. */
function toUnifiedRecord(form, ordinal) {
  return {
    id: form.number,
    source_type: 'form',
    dataset: 'FORMS',
    record_kind: 'form',
    title: form.title,
    citation: form.number,
    text: form.description || '',
    url: form.pdf_url || '',
    history: '',
    ordinal,
    source_ordinal: ordinal,
    path: '',
    extra: {
      mandatory: Boolean(form.mandatory),
      ...(form.series ? { series: form.series } : {}),
      ...(form.category ? { category: form.category } : {}),
      ...(form.prefix ? { prefix: form.prefix } : {}),
      ...(form.effective ? { effective: form.effective } : {}),
      ...(form.effective_dates?.length ? { effective_dates: form.effective_dates } : {}),
      ...(form.info_url ? { info_url: form.info_url } : {}),
      ...(form.languages?.length ? { languages: form.languages } : {}),
      ...(form.language_urls && Object.keys(form.language_urls).length ? { language_urls: form.language_urls } : {}),
    },
    quality_flags: [],
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const outPath = args.out ? resolve(args.out) : ASSET_FILE

  const run = async () => {
    let records
    if (args.input) {
      records = JSON.parse(readFileSync(resolve(args.input), 'utf8'))
    } else {
      console.error(`fetching ${SOURCE_URL}`)
      records = await fetchJson(SOURCE_URL)
    }
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('unexpected payload: expected a non-empty JSON array')
    }

    const forms = build(records)
    const oldManifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
    const previousCount = oldManifest.datasets.find(d => d.file === ASSET)?.rows ?? 0
    if (forms.length < Math.max(1500, Math.floor(previousCount * 0.95))) {
      throw new Error('Forms count dropped unexpectedly; refusing to replace the catalog.')
    }
    for (const id of ['FL-116', 'DV-117', 'DV-205', 'FL-100', 'DV-110']) {
      const record = forms.find(f => f.number === id)
      if (!record?.effective || !record.pdf_url || !record.info_url) {
        throw new Error('Required source sentinel missing: ' + id)
      }
    }
    const verifiedAt = args.input ? args.verifiedAt : new Date().toISOString().slice(0, 10)
    if (!verifiedAt || !/^\d{4}-\d{2}-\d{2}$/.test(verifiedAt) || Number.isNaN(Date.parse(verifiedAt))) {
      throw new Error('An input snapshot requires --verified-at YYYY-MM-DD (actual retrieval date).')
    }
    const lines = forms.map((f, i) => JSON.stringify(toUnifiedRecord(f, i)))
    const payload = Buffer.from(lines.join('\n') + '\n', 'utf8')
    const gz = gzipSync(payload, { mtime: 0 })
    const sha = createHash('sha256').update(gz).digest('hex')

    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, gz.toString('base64'))

    if (!args.noManifest) {
      const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
      manifest.assets = manifest.assets || {}
      manifest.assets[ASSET] = [outPath === ASSET_FILE ? 'forms/FORMS.jsonl.gz.b64' : outPath.slice(CORPUS.length + 1)]
      manifest.datasets = (manifest.datasets || []).filter((d) => d.file !== ASSET)
      manifest.datasets.push({ file: ASSET, rows: forms.length, sha256: sha, source_url: SOURCE_URL, verified_at: verifiedAt })
      manifest.datasets.sort((a, b) => String(a.file).localeCompare(String(b.file)))
      writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n')
    }

    const categories = new Set(forms.map((f) => f.category).filter(Boolean))
    console.log(
      `wrote ${outPath === ASSET_FILE ? 'public/corpus/forms/FORMS.jsonl.gz.b64' : outPath} — ${forms.length} forms, ${categories.size} categories, sha256 ${sha.slice(0, 12)}`,
    )
  }

  run().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}

main()
