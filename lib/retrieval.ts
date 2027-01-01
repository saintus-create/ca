import { serverKeysAllowed } from './public-api.ts'
/**
 * Multi-stage retrieval for the California corpus.
 *
 * Treats retrieval as a search-engine problem rather than a single vector lookup:
 *
 *   Stage 1  Question interpretation    — parse terms, phrases, intent, code hints
 *   Stage 2  Hybrid retrieval           — BM25 lexical scoring fused with metadata
 *   Stage 3  Query enrichment (PRF)     — mine *discriminative* expansion terms from
 *                                         the top of the first pass, SPLADE-style,
 *                                         and feed them back as an inspectable
 *                                         expanded query
 *   Stage 4  Reranking                  — an IDF-weighted cross-encoder-style pass
 *                                         over the top candidates (optional LLM hook)
 *   Stage 5  Natural-language screening — include/exclude criteria over the set
 *   Stage 6  Structured records         — citations, passages, and score provenance
 *
 * Deterministic and key-free: for a fixed corpus and query the ranking is
 * reproducible and the expanded terms are returned for inspection. Optional dense
 * embedding / LLM-rerank stages activate only when an endpoint is configured.
 *
 * Ported from CALEGINFO's agent/lib/retrieval.ts and adapted to the unified
 * corpus record shape (record_kind/path/extra instead of kind/division/...).
 */

import {
  BOILERPLATE,
  STOP,
  countTerm,
  extractCodeHints,
  isRepealedRecord,
  norm,
  ruleNumsIn,
  stem,
  termHits,
  termsOf,
  tokens,
  measuresIn,
} from './query-language.ts'

// ------------------------------------------------------- stage 1: interpretation

export type QueryIntent =
  | 'definition'
  | 'elements'
  | 'procedure'
  | 'interpretation'
  | 'comparison'
  | 'general'

export interface QueryPlan {
  raw: string
  terms: string[]
  phrases: string[]
  intent: QueryIntent
  codeHints: string[]
  sectionRefs: string[]
  measures: string[]
  ruleNums: string[]
  mode: 'hybrid' | 'keyword'
}

// Everyday words vs the words the statutes actually use.
//
// Pen. Code 802(a) answers a "misdemeanor" limitations question without ever
// saying "misdemeanor" — it says "an offense not punishable by ... imprisonment
// in the state prison". A keyword search for the user's word therefore cannot
// reach the section that answers the question, and a neighbouring provision (the
// felony rule in 801, which does say "imprisonment in the state prison") wins on
// term overlap. Measured: that produced a confident, cited, wrong answer —
// "three years" for a misdemeanor. These map the everyday term to the statutory
// phrasing so the right section is reachable.
const LEGAL_EQUIVALENTS: Array<[RegExp, string[]]> = [
  [
    /\bmisdemeanou?rs?\b/i,
    ['not punishable by imprisonment in the state prison', 'imprisonment in the county jail'],
  ],
  [/\bfelon(?:y|ies)\b/i, ['punishable by imprisonment in the state prison']],
  [/\bstatute of limitations\b/i, ['shall be commenced within', 'commenced within']],
  [/\bdeadline\b/i, ['shall be filed within', 'no later than']],
  [/\bnotice\b/i, ['written notice', 'reasonable notice']],
  // The Health & Safety Code says "cannabis" (as in "possession of cannabis"
  // or "use of cannabis"); people ask about "marijuana". Both the single term
  // and the statutory phrases are needed: the phrase is what lets a cross-code
  // rerank see that a cannabis-possession section answers a marijuana question.
  [/\bmarijuana\b|\bmarihuana\b/i, ['cannabis', 'cannabis possession', 'use of cannabis']],
  // The Probate Code says "intestate"; people say "dies without a will".
  [/\bwithout (?:a |any )?will\b/i, ['intestate']],
  // The Evidence Code describes the "excited utterance" exception as a
  // statement made "under the stress of excitement" about a "startling event".
  [/\bexcited utterance\b/i, ['stress of excitement', 'startling event']],
  // The Probate Code speaks of "intestate share" and "surviving spouse";
  // people ask who "inherits".
  [/\binherits?\b|\binheritanc(?:e|es)\b/i, ['intestate share', 'surviving spouse']],
]

export function interpretQuery(
  question: string,
  opts: { codes?: string[]; mode?: 'hybrid' | 'keyword' } = {},
): QueryPlan {
  const raw = String(question || '')
  const lower = raw.toLowerCase()

  // Statutory phrasings lead: they are the highest-value signal for the
  // section that actually answers the question. Computed first, because both
  // the intent classifier and the phrase list consult them.
  const equivalents = LEGAL_EQUIVALENTS.filter(([re]) => re.test(lower)).flatMap(([, extra]) => extra)
  // Single-word equivalents ("marijuana" -> "cannabis") are search terms in
  // their own right: they must reach BM25 and the reranker's coverage, not
  // just phrase matching.
  const singleWord = equivalents.filter((e) => /^[a-z]+$/.test(e))
  const multiWord = equivalents.filter((e) => !/^[a-z]+$/.test(e))
  // The statute-side phrasings a question's words are equivalent TO. When the
  // question says "marijuana possession", the sections that answer it say
  // "possession of cannabis" — those phrasings must join the phrase list or
  // the reranker never sees the synonym match.
  const synonymWords = new Set([...termsOf(raw), ...singleWord])
  const synonymPhrases: string[] = []
  for (const eq of multiWord) {
    const eqWords = eq.split(' ')
    if (eqWords.some((w) => synonymWords.has(w))) synonymPhrases.push(eq)
  }

  const rawTerms = termsOf(raw).filter((t) => !BOILERPLATE.has(t) && !STOP.has(t))
  // Research instructions describe the task, not the legal topic.
  const taskWords = new Set(['element', 'elements', 'requirements', 'requirement', 'prove', 'proof', 'explain', 'anything', 'something'])
  const topical = rawTerms.filter((t) => !taskWords.has(t))
  const terms = topical.length ? topical : rawTerms

  const words = norm(raw).split(' ').filter(Boolean)
  const phrases: string[] = []
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i]
    const b = words[i + 1]
    if (
      a.length > 3 &&
      b.length > 3 &&
      !STOP.has(a) &&
      !STOP.has(b) &&
      !BOILERPLATE.has(a) &&
      !BOILERPLATE.has(b)
    ) {
      phrases.push(`${a} ${b}`)
      const c = words[i + 2]
      if (c && c.length > 3 && !STOP.has(c) && !BOILERPLATE.has(c)) phrases.push(`${a} ${b} ${c}`)
    }
  }

  const intent: QueryIntent =
    /\b(elements?|consists? of|what are the requirements|to prove|prima facie)\b/i.test(lower)
      ? 'elements'
      : /\b(difference|versus|vs\.?|compare|distinguish)\b/i.test(lower)
        ? 'comparison'
        : /\b(deadline|file|filing|serv(e|ice)|notice|hearing|motion|procedure|appeal|continuance|discovery|venue)\b/i.test(
              lower,
            )
          ? 'procedure'
          : /\b(define|definition|mean(s|ing)?|what is|what's|include)\b/i.test(lower)
            ? 'definition'
            : /\b(interpret|court|held|hold|apply|construe|case law)\b/i.test(lower)
              ? 'interpretation'
              : 'general'

  const hinted = new Set<string>(extractCodeHints(raw))
  for (const c of opts.codes || []) hinted.add(c.toUpperCase())

  const sectionRefs = Array.from(
    new Set((raw.match(/(?:§|section)\s*(\d+[\w.-]*)/gi) || []).map((s) => s.replace(/.*?(\d)/, '$1'))),
  )

  // Statutory phrasings lead: they must survive the slice below.
  const allTerms = Array.from(new Set([...terms, ...singleWord]))

  return {
    raw,
    terms: allTerms,
    phrases: Array.from(new Set([...synonymPhrases, ...multiWord, ...phrases])).slice(0, 14),
    intent,
    codeHints: Array.from(hinted),
    sectionRefs,
    measures: measuresIn(raw),
    ruleNums: ruleNumsIn(raw),
    mode: opts.mode || 'hybrid',
  }
}

// ------------------------------------------------ stage 2: hybrid retrieval (BM25)

export interface Signals {
  bm25: number
  expansion: number
  phrase: number
  definition: number
  metadata: number
  rerank: number
}

export interface RetrievedDoc<R extends object = Record<string, unknown>> {
  abbr: string
  r: R
  score: number
  signals: Signals
  matchedExpansion: string[]
}

const K1 = 1.2
const B = 0.75

function historyYear(r: Record<string, unknown>): number | null {
  const years = (String(r.history || '').match(/\b(1[89]\d{2}|20\d{2})\b/g) || [])
    .map(Number)
    .filter((y) => y >= 1850 && y <= 2100)
  return years.length ? Math.max(...years) : null
}

// Words too generic to identify a definition or carry topical weight on their
// own. They stay in the query (they may be the only terms a question has),
// but they never trigger the quoted-definition boost.
const GENERIC_TERMS = new Set([
  'adult', 'age', 'action', 'case', 'court', 'day', 'judge', 'law', 'legal',
  'minor', 'money', 'party', 'person', 'property', 'reason', 'right', 'statement',
  'time', 'writing', 'year',
])

function isDefinitionText(t: string): boolean {
  return (
    t.includes('means any of the following') ||
    /[\u201c"][^\u201d"]{1,60}[\u201d"]\s+means\s/.test(t) ||
    (/\bmeans\b/.test(t) && /\b(as used in|for purposes of|in this (chapter|article|part|division|title))\b/.test(t))
  )
}

interface Cand {
  abbr: string
  r: Record<string, unknown>
  hay: string
  len: number
  tf: Map<string, number>
}

// Normalising ~100k statute records per query is the single most expensive
// step; records are stable objects (cached per dataset by corpus-search), so
// the normalised haystack is computed once per record and kept here.
interface RecordView {
  hay: string
  len: number
}
const viewCache = new WeakMap<object, RecordView>()

// Corpus texts carry incidental markup — ROC rule records keep bold markers
// ("**(a) Normal time**"), leginfo scrapes keep HTML entities. The markup is
// noise to BM25 and can even fake a quoted-definition pattern, so it is
// stripped once at view-build time.
function stripMarkup(s: string): string {
  return s
    .replace(/<[^>]{1,120}>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#\d+;/g, ' ')
    .replace(/\*\*|__|`/g, '')
}

function viewOf(r: Record<string, unknown>): RecordView {
  const cached = viewCache.get(r)
  if (cached) return cached
  // Structural headings matter: a section is retrievable by the topic words of
  // the division/part/title/chapter/article it sits under, not just its own
  // text. The unified corpus carries the full structural chain in `path`.
  const structural = [r.path, r.division, r.part, r.title, r.chapter, r.article]
    .map((x) => String(x || ''))
    .filter(Boolean)
    .join(' ')
  const hay = norm(`${String(r.citation || '')} ${structural} ${stripMarkup(String(r.text || ''))}`)
  const view = { hay, len: hay.length }
  viewCache.set(r, view)
  return view
}

export function hybridRetrieve<R extends object>(
  records: Array<{ abbr: string; r: R }>,
  plan: QueryPlan,
  opts: { limit?: number; rerankPool?: number; expand?: boolean; rerank?: boolean } = {},
): { docs: RetrievedDoc<R>[]; expandedTerms: string[]; stats: Record<string, number> } {
  const limit = opts.limit ?? 16
  const rerankPool = opts.rerankPool ?? Math.max(100, limit * 6)
  const doExpand = opts.expand !== false && plan.mode === 'hybrid'
  const doRerank = opts.rerank !== false

  const qterms = Array.from(new Set(plan.terms))
  const df = new Map<string, number>()
  let nDocs = 0
  let totalLen = 0
  const cands: Cand[] = []

  for (const { abbr, r: raw } of records) {
    const r = raw as Record<string, unknown>
    if (!r.text) continue
    // Heading records are structure, not answerable sections. Other record
    // kinds (rule, bill, form, case_annotation, ...) are searchable as-is.
    const kind = String(r.record_kind ?? r.kind ?? '')
    if (kind === 'heading') continue
    const view = viewOf(r)
    nDocs++
    totalLen += view.len

    const tf = new Map<string, number>()
    for (const t of qterms) {
      const n = termHits(view.hay, t)
      if (n > 0) {
        tf.set(t, n)
        df.set(t, (df.get(t) || 0) + 1)
      }
    }
    if (tf.size) cands.push({ abbr, r, hay: view.hay, len: view.len, tf })
  }

  const avgdl = nDocs ? totalLen / nDocs : 1
  const idfOf = (t: string) => {
    const d = df.get(t) || 0
    return Math.log(1 + (nDocs - d + 0.5) / (d + 0.5))
  }

  const scored = cands.map((c) => {
    let bm25 = 0
    for (const [t, f] of c.tf) {
      const denom = f + K1 * (1 - B + (B * c.len) / avgdl)
      bm25 += idfOf(t) * ((f * (K1 + 1)) / denom)
    }
    let phrase = 0
    for (const p of plan.phrases) {
      // Phrases match their plural form too: "best interest" must reach a
      // statute that says "best interests".
      const raw = Math.max(countTerm(c.hay, p, 3), countTerm(c.hay, `${p}s`, 3))
      // Saturating: the second occurrence of a phrase is worth as much as the
      // third. Boilerplate equivalents ("every person who") repeat across
      // hundreds of sections and must not drown out the query's own terms,
      // while a section that genuinely lives on one phrase still ranks.
      const n = Math.min(raw, 2)
      if (raw > 0) phrase += 4 + Math.min(6, p.split(' ').length * 2) * n
    }
    phrase = Math.min(phrase, 30)
    const textLower = String(c.r.text || '').toLowerCase()
    // A section that defines one of the query's terms in quotes is the
    // definition being asked for — when the question asks for a definition.
    // Otherwise it is a useful adjacent authority, not the answer: the
    // weighted boost is intent-aware, and generic words ("adult", "person",
    // "law") never earn it because dozens of unrelated chapters define them.
    const quotedDefinition = qterms.some(
      (t) =>
        !GENERIC_TERMS.has(t) &&
        (textLower.includes(`\u201c${t}\u201d means`) || textLower.includes(`"${t}" means`)),
    )
    const definition =
      (isDefinitionText(textLower) && plan.intent !== 'definition' ? 5 : 0) +
      (quotedDefinition ? (plan.intent === 'definition' ? 10 : 3) : 0) +
      // A statute that opens with the query term — "Robbery is the felonious
      // taking..." — is definitional for that term even without "means".
      // Only the opening counts, and only when the question asks for a
      // definition: a rule that opens "Time for appealing..." must not earn
      // the boost when the query merely mentions "time".
      (plan.intent === 'definition' &&
        qterms.some((t) => {
          const st = stem(t)
          const head = textLower.slice(0, 240)
          return (
            head.includes(`${t} is `) ||
            (st !== t && head.includes(`${st} is `)) ||
            head.includes(`${t}s is `)
          )
        })
        ? 8
        : 0)
    let metadata = 0
    if (plan.codeHints.includes(c.abbr)) metadata += 8
    // A topic named in the record's heading is stronger evidence of relevance
    // than an incidental mention in a long provision.
    const heading = norm(String(c.r.title || ''))
    const headingHits = qterms.filter((term) => termHits(heading, term, 1) > 0).length
    if (headingHits) metadata += 6 * headingHits / Math.max(1, qterms.length)
    if (plan.intent === 'elements' && c.abbr === 'CACI' && headingHits &&
        /essential factual elements/i.test(heading)) {
      metadata += Math.max(0, 18 - String(c.r.title || '').split(/[—–]/).length * 3)
    }
    const yr = historyYear(c.r)
    if (yr) metadata += Math.max(0, (yr - 1950) / 15)
    if (isRepealedRecord(c.r)) metadata -= 5
    return {
      abbr: c.abbr,
      r: c.r,
      hay: c.hay,
      base: bm25 + phrase + definition + metadata,
      signals: { bm25, expansion: 0, phrase, definition, metadata, rerank: 0 } as Signals,
      matchedExpansion: [] as string[],
    }
  })

  scored.sort((a, b) => b.base - a.base)

  // ---- Stage 3: query enrichment (discriminative pseudo-relevance terms)
  let expandedTerms: string[] = []
  if (doExpand && scored.length > 3) {
    const top = scored.slice(0, Math.min(25, scored.length))
    const poolDf = new Map<string, number>()
    const qset = new Set(qterms.flatMap((t) => [t, stem(t)]))
    for (const d of top) {
      for (const tok of new Set(tokens(String(d.r.text || '')))) {
        if (qset.has(tok) || qset.has(stem(tok))) continue
        if (STOP.has(tok) || BOILERPLATE.has(tok)) continue
        if (/^\d+$/.test(tok)) continue
        poolDf.set(tok, (poolDf.get(tok) || 0) + 1)
      }
    }
    const poolSize = top.length
    expandedTerms = Array.from(poolDf.entries())
      // keep terms that recur across several top docs but are not universal —
      // discriminative topical terms, never boilerplate or one-off noise
      .filter(([, n]) => n >= 3 && n <= Math.floor(poolSize * 0.4))
      .map(([t, n]) => ({ t, w: Math.log(poolSize / n) }))
      .sort((a, b) => b.w - a.w || a.t.localeCompare(b.t))
      .slice(0, 6)
      .map((x) => x.t)

    if (expandedTerms.length) {
      for (const d of scored) {
        let ex = 0
        for (const t of expandedTerms) {
          if (termHits(d.hay, t, 2) > 0) {
            ex += 1
            d.matchedExpansion.push(t)
          }
        }
        d.signals.expansion = ex
        d.base += ex * 1.0 // modest: enrichment must not outvote the query terms
      }
      scored.sort((a, b) => b.base - a.base)
    }
  }

  // ---- Stage 4: reranking (IDF-weighted, cross-encoder style)
  const pool = scored.slice(0, rerankPool)
  if (doRerank && pool.length) {
    const maxBase = Math.max(...pool.map((d) => d.base)) || 1
    const totalIdf = qterms.reduce((s, t) => s + idfOf(t), 0) || 1
    for (const d of pool) {
      // IDF-weighted coverage: matching a rare query term counts far more
      let covered = 0
      for (const t of qterms) if (termHits(d.hay, t, 1) > 0) covered += idfOf(t)
      const coverage = covered / totalIdf

      // proximity: tightest window between distinct query terms
      const positions: number[] = []
      for (const t of qterms) {
        const st = stem(t)
        const i = d.hay.indexOf(st)
        if (i !== -1) {
          positions.push(i)
          continue
        }
        // Unstemmed synonym fallback: "marijuana" and "cannabis" never
        // co-occur in one section, but a section saying "possession of
        // cannabis" must still show its terms tightly clustered.
        const j = d.hay.indexOf(t)
        if (j !== -1) positions.push(j)
      }
      let proximity = 0
      if (positions.length >= 2) {
        positions.sort((a, b) => a - b)
        let minSpan = Infinity
        for (let i = 1; i < positions.length; i++) minSpan = Math.min(minSpan, positions[i] - positions[i - 1])
        proximity = 1 / (1 + minSpan / 80)
      }
      const title = norm(String(d.r.title || ''))
      const titleHit = qterms.some((t) => title.includes(t)) ? 1 : 0

      const rerank = 0.6 * coverage + 0.25 * proximity + 0.15 * titleHit
      d.signals.rerank = Number(rerank.toFixed(4))
      d.base = 0.8 * (d.base / maxBase) + 0.2 * rerank
    }
    pool.sort(
      (a, b) => b.base - a.base || String(a.r.citation || '').localeCompare(String(b.r.citation || '')),
    )
  }

  return {
    docs: pool.slice(0, limit).map((d) => ({
      abbr: d.abbr,
      r: d.r as unknown as R,
      score: Number(d.base.toFixed(4)),
      signals: d.signals,
      matchedExpansion: d.matchedExpansion,
    })),
    expandedTerms,
    stats: { scanned: nDocs, candidates: cands.length, reranked: pool.length },
  }
}

// ------------------------------------------------- stage 5: screening

export interface ScreenCriteria {
  include?: string[]
  exclude?: string[]
}

export function screenDocs<R extends object>(docs: RetrievedDoc<R>[], criteria: ScreenCriteria): RetrievedDoc<R>[] {
  const inc = (criteria.include || []).map((c) => termsOf(c)).filter((t) => t.length)
  const exc = (criteria.exclude || []).map((c) => termsOf(c)).filter((t) => t.length)
  if (!inc.length && !exc.length) return docs
  return docs.filter((d) => {
    const rec = d.r as Record<string, unknown>
    const hay = norm(`${String(rec.text || '')} ${String(rec.citation || '')}`)
    for (const group of exc) if (group.some((t) => termHits(hay, t, 1) > 0)) return false
    for (const group of inc) if (!group.some((t) => termHits(hay, t, 1) > 0)) return false
    return true
  })
}

// ---------------------------------------- optional dense / LLM hooks (key-free fallback)

export function embeddingsConfigured(): boolean {
  return serverKeysAllowed() && Boolean(process.env.EMBEDDING_API_BASE && (process.env.EMBEDDING_API_KEY || process.env.OPENAI_API_KEY))
}

export function llmRerankConfigured(): boolean {
  return (
    serverKeysAllowed() && process.env.RETRIEVAL_LLM_RERANK === '1' &&
    Boolean(process.env.SARVAM_API_KEY || process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY)
  )
}

/** Optional dense fusion — no-op unless an embeddings endpoint is configured. */
export async function fuseEmbeddings<R extends object>(
  docs: RetrievedDoc<R>[],
  query: string,
  weight = 0.35,
): Promise<RetrievedDoc<R>[]> {
  if (!embeddingsConfigured() || !docs.length) return docs
  try {
    const base = process.env.EMBEDDING_API_BASE as string
    const model = process.env.EMBEDDING_MODEL || 'text-embedding-3-small'
    const key = (process.env.EMBEDDING_API_KEY || process.env.OPENAI_API_KEY) as string
    const texts = [query, ...docs.map((d) => String((d.r as Record<string, unknown>).text || '').slice(0, 2000))]
    const res = await fetch(`${base.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, input: texts }),
      signal: AbortSignal.timeout(Number.parseInt(process.env.EMBEDDING_TIMEOUT_MS || '', 10) || 2500),
    })
    if (!res.ok) return docs
    const json = (await res.json()) as { data?: Array<{ embedding: number[] }> }
    const vecs = json.data?.map((d) => d.embedding) || []
    if (
      vecs.length !== texts.length ||
      !vecs[0]?.length ||
      !vecs.every((v) => Array.isArray(v) && v.length === vecs[0].length && v.every(Number.isFinite))
    ) return docs
    const cos = (a: number[], b: number[]) => {
      let s = 0
      let na = 0
      let nb = 0
      for (let i = 0; i < a.length; i++) {
        s += a[i] * b[i]
        na += a[i] * a[i]
        nb += b[i] * b[i]
      }
      return s / (Math.sqrt(na) * Math.sqrt(nb) || 1)
    }
    const qv = vecs[0]
    return docs
      .map((d, i) => ({
        ...d,
        score: Number(((1 - weight) * d.score + weight * cos(qv, vecs[i + 1])).toFixed(4)),
      }))
      .sort((a, b) => b.score - a.score)
  } catch {
    return docs
  }
}
