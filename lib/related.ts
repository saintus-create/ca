// The authority network: which sections reference which, which cases annotate
// a section, and which West's Digest topics cite the related case law.
//
// Everything here is offline — the graph is built from three shipped corpora:
//   library/CROSSREF.jsonl.gz   3,050 official FAM cross-references
//   cases/FAM_CASES.jsonl.gz    case annotations with linked_sections
//   library/wp-digest.jsonl.gz  West's Digest entries with reporter cites
//
// The agent tool find_related_authorities answers "what else talks about
// this?" without a network call, and the answer always names its sources.

import { loadDataset, type CorpusRecord } from './corpus-search.ts'

export interface ResolvedAuthority {
  code: string
  section: string
  citation: string
}

export interface RelatedItem {
  kind: 'cross_reference' | 'case' | 'digest_topic'
  citation: string
  title: string
  note: string
  url?: string
  via: string
}

export interface RelatedResult {
  resolved: ResolvedAuthority | null
  incoming: RelatedItem[]
  outgoing: RelatedItem[]
  cases: RelatedItem[]
  digestTopics: RelatedItem[]
}

const KNOWN_CODES = new Set([
  'BPC', 'CCP', 'CIV', 'COM', 'CONS', 'CORP', 'EDC', 'ELEC', 'EVID', 'FAM',
  'FGC', 'FIN', 'GOV', 'HNC', 'HSC', 'INS', 'LAB', 'MVC', 'PCC', 'PEN',
  'PRC', 'PROB', 'PUC', 'RTC', 'SHC', 'UIC', 'VEH', 'WAT', 'WIC',
])

const FULL_NAMES: Array<[RegExp, string]> = [
  [/family code/i, 'FAM'],
  [/penal code/i, 'PEN'],
  [/civil code/i, 'CIV'],
  [/code of civil procedure|code civ/i, 'CCP'],
  [/evidence code/i, 'EVID'],
  [/probate code/i, 'PROB'],
  [/government code/i, 'GOV'],
  [/corporations code/i, 'CORP'],
  [/business and professions code/i, 'BPC'],
  [/health and safety code/i, 'HSC'],
  [/welfare and institutions code/i, 'WIC'],
  [/vehicle code/i, 'VEH'],
]

/**
 * Parse "FAM 1600", "FAM § 1600", "Family Code 1600", "Section 1600" (with a
 * codeHint), or a bare section number when the code is unambiguous from
 * context. Returns null when nothing resolvable is present.
 */
export function parseAuthorityRef(input: string, codeHint?: string): ResolvedAuthority | null {
  const text = String(input || '').trim()
  if (!text) return null

  const explicit = /^([A-Za-z]{2,5})\s*(?:§|section)?\s*(\d+(?:\.\d+)*)$/i.exec(text)
  if (explicit) {
    const code = explicit[1].toUpperCase()
    if (KNOWN_CODES.has(code)) return { code, section: explicit[2], citation: `${code} § ${explicit[2]}` }
  }

  for (const [re, code] of FULL_NAMES) {
    const m = re.exec(text)
    if (m) {
      const rest = text.slice(m.index + m[0].length)
      const num = /(\d+(?:\.\d+)*)/.exec(rest)
      if (num) return { code, section: num[1], citation: `${code} § ${num[1]}` }
    }
  }

  const bare = /^(\d+(?:\.\d+)*)$/.exec(text)
  if (bare) {
    if (codeHint && KNOWN_CODES.has(codeHint.toUpperCase())) {
      const code = codeHint.toUpperCase()
      return { code, section: bare[1], citation: `${code} § ${bare[1]}` }
    }
    return { code: 'FAM', section: bare[1], citation: `FAM § ${bare[1]}` }
  }

  const loose = /(?:§|section)\s*(\d+(?:\.\d+)*)/i.exec(text)
  if (loose) {
    const code = codeHint && KNOWN_CODES.has(codeHint.toUpperCase()) ? codeHint.toUpperCase() : 'FAM'
    return { code, section: loose[1], citation: `${code} § ${loose[1]}` }
  }
  return null
}

// ------------------------------------------------------------------ the index

interface Index {
  incoming: Map<string, RelatedItem[]>
  outgoing: Map<string, RelatedItem[]>
  casesBySection: Map<string, RelatedItem[]>
  digestByCite: Map<string, RelatedItem[]>
}

let indexPromise: Promise<Index> | null = null

const key = (code: string, section: string) => `${code.toUpperCase()}:${section}`

/** Reporter cites normalize to a stem so "113 Cal.App.5th 1" style matches. */
function citeStem(citation: string): string | null {
  const m = /^(\d+)\s+(.*?)\s+(\d+)/.exec(String(citation || '').trim())
  if (!m) return null
  const reporter = m[2]
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, '')
  return `${reporter}:${m[3]}`
}

function linkOf(code: string, section: string): { code: string; section: string } | null {
  const raw = String(section || '').trim()
  const c = String(code || '').toLowerCase()
  if (c && c !== 'other' && KNOWN_CODES.has(c.toUpperCase())) return { code: c.toUpperCase(), section: raw }
  // "other" entries embed the full citation in the section string: "CCP 425.16"
  const m = /^([A-Za-z]{2,5})\s+(\d+(?:\.\d+)*)$/.exec(raw)
  if (m && KNOWN_CODES.has(m[1].toUpperCase())) return { code: m[1].toUpperCase(), section: m[2] }
  return null
}

async function buildIndex(): Promise<Index> {
  const index: Index = {
    incoming: new Map(),
    outgoing: new Map(),
    casesBySection: new Map(),
    digestByCite: new Map(),
  }

  const [xrefs, cases, digest] = await Promise.all([
    loadDataset('library/CROSSREF.jsonl.gz').catch(() => [] as CorpusRecord[]),
    loadDataset('cases/FAM_CASES.jsonl.gz').catch(() => [] as CorpusRecord[]),
    loadDataset('library/wp-digest.jsonl.gz').catch(() => [] as CorpusRecord[]),
  ])

  for (const rec of xrefs) {
    const extra = (rec as { extra?: Record<string, unknown> }).extra || {}
    const from = extra.from as { code?: string; section?: string } | undefined
    const to = extra.to as { code?: string; section?: string } | undefined
    if (!from?.code || !from?.section || !to?.code || !to?.section) continue
    // Incoming edge (X is cited by Y): show the citing section.
    const item: RelatedItem = {
      kind: 'cross_reference',
      citation: `${from.code} § ${from.section}`,
      title: String(rec.title || ''),
      note: String(rec.text || '').slice(0, 240),
      url: rec.url || undefined,
      via: `cites ${to.code} § ${to.section}`,
    }
    // Outgoing edge (X cites Y): show the cited section.
    const outItem: RelatedItem = {
      kind: 'cross_reference',
      citation: `${to.code} § ${to.section}`,
      title: String(rec.title || ''),
      note: String(rec.text || '').slice(0, 240),
      url: rec.url || undefined,
      via: `cited in ${from.code} § ${from.section}`,
    }
    const toKey = key(to.code, to.section)
    const fromKey = key(from.code, from.section)
    ;(index.incoming.get(toKey) || index.incoming.set(toKey, []).get(toKey)!).push(item)
    ;(index.outgoing.get(fromKey) || index.outgoing.set(fromKey, []).get(fromKey)!).push(outItem)
  }

  for (const rec of cases) {
    const extra = (rec as { extra?: Record<string, unknown> }).extra || {}
    const linked = Array.isArray(extra.linked_sections) ? (extra.linked_sections as Array<Record<string, unknown>>) : []
    const year = extra.year ? ` (${extra.year})` : ''
    const item: RelatedItem = {
      kind: 'case',
      citation: `${String(rec.title || rec.citation || 'case')}${year} ${rec.citation || ''}`.trim(),
      title: String(rec.title || ''),
      note: String(rec.text || '').slice(0, 240),
      url: rec.url || undefined,
      via: 'case annotation',
    }
    for (const l of linked) {
      const ref = linkOf(String(l.code || ''), String(l.section || ''))
      if (!ref) continue
      const k = key(ref.code, ref.section)
      ;(index.casesBySection.get(k) || index.casesBySection.set(k, []).get(k)!).push(item)
    }
    const stem = citeStem(String(rec.citation || ''))
    if (stem) {
      ;(index.digestByCite.get(stem) || index.digestByCite.set(stem, []).get(stem)!).push(item)
    }
  }

  for (const rec of digest) {
    const extra = (rec as { extra?: Record<string, unknown> }).extra || {}
    const cites = Array.isArray(extra.cites) ? (extra.cites as string[]) : []
    const headword = String(extra.headword || rec.title || '').trim()
    const page = extra.page ? `, p. ${extra.page}` : ''
    for (const cite of cites) {
      const stem = citeStem(cite)
      if (!stem) continue
      const item: RelatedItem = {
        kind: 'digest_topic',
        citation: headword || String(rec.title || ''),
        title: headword,
        note: `West's California Digest 2d topic citing ${cite}${page}`,
        url: undefined,
        via: "West's Digest",
      }
      ;(index.digestByCite.get(stem) || index.digestByCite.set(stem, []).get(stem)!).push(item)
    }
  }

  return index
}

function getIndex(): Promise<Index> {
  if (!indexPromise) indexPromise = buildIndex()
  return indexPromise
}

// ------------------------------------------------------------------- the API

/**
 * Everything the corpus knows that is connected to one authority: sections
 * that reference it, sections it references, case annotations linked to it,
 * and West's Digest topics that cite the connected case law.
 */
export async function findRelatedAuthorities(
  ref: ResolvedAuthority | string,
  opts: { limit?: number } = {},
): Promise<RelatedResult> {
  const resolved = typeof ref === 'string' ? parseAuthorityRef(ref) : ref
  const limit = opts.limit ?? 6
  if (!resolved) return { resolved: null, incoming: [], outgoing: [], cases: [], digestTopics: [] }

  const index = await getIndex()
  const k = key(resolved.code, resolved.section)
  const incoming = (index.incoming.get(k) || []).slice(0, limit)
  const outgoing = (index.outgoing.get(k) || []).slice(0, limit)
  const cases = (index.casesBySection.get(k) || []).slice(0, limit)

  // Digest topics reached through the cases annotated on this section.
  const digestTopics: RelatedItem[] = []
  const seenStems = new Set<string>()
  for (const rec of cases) {
    const stem = citeStem(rec.citation)
    if (!stem || seenStems.has(stem)) continue
    seenStems.add(stem)
    for (const d of index.digestByCite.get(stem) || []) {
      if (d.kind === 'digest_topic') digestTopics.push(d)
      if (digestTopics.length >= limit) break
    }
  }

  return { resolved, incoming, outgoing, cases, digestTopics: digestTopics.slice(0, limit) }
}

/** Render a RelatedResult as tool output for the model. */
export function formatRelatedAuthorities(result: RelatedResult): string {
  if (!result.resolved) {
    return 'Could not resolve an authority reference. Provide a citation such as "FAM 2030" or "Section 1600" with a code.'
  }
  const { resolved } = result
  const lines: string[] = [`Authorities connected to ${resolved.citation}:`, '']
  const section = (label: string, items: RelatedItem[]) => {
    if (!items.length) return
    lines.push(`${label} (${items.length}):`)
    for (const it of items) {
      lines.push(`- ${it.citation}${it.note ? ` — ${it.note}` : ''} [${it.via}]`)
    }
    lines.push('')
  }
  section('Referenced by', result.incoming)
  section('References', result.outgoing)
  section('Case annotations', result.cases)
  section("West's Digest topics", result.digestTopics)
  if (lines.length === 2) {
    lines.push('No connected authorities found in the local corpus for this section.')
  }
  return lines.join('\n').trim()
}
