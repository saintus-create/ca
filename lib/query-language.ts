// Shared query language for corpus search: tokenisers, legal phrase parsers,
// code-name resolution, and lenient record-field helpers.
//
// Ported and unified from the CALEGINFO retrieval work (agent/lib/search.ts,
// agent/lib/retrieval.ts, lib/engine.js) and adapted to the cleaned unified
// corpus schema this app ships (public/corpus/manifest.json).
//
// Standalone on purpose: no imports, so the unit-test runner
// (node --experimental-strip-types) can load it directly.

/** Question words and pronouns: never topical signal. */
export const STOP = new Set(
  'what which who whom whose when where why how is are was were be been being am do does did done can could shall should would will may might must i you he she it we they me him her us them my your his its our their this that these those a an the and or but if then than so as of in to for on at by with from into about over under again further once here there all any both each few more most other some such no nor not only own same too very just dont shouldnt now'.split(
    ' ',
  ),
)

/**
 * Words that carry no topical signal in a statute: they recur in nearly every
 * section and, left in a query, they drown the real terms. Kept out of both the
 * content terms and the pseudo-relevance expansion vocabulary.
 */
export const BOILERPLATE = new Set(
  'section sections subdivision subdivisions paragraph subparagraph clause subclause chapter article part division title code codes means mean meaning definition define defines defined pursuant following follows provided provide provides including include includes included purposes purpose person persons party parties action actions state states subject property within against thereof herein hereby hereto whereof thereto said other others any all may shall must under upon into from with without this that these those and or of to in for on by as is are was were be been being has have had not no nor more less than then when where which who whom whose what how why applicable apply applies unless specified otherwise requirements requirement required department local'.split(
    ' ',
  ),
)

/**
 * The larger stop list used by termsOf (from the CALEGINFO search work): adds
 * everyday research verbs and nouns that name the act of searching rather than
 * a topic ("charges", "filed", "difference", "versus", ...).
 */
export const TERMS_STOP = new Set(
  `${[...STOP].join(' ')} california charges charge charged charging file filed filing apply applies governs govern governed issue issues difference differences different between versus vs compared compare comparison similar alike same tell list every everyone`.split(
    ' ',
  ),
)

export function norm(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s§.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whole-word occurrences of term in hay (capped for speed). */
export function countTerm(hay: string, term: string, cap = 8): number {
  if (!term) return 0
  let n = 0
  let i = hay.indexOf(term)
  while (i !== -1 && n < cap) {
    const before = i > 0 ? hay[i - 1] : ' '
    const after = i + term.length < hay.length ? hay[i + term.length] : ' '
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) n++
    i = hay.indexOf(term, i + term.length)
  }
  return n
}

/** Cheap plural stem so "waiver" matches "waive"-family words. */
export function stem(t: string): string {
  return t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t
}

/**
 * Matches of a query term: the exact word, its simple plural stem, or the
 * plural of the term. The stem alone is not enough — "interest" must reach a
 * statute that says "best interests", and "interests" must reach one that
 * says "interest", so both directions are counted.
 */
export function termHits(hay: string, term: string, cap = 8): number {
  const st = stem(term)
  return Math.max(countTerm(hay, term, cap), countTerm(hay, st, cap), countTerm(hay, `${term}s`, cap))
}

/**
 * Expansion vocabulary: alphabetic only. Cross-reference numbers, section
 * numbers and dates are not topical terms and pollute the second pass.
 */
export function tokens(text: string): string[] {
  return norm(text)
    .split(' ')
    .filter((w) => w.length >= 6 && /^[a-z]+$/.test(w))
}

/** Content terms of a query: deduped, >2 chars, stop words removed. */
export function termsOf(q: string): string[] {
  return [
    ...new Set(
      String(q || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !TERMS_STOP.has(w)),
    ),
  ]
}

// ------------------------------------------------------------- measure parsing

const MEASURE_RE = /\b(?:ab|sb|aca|sca|acr|scr|ajr|sjr|ar|sr|hr|grp)\s*-?\s*\d{1,4}\b/gi

/** "AB 1930", "sb-50" -> ["ab 1930", "sb 50"] */
export function measuresIn(q: string): string[] {
  const out: string[] = []
  for (const m of String(q || '').match(MEASURE_RE) || []) {
    out.push(m.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/^([a-z]+)(\d)/, '$1 $2').trim())
  }
  return out
}

/** Recognize an explicit regular legislative session, never infer from a lone year. */
export function billSessionIn(query: string): string | undefined {
  const match = query.match(/\b(20\d{2})\s*[-–—/]\s*(20\d{2})\b|\b(20\d{2})(20\d{2})\b/)
  if (!match) return undefined
  const start = match[1] || match[3], end = match[2] || match[4]
  return Number(end) === Number(start) + 1 ? start + end : undefined
}

const RULE_RE = /\brules?\s*(\d+(?:\.\d+){0,2})\b/gi

/** "rule 3.1300" -> ["3.1300"] */
export function ruleNumsIn(q: string): string[] {
  const out: string[] = []
  for (const m of String(q || '').match(RULE_RE) || []) {
    const n = m.replace(/.*?(\d)/, '$1')
    if (n) out.push(n)
  }
  return out
}

// --------------------------------------------------------------- form parsing

// Form numbers look like FL-100, MC-025, JV-101(A), ADOPT-050-INFO, SC-104B,
// CH-100-INFO, CP10.5, GDC-001 — a 2-6 letter series, digits, and an optional
// lettered/attachment suffix. Spaces are tolerated ("FL 100").
// A Judicial Council form number is written with a dash ("DV-110"), with the
// word "form" in front ("form FL 100"), or is the CP10 series. Requiring one
// of those keeps ordinary prose ("notice 24 hours", "section 5") from being
// mistaken for a form number and hijacking the search into the forms dataset.
const FORM_NUM_RE =
  /\b(?:[A-Z]{2,6}-\d{1,4}[A-Z]?(?:\.\d+)?(?:-[A-Z]{2,6})?(?:\([A-Z0-9]{1,3}\))?|CP10(?:\.5)?|(?:\bFORM|\bJUDICIAL COUNCIL FORM)\s+[A-Z]{2,6}[-\s]?\d{1,4}[A-Z]?(?:\.\d+)?(?:-[A-Z]{2,6})?(?:\([A-Z0-9]{1,3}\))?)(?![A-Za-z0-9])/g

/** Normalize a form number: "fl 100" -> "FL-100", "jv 101(a)" -> "JV-101(A)" */
export function normalizeFormNumber(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^([A-Z]+)-?(\d)/, '$1-$2')
}

/** Pull Judicial Council form numbers out of a query ("form FL 100", "DV-110"). */
export function formNumsIn(q: string): string[] {
  const out: string[] = []
  for (const m of String(q || '').toUpperCase().match(FORM_NUM_RE) || []) {
    const n = normalizeFormNumber(m.replace(/\bFORM\b|\bJUDICIAL COUNCIL FORM\b/g, ''))
    if (/\d/.test(n) && (!/^(?:AB|SB|ACA|SCA|ACR|SCR|AJR|SJR|AR|SR|HR|GRP)-\d/.test(n) || /\bFORM\b/.test(m))) out.push(n)
  }
  return [...new Set(out)]
}

/**
 * Form family used for grouping and prefix filtering ("FL-1XX" -> "FL",
 * "CP10" -> "CP"). Corpus records carry `series` in extra; derive as fallback.
 */
export function formSeries(f: { series?: string; prefix?: string; number?: string }): string {
  if (f.series) return String(f.series).toUpperCase()
  const prefix = String(f.prefix || '').toUpperCase()
  const head = prefix.split('-')[0]
  if (head && /^[A-Z]+$/.test(head)) return head
  const m = String(f.number || '').toUpperCase().match(/^([A-Z]+)/)
  return m ? m[1] : prefix
}

// ------------------------------------------------------------- code names

/** Dataset abbreviations as packed in public/corpus, plus the non-law sets. */
export const CODE_NAMES: Record<string, string> = {
  CONS: 'California Constitution',
  RPC: 'Rules of Professional Conduct',
  BPC: 'Business and Professions Code',
  CIV: 'Civil Code',
  CCP: 'Code of Civil Procedure',
  COM: 'Commercial Code',
  CORP: 'Corporations Code',
  EDC: 'Education Code',
  ELEC: 'Elections Code',
  EVID: 'Evidence Code',
  FAM: 'Family Code',
  FIN: 'Financial Code',
  FGC: 'Fish and Game Code',
  FAC: 'Food and Agricultural Code',
  GOV: 'Government Code',
  HNC: 'Harbors and Navigation Code',
  HSC: 'Health and Safety Code',
  INS: 'Insurance Code',
  LAB: 'Labor Code',
  MVC: 'Military and Veterans Code',
  PEN: 'Penal Code',
  PROB: 'Probate Code',
  PCC: 'Public Contract Code',
  PRC: 'Public Resources Code',
  PUC: 'Public Utilities Code',
  RTC: 'Revenue and Taxation Code',
  SHC: 'Streets and Highways Code',
  UIC: 'Unemployment Insurance Code',
  VEH: 'Vehicle Code',
  WAT: 'Water Code',
  WIC: 'Welfare and Institutions Code',
  ROC: 'California Rules of Court',
  FORMS: 'Judicial Council Forms',
  BILLS: 'Legislation',
  FAM_CASES: 'Family Case Annotations',
  DIRECTORY: 'Agency Directory',
  WPDIGEST: "West's California Digest",
  CACI: 'Civil Jury Instructions',
  CJP: 'Commission on Judicial Performance Discipline',
}

/**
 * How people name a code in prose, mapped to the corpus dataset code.
 * Longest phrases first so "code of civil procedure" wins over "civil code".
 */
const CODE_FULL_NAMES: Array<[string, string]> = [
  ['business and professions code', 'BPC'],
  ['code of civil procedure', 'CCP'],
  ['unemployment insurance code', 'UIC'],
  ['welfare and institutions code', 'WIC'],
  ['health and safety code', 'HSC'],
  ['revenue and taxation code', 'RTC'],
  ['streets and highways code', 'SHC'],
  ['military and veterans code', 'MVC'],
  ['food and agricultural code', 'FAC'],
  ['fish and game code', 'FGC'],
  ['harbors and navigation code', 'HNC'],
  ['public contract code', 'PCC'],
  ['public resources code', 'PRC'],
  ['public utilities code', 'PUC'],
  ['california constitution', 'CONS'],
  ['family code', 'FAM'],
  ['penal code', 'PEN'],
  ['civil code', 'CIV'],
  ['government code', 'GOV'],
  ['insurance code', 'INS'],
  ['education code', 'EDC'],
  ['evidence code', 'EVID'],
  ['vehicle code', 'VEH'],
  ['water code', 'WAT'],
  ['labor code', 'LAB'],
  ['elections code', 'ELEC'],
  ['probate code', 'PROB'],
  ['corporations code', 'CORP'],
  ['financial code', 'FIN'],
  ['commercial code', 'COM'],
  ['rules of professional conduct', 'RPC'],
  ['rule of professional conduct', 'RPC'],
  ['professional responsibility', 'RPC'],
  ['civil jury instructions', 'CACI'],
  ['jury instructions', 'CACI'],
  ['cacis', 'CACI'],
  ['caci', 'CACI'],
]

/**
 * Codes a question names, as corpus dataset codes: full names in prose
 * ("Penal Code 459" -> PEN) and bare abbreviations in caps ("CCP 1161").
 */
export function extractCodeHints(text: string): string[] {
  const lower = String(text || '').toLowerCase()
  const hints = new Set<string>()
  for (const [phrase, abbr] of CODE_FULL_NAMES) {
    if (lower.includes(phrase)) hints.add(abbr)
  }
  for (const token of String(text || '').match(/\b[A-Z]{2,6}\b/g) || []) {
    if (CODE_NAMES[token]) hints.add(token)
  }
  // Common lowercase shorthand for the codes people search most.
  if (/\bpc\b/i.test(text)) hints.add('PEN')
  // Jury instructions are named in prose far more often than in caps.
  if (/\bcaci\b|\bcacis\b|jury instruction/i.test(text)) hints.add('CACI')
  // Judicial discipline: the Commission on Judicial Performance publishes its records.
  if (/\bcjp\b|judicial discipline|judicial misconduct|judge discipline/i.test(text)) hints.add('CJP')
  return [...hints]
}

// ------------------------------------------------------- lenient record fields

/**
 * The unified corpus stores per-dataset detail in `extra`. Most records carry
 * a JSON object; be lenient anyway (a stringified dict still yields its
 * `repealed` flag through isRepealedRecord's textual fallback).
 */
export function parseExtra(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // not JSON; fall through
    }
  }
  return {}
}

/** Repealed status, tolerant of booleans and the "True"/"true" strings. */
export function isRepealedRecord(r: { extra?: unknown; repealed?: unknown }): boolean {
  const truthy = (v: unknown): boolean => v === true || v === 'true' || v === 'True'
  if (truthy(r.repealed)) return true
  return truthy(parseExtra(r.extra).repealed)
}
