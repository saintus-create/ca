// California Legislative Information corpus search.
//
// Reads the cleaned, unified corpus that lives in public/corpus as
// base64-encoded gzipped JSONL assets (see public/corpus/manifest.json,
// whose "assets" map lists the file(s) for each dataset; large datasets
// are split into .b64.partNNN chunks of one base64 stream). Datasets are
// decoded and cached on first use. This module is the data side of the
// California Law template: the agent reaches the corpus through the
// search_california_law tool, exactly the way it reaches the web
// through Firecrawl.
//
// Ranking is the multi-stage retrieval pipeline from lib/retrieval.ts
// (question interpretation, BM25 fused with metadata, pseudo-relevance
// expansion, reranking) — ported from the CALEGINFO retrieval work and
// adapted to the unified record shape.

import { readFile } from 'fs/promises'
import path from 'path'
import { gunzipSync } from 'zlib'
import {
  interpretQuery,
  hybridRetrieve,
  fuseEmbeddings,
  type QueryIntent,
  type Signals,
} from './retrieval.ts'
import { formNumsIn, isRepealedRecord, parseExtra } from './query-language.ts'
import { namedSections } from './research-evidence.ts'

export interface CorpusRecord {
  citation: string
  title: string
  text: string
  url?: string
  id?: string
  dataset?: string
  recordKind?: string
  path?: string
  history?: string
  extra?: Record<string, unknown>
  ordinal?: string | number
}

export interface CorpusHitProvenance {
  intent: QueryIntent
  mode: 'hybrid' | 'keyword'
  expandedTerms: string[]
  matchedExpansion: string[]
  signals: Signals
  repealed: boolean
}

export interface CorpusHit {
  dataset: string
  citation: string
  title: string
  url?: string
  snippet: string
  /** The record's own text (first 3000 chars), so a reader, human or model,
   *  sees the section itself and not only a window around the match. */
  text: string
  fullLength: number
  score: number
  history?: string
  /** How this hit was found: the retrieval stage outputs, for inspection. */
  provenance?: CorpusHitProvenance
}

const ACRONYMS = new Set(['DUI', 'DMV', 'DNA', 'HIV', 'AIDS', 'ADA', 'IRS', 'FBI', 'DOJ', 'OSHA', 'EPA', 'FTB', 'EDD', 'CHP'])

/** Corpus source titles are stored in all caps. For display, a title that is
 *  mostly uppercase is sentence cased; anything already mixed case is left
 *  exactly as written. */
export function displayTitle(title: string): string {
  if (!title) return title
  const letters = title.replace(/[^A-Za-z]/g, '')
  if (letters.length < 8) return title
  const upper = letters.replace(/[^A-Z]/g, '').length
  if (upper / letters.length < 0.8) return title
  const lowered = title.toLowerCase().replace(/\b([a-z])/, (m) => m.toUpperCase())
  return lowered.replace(/\b([a-z]{2,})\b/g, (w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w))
}

interface Manifest {
  assets: Record<string, string[]>
}

const CORPUS_DIR = path.join(process.cwd(), 'public', 'corpus')

let manifestCache: Manifest | null = null
const datasetCache = new Map<string, CorpusRecord[]>()

export async function readCorpusFile(rel: string): Promise<string> {
  // Preferred: the filesystem (local runs and any host with the repo on
  // disk). On serverless hosts public/ files are served as static
  // assets but are NOT present inside the function, so fall back to
  // fetching the file over HTTP from, in order: an explicit override,
  // this deployment's own production URL, and its deployment URL.
  //
  // Deliberately no third-party fallback: the corpus must come from this
  // deployment, never from an external repository, or the app would keep
  // working off a copy it does not control.
  try {
    return await readFile(path.join(CORPUS_DIR, rel), 'utf8')
  } catch {
    // fall through to HTTP
  }
  const bases: string[] = []
  if (process.env.CORPUS_BASE_URL) bases.push(process.env.CORPUS_BASE_URL)
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL)
    bases.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
  if (process.env.VERCEL_URL) bases.push(`https://${process.env.VERCEL_URL}`)

  let lastError: unknown = null
  for (const base of bases) {
    try {
      const res = await fetch(`${base}/corpus/${rel}`)
      if (res.ok) return await res.text()
      lastError = new Error(`${base}/corpus/${rel} -> HTTP ${res.status}`)
    } catch (e) {
      lastError = e
    }
  }
  throw new Error(
    `corpus file unavailable: ${rel} (${lastError instanceof Error ? lastError.message : 'no source reachable'})`
  )
}

export async function loadManifest(): Promise<Manifest> {
  if (!manifestCache) {
    const raw = await readCorpusFile('manifest.json')
    manifestCache = JSON.parse(raw) as Manifest
  }
  return manifestCache
}

// "law/PEN.jsonl.gz" -> "PEN"; "cases/FAM_CASES.jsonl.gz" -> "FAM_CASES"
export function codeOf(assetKey: string): string {
  const base = assetKey.split('/').pop() || assetKey
  return base.replace(/\.jsonl\.gz$/, '').replace(/\.json\.gz$/, '')
}

export async function loadDataset(assetKey: string): Promise<CorpusRecord[]> {
  const cached = datasetCache.get(assetKey)
  if (cached) return cached

  const manifest = await loadManifest()
  const files = manifest.assets[assetKey]
  if (!files || files.length === 0) return []

  let b64 = ''
  for (const f of files) {
    b64 += await readCorpusFile(f)
  }
  const text = gunzipSync(Buffer.from(b64.trim(), 'base64')).toString('utf8')

  const records: CorpusRecord[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line)
      records.push({
        citation: r.citation || '',
        title: r.title || '',
        text: r.text || '',
        url: r.url || undefined,
        id: r.id || undefined,
        dataset: r.dataset || undefined,
        recordKind: r.record_kind || undefined,
        path: r.path || undefined,
        history: r.history || undefined,
        extra: parseExtra(r.extra),
        ordinal: r.ordinal,
      })
    } catch {
      // skip malformed line (cleaning flags these upstream; never fatal)
    }
  }
  datasetCache.set(assetKey, records)
  return records
}

function snippetAround(text: string, terms: string[], width = 700): string {
  const lower = text.toLowerCase()
  let idx = -1
  for (const t of terms) {
    const i = lower.indexOf(t)
    if (i >= 0 && (idx < 0 || i < idx)) idx = i
  }
  if (idx < 0) return text.slice(0, width)
  const start = Math.max(0, idx - 120)
  const out = text.slice(start, start + width)
  return (start > 0 ? '...' : '') + out + (start + width < text.length ? '...' : '')
}

// Resolve which dataset asset keys to search. A specific code ("PEN",
// "FAM_CASES", or a full key like "law/PEN") limits the search to that
// dataset; otherwise the codes the question names come first, then a
// default priority pool of the codes people search most.
const DEFAULT_CODE_POOL = ['FAM', 'CCP', 'PEN', 'CIV', 'GOV', 'WIC', 'EVID', 'HSC', 'EDC', 'BPC', 'VEH', 'RPC']

async function resolveTargets(
  query: ReturnType<typeof interpretQuery>,
  datasetCode: string | undefined,
): Promise<{ keys: string[]; exhaustive: boolean }> {
  const manifest = await loadManifest()
  const keys = Object.keys(manifest.assets)
  if (datasetCode) {
    const want = datasetCode.trim().toLowerCase()
    const hit = keys.filter(
      (k) => codeOf(k).toLowerCase() === want || k.toLowerCase() === want || k.toLowerCase() === `${want}.jsonl.gz`
    )
    if (hit.length > 0) return { keys: hit, exhaustive: false }
    // An unknown scope must never silently broaden the search.
    return { keys: [], exhaustive: true }
  }

  const byCode = new Map(keys.map((k) => [codeOf(k), k]))
  const picked = new Set<string>()
  const formNums = formNumsIn(query.raw)

  // A named measure, rule number or form number routes to its dataset first.
  if (query.measures.length) {
    const bills = byCode.get('BILLS')
    if (bills) picked.add(bills)
  }
  if (query.ruleNums.length) {
    const rules = byCode.get('ROC')
    if (rules) picked.add(rules)
  }
  if (formNums.length) {
    const forms = byCode.get('FORMS')
    if (forms) picked.add(forms)
  }
  // "CACI 4100" / "jury instruction 100" routes to the CACI dataset.
  if (/\bcaci\b|\bcacis\b|jury instruction/i.test(query.raw) ||
      (query.intent === 'elements' && /\b(negligence|tort|damages|liability)\b/i.test(query.raw))) {
    const caci = byCode.get('CACI')
    if (caci) picked.add(caci)
    if (!query.codeHints.length && /\bnegligence\b/i.test(query.raw)) {
      const civil = byCode.get('CIV')
      if (civil) picked.add(civil)
    }
  }
  // Judicial-discipline questions route to the CJP published-records dataset.
  if (/\bcjp\b|judicial discipline|judicial misconduct|judge discipline/i.test(query.raw)) {
    const cjp = byCode.get('CJP')
    if (cjp) picked.add(cjp)
  }

  // Datasets named in the question (a code, ROC, ...) come first.
  let named = false
  for (const hint of query.codeHints) {
    const k = byCode.get(hint)
    if (k) {
      picked.add(k)
      named = true
    }
  }
  if (!named && !picked.size) {
    // Nothing named: a priority pool of the codes people search most keeps
    // per-query latency sane; searchCorpus widens to the full corpus when the
    // pool comes up thin.
    for (const c of DEFAULT_CODE_POOL) {
      const k = byCode.get(c)
      if (k) picked.add(k)
    }
  }
  return { keys: [...picked], exhaustive: false }
}

/** Exact-citation boosts: a named measure/rule/form number outranks ranking. */
function applyExactBoosts(
  docs: Array<{ abbr: string; r: Record<string, unknown>; score: number }>,
  plan: ReturnType<typeof interpretQuery>,
): void {
  const normMeasure = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  for (const d of docs) {
    const citation = String(d.r.citation || '').toLowerCase()
    const id = String((d.r as { id?: unknown }).id || '').toLowerCase()
    for (const m of plan.measures) {
      const nm = normMeasure(m)
      if (citation.includes(nm) || id.includes(`:${nm}`) || id.includes(nm.replace(' ', ''))) {
        d.score += 50
      }
    }
    for (const n of plan.ruleNums) {
      if (citation.includes(`rule ${n}`) || citation.endsWith(` ${n}`)) d.score += 40
    }
    for (const f of formNumsIn(plan.raw)) {
      if (citation === f.toLowerCase() || id === f.toLowerCase()) d.score += 60
    }
  }
  docs.sort((a, b) => b.score - a.score)
}

export async function searchCorpus(query: string, datasetCode?: string, limit = 5): Promise<CorpusHit[]> {
  const plan = interpretQuery(query)
  const hasSignal =
    plan.terms.length > 0 || plan.measures.length > 0 || plan.ruleNums.length > 0 || formNumsIn(query).length > 0
  if (!hasSignal) return []

  const { keys } = await resolveTargets(plan, datasetCode)

  const pool: Array<{ abbr: string; r: Record<string, unknown> }> = []
  const collect = async (assetKeys: string[]) => {
    for (const key of assetKeys) {
      const records = await loadDataset(key)
      for (const r of records) pool.push({ abbr: codeOf(key), r: r as unknown as Record<string, unknown> })
    }
  }
  await collect(keys)

  const retrieval = hybridRetrieve(pool, plan, {
    limit: Math.max(limit * 4, 16),
    expand: true,
  })
  let docs = retrieval.docs
  const expandedTerms = retrieval.expandedTerms

  // An explicit CACI number is a direct authority lookup, not a fuzzy
  // topic search. Pull the exact instruction into the candidate set before
  // semantic/lexical ranking so a common word such as "negligence" cannot
  // displace the requested instruction.
  const caciRef = query.match(/\bcaci\s*(?:no\.?\s*)?(\d+[a-z]?)\b/i)
  if (caciRef) {
    const wanted = caciRef[1].toLowerCase()
    const exact = pool.filter(({ r }) => {
      const citation = String(r.citation || '').toLowerCase().replace(/[^a-z0-9]/g, '')
      return citation.includes('cacino' + wanted) || citation.includes('caci' + wanted)
    })
    if (exact.length) {
      const exactIds = new Set(exact.map(({ r }) => String(r.id || r.citation || '')))
      const alreadyRanked = docs.filter(({ r }) => exactIds.has(String(r.id || r.citation || '')))
      const direct = exact
        .filter(({ r }) => !alreadyRanked.some((hit) => String(hit.r.id || hit.r.citation || '') === String(r.id || r.citation || '')))
        .map((hit) => ({
          ...hit,
          score: 1000,
          signals: { bm25: 0, expansion: 0, phrase: 0, definition: 0, metadata: 0, rerank: 0 },
          matchedExpansion: [],
        }))
      docs = [...alreadyRanked, ...direct, ...docs.filter(({ r }) => !exactIds.has(String(r.id || r.citation || '')))]
    }
  }

  let scored = docs.map((d) => ({ ...d })) as Array<{
    abbr: string
    r: Record<string, unknown>
    score: number
    signals: Signals
    matchedExpansion: string[]
  }>
  applyExactBoosts(scored, plan)

  // Dense semantic fusion is applied to the final candidate pool when an
  // embeddings endpoint is configured. The lexical pipeline remains the
  // deterministic fallback when no endpoint is available or it fails.
  scored = await fuseEmbeddings(scored, query)

  // An explicitly named code section is an exact lookup. References to that
  // number inside other sections must never displace the requested record.
  const named = namedSections(query).filter((ref) => !datasetCode || datasetCode.toUpperCase() === ref.code)
  if (named.length) {
    const exact = pool.filter(({ abbr, r }) => named.some((ref) =>
      abbr === ref.code && String(r.citation).toUpperCase() === `${ref.code} § ${ref.section}`.toUpperCase()
    ))
    const exactKeys = new Set(exact.map(({ abbr, r }) => `${abbr}:${r.citation}`))
    const direct = exact.map((d) => ({
      ...d, score: 1000, signals: { bm25: 0, expansion: 0, phrase: 0, definition: 0, metadata: 0, rerank: 0 },
      matchedExpansion: [] as string[],
    }))
    scored = [...direct, ...scored.filter((d) => !exactKeys.has(`${d.abbr}:${String(d.r.citation)}`))]
  }

  // Broad research benefits from more than one source family. Preserve exact
  // matches first, then cap each dataset before filling remaining slots.
  if (!datasetCode && !named.length && scored.length > limit) {
    const counts = new Map<string, number>()
    const primary: typeof scored = []
    const overflow: typeof scored = []
    for (const doc of scored) {
      const count = counts.get(doc.abbr) ?? 0
      if (count < 3) {
        primary.push(doc)
        counts.set(doc.abbr, count + 1)
      } else overflow.push(doc)
    }
    scored = [...primary, ...overflow]
  }

  const hits: CorpusHit[] = scored.slice(0, limit).map((d) => {
    const text = String(d.r.text || '')
    return {
      dataset: d.abbr,
      citation: String(d.r.citation || ''),
      title: String(d.r.title || ''),
      url: d.r.url ? String(d.r.url) : undefined,
      snippet: snippetAround(text, plan.terms),
      text: text.slice(0, 3000),
      fullLength: text.length,
      score: d.score,
      history: d.r.history ? String(d.r.history) : undefined,
      provenance: {
        intent: plan.intent,
        mode: plan.mode,
        expandedTerms,
        matchedExpansion: d.matchedExpansion,
        signals: d.signals,
        repealed: isRepealedRecord(d.r),
      },
    }
  })
  return hits
}

export async function executeCorpusSearch(
  query: string,
  datasetCode?: string,
  limit = 5
): Promise<{ content: string }> {
  try {
    const hits = await searchCorpus(query, datasetCode, limit)
    if (hits.length === 0) {
      return { content: 'No matching records found in the California Legislative Information corpus.' }
    }
    const lines = hits.map((h, i) => {
      const repealed = h.provenance?.repealed ? ' (REPEALED)' : ''
      const head = `[${i + 1}] ${h.citation || displayTitle(h.title)}${repealed}, ${h.dataset}${h.title && h.citation ? `: ${displayTitle(h.title)}` : ''}${
        h.url ? `\nSource: ${h.url}` : ''
      }`
      // Give the model the section text, not just the window around the
      // match. When the record runs past the carried text and the match sits
      // beyond it, include the match window too.
      let body = h.text
      if (h.fullLength > h.text.length && !h.text.includes(h.snippet.replace(/^\.\.\.|\.\.\.$/g, '').slice(0, 60))) {
        body = `${h.text}\n[match window] ${h.snippet}`
      }
      const history = h.history ? `\nHistory: ${String(h.history).slice(0, 200)}` : ''
      return `${head}${history}\n${body}`
    })
    const expanded = hits[0]?.provenance?.expandedTerms ?? []
    const provenance = expanded.length
      ? `\n\nSearch pipeline: hybrid retrieval (BM25 + metadata), reranked. Expanded terms mined from the first pass: ${expanded.join(', ')}.`
      : ''
    return {
      content: `California Legislative Information corpus results for "${query}":\n\n${lines.join('\n\n')}${provenance}`,
    }
  } catch (error) {
    return {
      content: `Error searching California corpus: ${error instanceof Error ? error.message : 'Unknown error'}`,
    }
  }
}
