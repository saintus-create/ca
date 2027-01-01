import { fetchOfficialStatutes } from './official-statutes.ts'
import { publicServerKey } from './public-api.ts'
import { versionNote, versionRank } from './statute-version.ts'
import { statutoryCitation, statuteUrl } from './research-evidence.ts'
// Dataset-specific search over the unified corpus: legislation (bills),
// Judicial Council forms, Rules of Court, case annotations (+ live CourtListener
// opinions), exact section lookup, and live bill detail from leginfo via
// Firecrawl. Ported from CALEGINFO's agent tools and lib/engine.js, adapted to
// the cleaned unified record shape (extra.* holds per-dataset detail).
//
// Every function returns the { content } string the agent loop feeds back to
// the model, matching the executeCorpusSearch contract.

import { codeOf, loadDataset, loadManifest, type CorpusRecord } from './corpus-search.ts'
import { parseAuthorityRef } from './related.ts'
import { hybridRetrieve, interpretQuery } from './retrieval.ts'
import {
  CODE_NAMES,
  billSessionIn,
  normalizeFormNumber,
  formNumsIn,
  formSeries,
  isRepealedRecord,
  measuresIn,
  termsOf,
  parseExtra,
} from './query-language.ts'

// ------------------------------------------------------------------ forms

// Topic -> canonical form series. A hit gives the series' forms a small boost
// so "proof of service" surfaces the POS family and "divorce" the FL family.
const SERIES_HINTS: Array<[RegExp, string]> = [
  [/\bproof of service|service of process\b/i, 'POS'],
  [/\bfee waiver|waive (the )?court fees\b/i, 'FW'],
  [/\bunlawful detainer|eviction\b/i, 'UD'],
  [/\bsmall claims\b/i, 'SC'],
  [/\bname change\b/i, 'NC'],
  [/\bdomestic violence|restraining order\b/i, 'DV'],
  [/\bcivil harassment\b/i, 'CH'],
  [/\bguardianship|guardian of (a|the) (minor|person)\b/i, 'GC'],
  [/\bdecedent|probate|estate of a deceased\b/i, 'DE'],
  [/\badoption|adopt a child\b/i, 'ADOPT'],
  [/\btraffic (ticket|citation|court|violator)\b/i, 'TR'],
  [/\bexpung|dismiss (a|my) conviction|clean (my )?record\b/i, 'CR'],
  [/\bdissolution of marriage|divorce\b/i, 'FL'],
  [/\bchild custody|visitation\b/i, 'FL'],
  [/\belder abuse\b/i, 'EA'],
  [/\bworkplace violence\b/i, 'WV'],
  [/\bgun violence\b/i, 'GV'],
  [/\bappeal|appellate\b/i, 'APP'],
  [/\bdiscovery|interrogator|subpoena\b/i, 'DISC'],
  [/\bjuvenile\b/i, 'JV'],
  [/\bwage garnishment\b/i, 'WG'],
  [/\bsummons\b/i, 'SUM'],
]

// secondary/administrative forms — "order on ... after hearing", "notice to
// appear for reconsideration" — demoted unless the query asks for them
const SECONDARY_FORM_RE =
  /^(attachment to|order on|order after|notice to appear|instructions for|information sheet|confidential cover sheet|application to file documents under seal|declaration in support|what is|how to|can a|can i|can your)\b/i
const SECONDARY_QUERY_RE =
  /\b(order|notice|instruction|information|how to|after hearing|reconsider|renew|terminate|modify|change|end|respond|response|answer|enforce|collect|cover sheet|attachment|declaration)\b/i

// Words that carry no signal in a forms query: every record is a Judicial
// Council form, so "form", "judicial", "council" or "mandatory" would
// otherwise match nearly every title.
const FORM_NOISE = new Set(
  'form forms need needed needs judicial council mandatory optional statewide official court courts'.split(' '),
)

const CODE_NAME_WORDS = new Set(
  'california family penal civil government insurance education evidence welfare business professions health safety revenue taxation vehicle water labor elections probate streets highways public contract harbors navigation military veterans food agricultural corporations financial commercial fish game resources utilities code codes procedure constitution'.split(
    ' ',
  ),
)

function stemsOf(t: string): string[] {
  const out = [t]
  const variants = [
    t.replace(/ies$/, 'y').replace(/(es|s)$/, ''),
    t.replace(/(ing|ed|ion|ions|er|ers|ship|ment|ness|ity|ities|ance|ence|able|ible)$/, ''),
    t.replace(/e$/, ''),
  ]
  for (const v of variants) if (v.length >= 3 && !out.includes(v)) out.push(v)
  return out
}

function matchesTerm(hay: string, t: string): boolean {
  return stemsOf(t).some((stem) => hay.includes(stem))
}

export interface FormInput {
  number: string
  title: string
  description: string
  category?: string
  series?: string
  prefix?: string
  mandatory?: boolean
  effective?: string
  pdf_url?: string
  info_url?: string
  languages?: string[]
}

export interface ScoredForm extends FormInput {
  score: number
}

/** Map a unified corpus form record to the flat shape the scorer expects. */
export function formInputFrom(rec: CorpusRecord): FormInput {
  const extra = rec.extra ?? {}
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
  return {
    number: rec.citation || str(extra.number) || '',
    title: rec.title,
    description: rec.text,
    category: str(extra.category),
    series: str(extra.series),
    prefix: str(extra.prefix),
    mandatory: extra.mandatory === true,
    effective: str(extra.effective),
    pdf_url: rec.url,
    info_url: str(extra.info_url),
    languages: Array.isArray(extra.languages) ? extra.languages.map(String) : undefined,
  }
}

/**
 * Rank Judicial Council forms against the query set. A form-number hit
 * dominates (FL-100 must return FL-100 first); then coverage of the query in
 * the title, the literal title wording, the topic category, and finally the
 * plain-language description. Instruction sheets ("-INFO") and secondary
 * "after hearing / reconsideration" forms are demoted unless the query asks
 * for them, and series-canonical forms (-100 / -001) get a small boost.
 */
export function scoreFormRecords(
  queries: string[],
  forms: FormInput[],
  opts: { limit?: number; prefix?: string; mandatoryOnly?: boolean } = {},
): ScoredForm[] {
  const limit = opts.limit ?? 12
  const series = opts.prefix ? opts.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
  const pool = series
    ? forms.filter((f) => formSeries(f).replace(/[^A-Z0-9]/g, '') === series)
    : forms

  const qsets = queries
    .filter(Boolean)
    .map((q) => ({
      terms: termsOf(q).filter((t) => !CODE_NAME_WORDS.has(t) && !FORM_NOISE.has(t)),
      nums: formNumsIn(q).map((n) => n.toLowerCase()),
      phrase: q.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(),
      wantsInfo: /\binfo|instruction|instructions|explain|how to|guide|help\b/i.test(q),
      wantsSecondary: SECONDARY_QUERY_RE.test(q),
      hintedSeries: SERIES_HINTS.filter(([re]) => re.test(q)).map(([, prefix]) => prefix),
    }))

  const out: Array<ScoredForm & { coverage: number }> = []
  for (const f of pool) {
    if (opts.mandatoryOnly && !f.mandatory) continue
    const number = String(f.number || '')
    const num = number.toLowerCase()
    const title = String(f.title || '').toLowerCase()
    const desc = String(f.description || '').toLowerCase()
    const cat = String(f.category || '').toLowerCase()
    let score = 0
    let bestCoverage = 0
    for (const q of qsets) {
      for (const n of q.nums) {
        if (n === num) score += 240
        else if (num.startsWith(n)) score += 70
        else if (n.startsWith(num)) score += 40
      }
      if (q.phrase.length > 3 && q.phrase.includes(num)) score += 180

      let titleHits = 0
      let descHits = 0
      let catHits = 0
      for (const t of q.terms) {
        if (matchesTerm(title, t)) titleHits++
        if (matchesTerm(cat, t)) catHits++
        if (matchesTerm(desc, t)) descHits++
      }
      const total = Math.max(1, q.terms.length)
      const coverage = Math.min(
        1,
        (titleHits + Math.min(descHits, total) * 0.4 + Math.min(catHits, total) * 0.3) / total,
      )
      if (titleHits) score += Math.round(100 * (titleHits / total)) + (titleHits === total ? 10 : 0)
      if (descHits) score += Math.round(12 * (descHits / total))
      if (catHits) score += Math.round(10 * (catHits / total))
      if (q.terms.length && q.phrase.length > 3) {
        if (title.includes(q.phrase)) score += 15
        else if (desc.includes(q.phrase)) score += 8
      }
      if (num.includes(q.phrase.replace(/[^a-z0-9]/g, ''))) score += 20
      if (!q.wantsInfo && /-info$/i.test(number)) score -= 20
      if (!q.wantsSecondary && SECONDARY_FORM_RE.test(title)) score -= 15
      // canonical first form of a series (-100 / -001) — only among relevant hits
      if (score > 0 && /(^|-)(001|100)(-|$)/.test(num)) score += 25
      if (q.hintedSeries.includes(formSeries(f))) score += 20
      if (coverage > bestCoverage) bestCoverage = coverage
    }
    if (score > 0) out.push({ ...f, number, title, score, coverage: bestCoverage })
  }

  out.sort(
    (a, b) =>
      b.score - a.score ||
      b.coverage - a.coverage ||
      a.title.split(/\s+/).length - b.title.split(/\s+/).length ||
      a.number.localeCompare(b.number, undefined, { numeric: true }),
  )
  return out.slice(0, limit).map(({ coverage: _coverage, ...form }) => form)
}

export async function searchFormsContent(
  query: string,
  opts: { prefix?: string; mandatoryOnly?: boolean; limit?: number } = {},
): Promise<{ content: string }> {
  const limit = opts.limit ?? 10
  try {
    const recs = await loadDataset('forms/FORMS.jsonl.gz')
    if (!recs.length) return { content: 'Forms corpus unavailable.' }
    const snapshot = (await loadManifest()).datasets.find(d => d.file === 'forms/FORMS.jsonl.gz')?.verified_at
    const forms = recs.map(formInputFrom)
    const series = opts.prefix ? opts.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
    const exactNums = formNumsIn(query)
    const exactForms = exactNums.length ? forms.filter(f => exactNums.includes(normalizeFormNumber(f.number))) : forms
    const hits = scoreFormRecords([query], exactForms, { limit, prefix: opts.prefix, mandatoryOnly: opts.mandatoryOnly })
    if (!hits.length) {
      return {
        content: series
          ? `No ${series}-series Judicial Council forms matched "${query}". Try different terms or drop the prefix filter.`
          : `No Judicial Council forms matched "${query}". Try the form number (FL-100, DV-110, CR-101) or the topic word (eviction, dissolution, guardianship).`,
      }
    }
    const lines = hits.map((h, i) => {
      const parts = [`[${i + 1}] Judicial Council form ${h.number} — ${h.title}`]
      const meta: string[] = []
      if (h.category) meta.push(h.category)
      meta.push(h.mandatory ? 'Designated mandatory' : 'Not designated mandatory')
      if (h.effective) meta.push(`Effective: ${h.effective}`)
      parts.push(meta.join(' · '))
      if (h.description) parts.push(h.description.slice(0, 400))
      const links = [h.pdf_url && `PDF: ${h.pdf_url}`, h.info_url && `Info: ${h.info_url}`].filter(Boolean)
      if (links.length) parts.push(links.join(' · '))
      if (h.languages?.length) parts.push(`Translations: ${h.languages.join(', ')}`)
      return parts.join('\n')
    })
    return {
      content: `Bundled Judicial Council forms for "${query}" (catalog of ${forms.length} statewide forms; retrieved ${snapshot || 'date unknown'}):\n\n${lines.join('\n\n')}\n\nName the form number and title, say whether the form is designated mandatory; this is not a ruling on whether a form is required in a specific case, and give its effective date when it matters.`,
    }
  } catch (error) {
    return { content: `Error searching forms: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

// ------------------------------------------------------------------ bills

export async function searchBillsContent(query: string, limit = 6): Promise<{ content: string }> {
  try {
    const recs = await loadDataset('legislation/BILLS.jsonl.gz')
    if (!recs.length) return { content: 'Bill catalog unavailable.' }

    const terms = termsOf(query)
    const measures = measuresIn(query)
    const session = billSessionIn(query)
    if (session && session !== '20252026') return { content: 'The bundled legislation catalog contains only 2025–2026, not ' + session.slice(0,4) + '–' + session.slice(4) + '. Use the official LegInfo bill search or live bill detail for the requested session: https://leginfo.legislature.ca.gov/faces/billSearchClient.xhtml' }

    const normMeasure = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const out: Array<{ rec: CorpusRecord; score: number }> = []
    for (const rec of recs) {
      const extra = rec.extra ?? {}
      const measure = normMeasure(rec.citation || '')
      const subject = String(rec.text || rec.title || '').toLowerCase()
      const author = String(extra.author || '').toLowerCase()
      if (measures.length && !measures.includes(measure)) continue
      let score = 0
      for (const m of measures) {
        if (m === measure) score += 100
        else if (measure.includes(m) || m.includes(measure)) score += 20
      }
      for (const t of terms) {
        if (subject.includes(` ${t} `) || subject.startsWith(`${t} `) || subject.endsWith(` ${t}`)) score += 8
        else if (subject.includes(t)) score += 4
        if (author.includes(t)) score += 10
      }
      if (score > 0) out.push({ rec, score })
    }
    out.sort(
      (a, b) =>
        b.score - a.score ||
        normMeasure(a.rec.citation).localeCompare(normMeasure(b.rec.citation), undefined, { numeric: true }),
    )
    const top = out.slice(0, limit)
    if (!top.length) {
      return { content: `No bills in the 2025-2026 session catalog matched "${query}".` }
    }
    const lines = top.map((x, i) => {
      const extra = x.rec.extra ?? {}
      const status = String(extra.status || extra.group || '')
      const legend = /^\s*chaptered\s*$/i.test(status) ? ' — became law' : /^\s*vetoed\s*$/i.test(status) ? ' — rejected by the Governor' : ''
      const meta = [
        extra.author ? `Author: ${extra.author}` : '',
        extra.chamber ? `Chamber: ${extra.chamber}` : '',
        status ? `Status: ${status}${legend}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      const head = `[${i + 1}] ${x.rec.citation}${x.rec.text && x.rec.text !== x.rec.citation ? ` — ${x.rec.text.slice(0, 200)}` : ''}`
      return [head, meta, x.rec.url ? `Official text: ${x.rec.url}` : ''].filter(Boolean).join('\n')
    })
    return {
      content: `California legislation for "${query}" (2025-2026 regular session catalog, ${recs.length} measures):\n\n${lines.join('\n\n')}\n\nStatus guide: Chaptered = enacted, not necessarily yet operative. Catalog status reflects the 2025–2026 session snapshot, not current law or the 2027–2028 session. Verify the bill's final text, chapter, effective and operative dates.`,
    }
  } catch (error) {
    return { content: `Error searching bills: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

/** Live full-text bill search on leginfo via Firecrawl (Alexandria). */
export async function billTextSearchContent(
  keyword: string,
  opts: { page?: number; sessionYear?: string; firecrawlApiKey?: string } = {},
): Promise<{ content: string }> {
  const session = opts.sessionYear || billSessionIn(keyword)
  if (!session || !/^20\d{2}20\d{2}$/.test(session) || Number(session.slice(4)) !== Number(session.slice(0,4)) + 1) return {content: 'Specify the legislative session for full-text bill search.'}
  const key = opts.firecrawlApiKey?.trim() || publicServerKey('FIRECRAWL_API_KEY')
  if (!key) {
    return {
      content:
        'Bill-text search is not configured (no Firecrawl key). Search LegInfo for the requested session: https://leginfo.legislature.ca.gov/faces/billSearchClient.xhtml',
    }
  }
  try {
    const resp = await fetch(firecrawlScrapeUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        alexandria: {
          provider: 'leginfo-legislature-ca-gov',
          capability: 'legislation/bill_search',
          options: {
            keyword,
            ...(opts.page ? { page: opts.page } : {}),
            session_year: session,
          },
        },
      }),
      signal: AbortSignal.timeout(20000),
    })
    if (!resp.ok) return { content: `Bill-text search failed (HTTP ${resp.status}).` }
    const json = (await resp.json()) as {
      data?: {
        results?: Array<{ author?: string; bill_id?: string; measure?: string; snippet?: string; source_url?: string }>
        total?: number
      }
    }
    const results = json?.data?.results || []
    if (!results.length) return { content: 'No bills matched those words in bill text.' }
    const lines = results.map((r, i) =>
      [
        `[${i + 1}] ${r.measure || r.bill_id || '?'}`,
        r.author ? `Author: ${r.author}` : '',
        r.snippet ? String(r.snippet).replace(/<[^>]+>/g, '').slice(0, 500) : '',
        r.source_url ? `URL: ${r.source_url}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    return {
      content: `Full-text bill search for "${keyword}"${json?.data?.total != null ? ` — ${json.data.total} total matches` : ''} (live from leginfo.legislature.ca.gov):\n\n${lines.join('\n\n')}`,
    }
  } catch (error) {
    return {
      content: `Bill-text search unavailable (${error instanceof Error ? error.message : 'error'}). Use search_bills on the local catalog instead.`,
    }
  }
}

const BILL_DETAILS = {
  text: { capability: 'legislation/bill', label: 'current text, digest and versions' },
  status: { capability: 'legislation/bill_status', label: 'status, authors, topic and last milestone' },
  history: { capability: 'legislation/bill_history', label: 'complete dated action history' },
  votes: { capability: 'legislation/bill_votes', label: 'roll-call votes with member names' },
} as const

/** Live detail for one bill from leginfo via Firecrawl (Alexandria). */
export async function billDetailContent(
  measure: string,
  detail: keyof typeof BILL_DETAILS,
  opts: { sessionYear?: string; firecrawlApiKey?: string } = {},
): Promise<{ content: string }> {
  const session = opts.sessionYear || billSessionIn(measure)
  if (!session || !/^20\d{2}20\d{2}$/.test(session) || Number(session.slice(4)) !== Number(session.slice(0,4)) + 1) {
    return { content: 'Specify the legislative session (for example 20252026 or 20272028). Bill numbers are reused each session.' }
  }
  const clean = measuresIn(measure)[0]?.toUpperCase().replace(/\s+/g, '')
  if (!clean) return {content: 'Specify a valid regular-session measure, such as AB 5.'}
  const billId = `${session}0${clean}`
  const key = opts.firecrawlApiKey?.trim() || publicServerKey('FIRECRAWL_API_KEY')
  if (!key) {
    return { content: 'Live bill detail is not configured (no Firecrawl key). Official bill for session ' + session + ': https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=' + billId }
  }
  const spec = BILL_DETAILS[detail] ?? BILL_DETAILS.status
  try {
    const resp = await fetch(firecrawlScrapeUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        alexandria: {
          provider: 'leginfo-legislature-ca-gov',
          capability: spec.capability,
          options: { bill_id: billId },
        },
      }),
      signal: AbortSignal.timeout(25000),
    })
    if (!resp.ok) return { content: `Bill detail failed (HTTP ${resp.status}).` }
    const json = (await resp.json()) as { data?: Record<string, unknown> }
    const data = json?.data
    if (!data || !Object.keys(data).length) {
      return { content: `No ${spec.label} found for ${clean} (session ${session}).` }
    }
    const text = JSON.stringify(data, null, 1).slice(0, 6000)
    return {
      content: `${clean} — ${spec.label} (session ${session}, live from leginfo.legislature.ca.gov):\n${text}\n\nURL: https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=${billId}`,
    }
  } catch (error) {
    return {
      content: `Bill detail unavailable (${error instanceof Error ? error.message : 'error'}). Rely on search_bills for catalog status.`,
    }
  }
}

function firecrawlScrapeUrl(): string {
  const base = (process.env.FIRECRAWL_BASE_URL?.trim() || 'https://api.firecrawl.dev').replace(/\/+$/, '')
  return /\/v\d+$/.test(base) ? `${base}/scrape` : `${base}/v2/scrape`
}

// ------------------------------------------------------------------ rules

function courtRuleSource(citation: string): string {
  const number = citation.match(/rule (\d+)\.(\d+)$/i)
  const titles = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
  const title = number ? titles[Number(number[1])] : ''
  return title && number ? `https://courts.ca.gov/cms/rules/index/${title}/rule${number[1]}_${number[2]}` : 'https://courts.ca.gov/cms/rules/index'
}

export async function searchRulesContent(query: string, limit = 5): Promise<{ content: string }> {
  try {
    const recs = await loadDataset('rules/ROC.jsonl.gz')
    if (!recs.length) return { content: 'Rules corpus unavailable.' }
    const plan = interpretQuery(query)
    const { docs } = hybridRetrieve(
      recs.map((r) => ({ abbr: 'ROC', r: r as unknown as Record<string, unknown> })),
      plan,
      { limit: limit + 3 },
    )
    // Exact rule numbers are direct lookups, not fuzzy-prefix matches.
    const named = plan.ruleNums
    const top = named.length
      ? recs.filter(r => named.some(n => r.citation.toLowerCase() === `cal. rules of court, rule ${n}`)).map(r => ({ r })).slice(0, limit)
      : docs.slice(0, limit)
    if (!top.length) return { content: `No California Rules of Court matched "${query}".` }
    const lines = top.map((d, i) => {
      const r = d.r
      const title = String(r.title || '')
      const path = String(r.path || '')
      const parts = [
        `[${i + 1}] ${r.citation || 'Cal. Rules of Court'}${title ? ` — ${title}` : ''}`,
        path ? `Structure: ${path}` : '',
        String(r.text || '').slice(0, named.length ? 32000 : 6000),
        r.history ? `History: ${String(r.history).slice(0, 650)}` : '',
        `Source: ${typeof r.url === 'string' ? r.url : courtRuleSource(String(r.citation || ''))}`,
        'Bundled rule text; verify the current rule before relying on it.',
      ]
      return parts.filter(Boolean).join('\n')
    })
    return {
      content: `California Rules of Court for "${query}" (${recs.length} rules, full text):\n\n${lines.join('\n\n')}`,
    }
  } catch (error) {
    return { content: `Error searching rules: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

// ------------------------------------------------------------------ cases

// Live published opinions via CourtListener's v4 search API. As of late 2026
// the API rejects anonymous reads (401); a free token is required. It is read
// from COURTLISTENER_API_KEY (or the older COURTLISTENER_TOKEN name); without
// it, only the local case annotations are returned.
const CASE_COURTS = 'cal calctapp'

function stripHtml(input: string): string {
  return String(input || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;|&#8217;|&rsquo;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&#8212;|&mdash;/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

// opinion snippets are headed with filing/certification boilerplate; cut it so
// the passage the model reads is substance, not a caption
function cleanSnippet(raw: string): string {
  let s = stripHtml(raw)
  s = s.replace(/^Filed\s+\d{1,2}\/\d{1,2}\/\d{2,4}\s*/i, '')
  s = s.replace(/^CERTIFIED FOR PUBLICATION\s*/i, '')
  s = s.replace(/^NOT TO BE PUBLISHED[^.]*\.\s*/i, '')
  s = s.replace(/^IN THE COURT OF APPEAL OF THE STATE OF CALIFORNIA\s*/i, '')
  s = s.replace(/^THE SUPREME COURT OF CALIFORNIA\s*/i, '')
  s = s.replace(
    /^(?:THE\s+)?PEOPLE,?\s*(?:[A-Z]\d{4,6}\s*)?v\.?\s+[A-Z][A-Za-z.,'\- ]{2,60}\.\s*/i,
    '',
  )
  s = s.replace(/\s+/g, ' ').trim()
  return s.slice(0, 700)
}

function pickCite(r: Record<string, unknown>): string {
  const from = (v: unknown): string => {
    if (Array.isArray(v) && v.length) {
      const first = v[0]
      if (typeof first === 'string') return first
      if (first && typeof first === 'object' && 'cite' in (first as object))
        return String((first as { cite?: string }).cite || '')
    }
    return ''
  }
  return from(r.citation) || from(r.citations)
}

function pickSnippet(r: Record<string, unknown>): string {
  if (r.snippet) {
    const s = cleanSnippet(String(r.snippet))
    if (s.length > 20) return s
  }
  const ops = (r.opinions as Array<Record<string, unknown>>) || []
  const rank = (o: Record<string, unknown>): number =>
    o.type === 'combined-opinion' || o.type === 'lead-opinion' ? 2 : o.type === 'dissent' ? 0 : 1
  const best = [...ops]
    .filter((o) => String(o.snippet || '').length > 20)
    .sort(
      (a, b) =>
        rank(b) - rank(a) || String(b.snippet || '').length - String(a.snippet || '').length,
    )[0]
  return cleanSnippet(String(best?.snippet || ''))
}

interface CaseHit {
  caseName: string
  cite: string
  court: string
  date: string
  docket: string
  status: string
  snippet: string
  url: string
}

async function courtListenerSearch(query: string): Promise<CaseHit[]> {
  const token = (publicServerKey('COURTLISTENER_API_KEY') || publicServerKey('COURTLISTENER_TOKEN') || '').trim()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Token ${token}`
  try {
    const url =
      'https://www.courtlistener.com/api/rest/v4/search/?q=' +
      encodeURIComponent(query) +
      '&type=o&court=' +
      encodeURIComponent(CASE_COURTS)
    const resp = await fetch(url, { headers, signal: AbortSignal.timeout(10000) })
    if (!resp.ok) return []
    const data = (await resp.json()) as { results?: Array<Record<string, unknown>> }
    return (data.results || [])
      .map((r): CaseHit | null => {
        const caseName = String(r.caseName || r.caseNameFull || '').trim()
        if (!caseName) return null
        return {
          caseName,
          cite: pickCite(r),
          court: String(r.court_citation_string || r.court || ''),
          date: String(r.dateFiled || ''),
          docket: String(r.docketNumber || ''),
          status: String(r.status || ''),
          snippet: pickSnippet(r),
          url: r.absolute_url ? 'https://www.courtlistener.com' + String(r.absolute_url) : '',
        }
      })
      .filter((x): x is CaseHit => x !== null)
  } catch {
    return []
  }
}

export async function searchCasesContent(query: string, limit = 5): Promise<{ content: string }> {
  const sections: string[] = []
  // Local family case annotations, ranked by the same retrieval pipeline.
  try {
    const recs = await loadDataset('cases/FAM_CASES.jsonl.gz')
    if (recs.length) {
      const plan = interpretQuery(query)
      const { docs } = hybridRetrieve(
        recs.map((r) => ({ abbr: 'FAM_CASES', r: r as unknown as Record<string, unknown> })),
        plan,
        { limit },
      )
      if (docs.length) {
        const lines = docs.map((d, i) => {
          const extra = d.r.extra as Record<string, unknown> | undefined
          const linked = Array.isArray(extra?.linked_sections)
            ? (extra.linked_sections as Array<Record<string, unknown>>)
                .map((s) => {
                  const code = String(s.code || '').toUpperCase()
                  const sec = String(s.section || '')
                  return sec ? `${code || 'FAM'} § ${sec}` : ''
                })
                .filter(Boolean)
                .slice(0, 8)
            : []
          const year = extra?.year ? ` (${extra.year})` : ''
          return [
            `[${i + 1}] ${d.r.title || 'Case annotation'}${year} — ${d.r.citation || ''}`.trim(),
            String(d.r.text || '').slice(0, 900),
            linked.length ? `Linked Family Code sections: ${linked.join(', ')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        })
        sections.push(
          `Case annotations (local corpus, ${recs.length} Family Code decisions summarised):\n\n${lines.join('\n\n')}`
        )
      }
    }
  } catch {
    // local annotations are best-effort; live search below still runs
  }

  // Live published opinions from CourtListener (best effort).
  if (String(query || '').trim().length >= 4) {
    const hits = await courtListenerSearch(query)
    if (hits.length) {
      hits.sort((a, b) => (b.status === 'Published' ? 1 : 0) - (a.status === 'Published' ? 1 : 0))
      const lines = hits.slice(0, 6).map((c, i) =>
        [
          `[${i + 1}] ${c.caseName}${c.cite ? `, ${c.cite}` : ''}`,
          [c.court, c.date, c.status].filter(Boolean).join(' · '),
          c.snippet,
          c.url ? `URL: ${c.url}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      sections.push(
        `Published California opinions (Supreme Court and Courts of Appeal, live via CourtListener):\n\n${lines.join('\n\n')}\n\nUse the case name and citation exactly as given; check whether an opinion is precedential before relying on it.`
      )
    } else {
      sections.push(
        'Live opinion search (CourtListener) returned nothing for these terms or is unreachable right now.'
      )
    }
  }

  if (!sections.length) {
    return { content: `No case annotations or published opinions matched "${query}".` }
  }
  return { content: sections.join('\n\n---\n\n') }
}

// ------------------------------------------------------- jury instructions

export async function searchJuryInstructionsContent(query: string, limit = 5): Promise<{ content: string }> {
  try {
    const recs = await loadDataset('instructions/CACI.jsonl.gz')
    if (!recs.length) return { content: 'Jury instruction corpus unavailable.' }
    const plan = interpretQuery(query)
    const { docs } = hybridRetrieve(
      recs.map((r) => ({ abbr: 'CACI', r: r as unknown as Record<string, unknown> })),
      plan,
      { limit: limit + 3 },
    )
    // An instruction number named in the question is decisive, like a rule
    // number in the Rules of Court.
    const named = plan.raw.match(CACI_EXACT)?.[1]?.toUpperCase()
    const top = named
      ? recs.filter(r => r.citation.toUpperCase() === `CACI NO. ${named}`).map(r => ({ r })).slice(0, limit)
      : docs.slice(0, limit)
    if (!top.length) return { content: `No Civil Jury Instructions matched "${query}".` }
    const lines = top.map((d, i) => {
      const r = d.r
      const extra = parseExtra(r.extra) as { chapter?: string; pdf_page?: number }
      const parts = [
        `[${i + 1}] ${r.citation || 'CACI'}${r.title ? ` — ${String(r.title).replace(/^CACI No\.\s*\S+\s*/, '')}` : ''}`,
        extra.chapter ? `Series: ${extra.chapter}` : '',
        String(r.text || '').slice(0, 6000),
        r.url ? `Source: ${r.url}` : '',
      ]
      return parts.filter(Boolean).join('\n')
    })
    return {
      content: `California Civil Jury Instructions (CACI) for "${query}" (${recs.length} instructions, 2026 edition):\n\n${lines.join('\n\n')}`,
    }
  } catch (error) {
    return { content: `Error searching jury instructions: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

// ------------------------------------------------- judicial discipline

export async function searchDisciplineContent(query: string, limit = 5): Promise<{ content: string }> {
  try {
    const recs = await loadDataset('discipline/CJP.jsonl.gz')
    if (!recs.length) return { content: 'Judicial discipline corpus unavailable.' }
    const plan = interpretQuery(query)
    const { docs } = hybridRetrieve(
      recs.map((r) => ({ abbr: 'CJP', r: r as unknown as Record<string, unknown> })),
      plan,
      { limit: limit + 3 },
    )
    const top = docs.slice(0, limit)
    if (!top.length) return { content: `No judicial discipline records matched "${query}".` }
    const lines = top.map((doc, i) => {
      const r = doc.r
      const extra = parseExtra(r.extra) as { judge?: string; document_type?: string; date?: string }
      const parts = [
        `[${i + 1}] ${r.citation}`,
        extra.judge
          ? `Judge: ${extra.judge}${extra.document_type ? ` \u2014 ${extra.document_type.replace(/_/g, ' ')}` : ''}${extra.date ? ` (${extra.date})` : ''}`
          : '',
        String(r.text || '').slice(0, 1200),
        r.url ? `Source: ${r.url}` : '',
      ]
      return parts.filter(Boolean).join('\n')
    })
    return {
      content: `California judicial discipline \u2014 Commission on Judicial Performance published records for "${query}" (${recs.length} documents):\n\n${lines.join('\n\n')}`,
    }
  } catch (error) {
    return { content: `Error searching judicial discipline: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

// ------------------------------------------------------- exact lookup

export async function lookupSectionContent(code: string, section: string): Promise<{ content: string }> {
  try {
    const abbr = String(code || '').toUpperCase().replace(/[^A-Z]/g, '')
    if (!abbr) return { content: 'Provide a code abbreviation, e.g. CIV, PEN, CCP.' }
    const manifest = await loadManifest()
    const key = Object.keys(manifest.assets).find((k) => k.startsWith('law/') && codeOf(k) === abbr)
    if (!key) {
      return {
        content: `Unknown code ${abbr}. Known codes: ${Object.keys(manifest.assets)
          .filter((k) => k.startsWith('law/'))
          .map(codeOf)
          .join(', ')}.`,
      }
    }
    const want = String(section || '').trim()
    if (abbr === 'CONS' && !/^art\. [IVXLCDM]+, § \d+(?:\.\d+)*$/i.test(want)) {
      return { content: 'California Constitution sections must include an article, for example art. I, § 1.' }
    }
    const [recs, live] = await Promise.all([loadDataset(key).catch(() => []), fetchOfficialStatutes(abbr, want)])
    const wantLower = statutoryCitation(abbr, want).toLowerCase()
    const hits = recs.filter(r => r.citation.toLowerCase() === wantLower)
      .sort((a, b) => versionRank(a) - versionRank(b))
    if (!hits.length && !live.length) {
      return {
        content: `No section ${want} in ${abbr}${CODE_NAMES[abbr] ? ` (${CODE_NAMES[abbr]})` : ''}. Check the number, or use search_california_law with keywords from the question.`,
      }
    }
    const liveLines = live.map((r, i) => [
      `[${i + 1}] ${statutoryCitation(abbr, want)} — OFFICIAL LIVE TEXT`,
      `Official retrieval: ${r.retrievedAt}`,
      versionNote(r),
      r.history ? `History: ${r.history}` : '',
      r.text,
      `Source: ${r.url}`,
    ].filter(Boolean).join('\n'))
    const lines = hits.map((r, i) => {
      const repealed = isRepealedRecord(r) ? ' (REPEALED)' : ''
      const parts = [
        `[${i + liveLines.length + 1}] ${r.citation || `${abbr} § ${want}`}${repealed}${r.title ? ` — ${r.title}` : ''}`,
        r.id ? `Record ID: ${r.id}` : '',
        versionNote(r),
        r.history ? `History: ${String(r.history).slice(0, 900)}` : '',
        String(r.text || '').slice(0, 32000),
        String(r.text || '').length > 32000 ? '[Excerpt; full record exceeds tool limit.]' : '',
        r.url ? `Source: ${r.url}` : abbr !== 'CONS' ? `Source: ${statuteUrl(abbr, want)}` : '',
      ]
      return parts.filter(Boolean).join('\n')
    })
    return {
      content: `${CODE_NAMES[abbr] || abbr} — section ${want} (${live.length ? 'official text retrieved; compare effective dates with bundled versions' : 'bundled text only; official live text not verified'}):\n\n${[...liveLines, ...lines].join('\n\n')}`,
    }
  } catch (error) {
    return { content: `Error looking up section: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}

// ------------------------------------------------------- citation resolver

const RPC_EXACT = /\b(?:rpc|r\.?\s*prof\.?\s*conduct|rules?\s+of\s+professional\s+conduct)\s*(\d+(?:\.\d+){0,2})\b/i
const COURT_RULE_EXACT = /\b(?:crc|cal\.?\s*r\.?\s*of\s+court|rules?\s+of\s+court)\s*,?\s*rule?\s*(\d+\.\d+)\b/i
const BARE_RULE_EXACT = /\brule\s+(\d+\.\d+)\b/i
const BILL_EXACT = /\b(ab|sb|ajr|acr|aca|scr|sca|ajr|sr|aja)\s*\.?\s*(\d+)\b/i
const FORM_EXACT = /^\s*([a-z]{2,6}-\d{2,3}[a-z]?(?:-[a-z]{2,3})?)\s*$/i
const CASE_HINT = /\sv\.\s|\svs\.\s|\sv\s+[A-Z]/
const CACI_EXACT = /\b(?:caci|cacis|jury\s+instruction)s?\s*(?:no\.?|number|#)?\s*(vf-\d{3,4}|\d{3,4}[a-z]?)\b/i

/**
 * Resolve a citation string to its record: "CIV 1950.5", "Penal Code 459",
 * "rule 3.1300", "AB 1930", "FL-100", "RPC 1.1", "Moore v. Bedard".
 * Deterministic pattern routing first; ranked search as the fallback.
 */
export async function resolveCitationContent(query: string): Promise<{ content: string }> {
  const text = String(query || '').trim()
  if (!text) return { content: 'No citation provided.' }

  try {
    // Rules of Professional Conduct (exact rule number).
    const rpc = RPC_EXACT.exec(text)
    if (rpc) {
      const num = rpc[1]
      const recs = (await loadDataset('library/RPC.jsonl.gz')) as CorpusRecord[]
      const hit = recs.find(
        (r) =>
          String(r.id || '').toLowerCase() === `rpc:${num.toLowerCase()}` ||
          String(r.citation || '').toLowerCase() === `cal. r. prof. conduct ${num.toLowerCase()}`,
      )
      if (hit) {
        return {
          content: `${hit.citation} — ${hit.title}\n\n${String(hit.text || '').slice(0, 4000)}${hit.url ? `\n\nSource: ${hit.url}` : ''}`,
        }
      }
      return { content: `No RPC rule ${num} in the corpus. Check the number (rules run 1.0–6.5, including reserved numbers like 1.8.4).` }
    }

    // Rules of Court (exact rule number).
    const cr = COURT_RULE_EXACT.exec(text) || BARE_RULE_EXACT.exec(text)
    if (cr) {
      return await searchRulesContent(`rule ${cr[1]}`, 2)
    }

    // Civil Jury Instructions (exact instruction number).
    const caci = CACI_EXACT.exec(text)
    if (caci) {
      return await searchJuryInstructionsContent(`CACI ${caci[1]}`, 2)
    }

    // Legislation (measure number).
    if (billSessionIn(text) && measuresIn(text).length) return await searchBillsContent(text, 3)
    const bill = BILL_EXACT.exec(text)
    if (bill) {
      return await searchBillsContent(`${bill[1].toUpperCase()} ${bill[2]}`, 3)
    }

    // Statutes (code + section, explicit only — bare numbers are ambiguous).
    if (/\s(§|section)\s/i.test(text) || /^[a-z]{2,5}\s+\d/i.test(text) || Object.keys(CODE_NAMES).some((code) => text.toLowerCase().includes(CODE_NAMES[code].toLowerCase()))) {
      const ref = parseAuthorityRef(text)
      if (ref && !/^\d+$/.test(text)) {
        return await lookupSectionContent(ref.code, ref.section)
      }
    }

    // Judicial Council forms (exact form number).
    const form = FORM_EXACT.exec(text)
    if (form) {
      const num = form[1].toUpperCase()
      const recs = (await loadDataset('forms/FORMS.jsonl.gz')) as CorpusRecord[]
      const hit = recs.find(
        (r) => String(r.id || '').toUpperCase() === num || String(r.citation || '').toUpperCase() === num,
      )
      if (hit) {
        const extra = (hit as { extra?: Record<string, unknown> }).extra || {}
        const flags = [
          extra.mandatory === true ? 'Designated mandatory' : 'Not designated mandatory',
          extra.category ? String(extra.category) : '',
          extra.effective ? `Effective: ${extra.effective}` : '',
        ].filter(Boolean)
        return {
          content: `Judicial Council form ${hit.citation} — ${hit.title}${flags.length ? ` — ${flags.join(' · ')}` : ''}\n\n${String(hit.text || '').slice(0, 2000)}${hit.url ? `\n\nPDF: ${hit.url}` : ''}${extra.info_url ? `\nInfo: ${extra.info_url}` : ''}`,
        }
      }
      return await searchFormsContent(text, { limit: 3 })
    }

    // Case annotations.
    if (CASE_HINT.test(text)) {
      return await searchCasesContent(text, 3)
    }

    return {
      content: `Could not parse "${text}" as a citation. Recognized forms: "CIV 1950.5" or "Penal Code 459" (statutes), "rule 3.1300" (Rules of Court), "RPC 1.1" (Rules of Professional Conduct), "AB 1930" (bills), "FL-100" (forms), "Smith v. Jones" (case annotations). For anything else use search_california_law with keywords.`,
    }
  } catch (error) {
    return { content: `Error resolving citation: ${error instanceof Error ? error.message : 'Unknown error'}` }
  }
}
