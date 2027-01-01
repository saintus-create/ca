// Source records used by the answer pass. References are assigned by the server.
import { CODE_NAMES } from './query-language.ts'

export type Evidence = { id: number; label: string; text: string; url?: string; kind: string }
export type ResearchTurn = { role: 'user' | 'assistant'; content: string }

const STATUTE_CODES = Object.keys(CODE_NAMES).filter((c) =>
  !['CONS', 'RPC', 'ROC', 'FORMS', 'BILLS', 'FAM_CASES', 'DIRECTORY', 'WPDIGEST', 'CACI', 'CJP'].includes(c),
)

const ALIASES: Record<string, string[]> = {
  PEN: ['PC', 'Pen. Code'], CIV: ['Civ. Code'], FAM: ['Fam. Code'],
  CCP: ['Code Civ. Proc.'], EVID: ['Evid. Code'], GOV: ['Gov. Code'],
  HSC: ['Health & Safety Code'], WIC: ['Welf. & Inst. Code'],
}
const SECTION = '\\d+(?:\\.\\d+)*[a-z]?' // includes 2924f, 116.220, etc.
function escapeRegex(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function namedSections(query: string): Array<{ code: string; section: string }> {
  const found: Array<{ code: string; section: string; index: number }> = []
  const add = (code: string, section: string, index: number) => {
    if (!found.some(r => r.code === code && r.section.toLowerCase() === section.toLowerCase())) {
      found.push({ code, section, index })
    }
  }
  for (const code of STATUTE_CODES) {
    const names = [code, CODE_NAMES[code], ...(ALIASES[code] ?? [])].map(escapeRegex)
    const re = new RegExp('\\b(?:' + names.join('|') + ')\\s*,?\\s*(?:§{1,2}|sections?|sec\\.?)?\\s*(' + SECTION + ')\\b', 'gi')
    for (const match of query.matchAll(re)) {
      add(code, match[1].toLowerCase(), match.index ?? 0)
      // A list sharing a named code: "Family Code §§ 6203, 6211, and 6320."
      // Do not infer that an unrelated bare number elsewhere has this code.
      let rest = query.slice((match.index ?? 0) + match[0].length).replace(/^(?:\([a-z0-9]+\))+/i, '')
      const listItem = new RegExp('^\\s*(?:,\\s*(?:and\\s+|or\\s+)?|and\\s+|or\\s+)(?:§{1,2}\\s*|sections?\\s+)?(' + SECTION + ')\\b', 'i')
      for (let i = 0; i < 5; i++) {
        const next = rest.match(listItem)
        if (!next) break
        add(code, next[1].toLowerCase(), match.index ?? 0)
        rest = rest.slice(next[0].length).replace(/^(?:\([a-z0-9]+\))+/i, '')
      }
    }
  }
  for (const match of query.matchAll(/\b(?:Cal(?:ifornia)?\.?(?:\s+Const(?:itution)?\.?)|California Constitution)\s*,?\s*(?:art(?:icle)?\.?)\s+([IVXLCDM]+)\s*,?\s*(?:§|section|sec\.?)\s*(\d+(?:\.\d+)*)\b/gi)) {
    add('CONS', `art. ${match[1].toUpperCase()}, § ${match[2]}`, match.index ?? 0)
  }
  return found.sort((a, b) => a.index - b.index).slice(0, 12).map(({ code, section }) => ({ code, section }))
}

export function statutoryCitation(code: string, section: string): string {
  return code === 'CONS' ? `Cal. Const. ${section}` : `${code} § ${section}`
}

export function parseHistory(value: unknown): ResearchTurn[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > 6) return null
  const turns: ResearchTurn[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || !['user', 'assistant'].includes(item.role) ||
      typeof item.content !== 'string' || item.content.length > 6000) return null
    if (item.content.trim()) turns.push({ role: item.role, content: item.content.trim() })
  }
  return turns
}

export function retrievalQuestion(query: string, history: ResearchTurn[]): string {
  // Explicit authorities in the current question take precedence over earlier topics.
  if (!history.length || namedSections(query).length) return query
  const referential = /\b(it|its|that|those|these|they|them|same|also|what about|how about|and if|what if|does this|does that|the exception|the deadline)\b/i.test(query)
  const previous = [...history].reverse().find((turn) => turn.role === 'user')
  return referential && previous ? `${query}\nPrevious question: ${previous.content.slice(0, 1200)}` : query
}

export function safeSourceUrl(value?: string): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[()\s<>]/.test(value)) return undefined
    return url.toString()
  } catch { return undefined }
}

export function statuteUrl(code: string, section: string): string {
  return `https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?sectionNum=${encodeURIComponent(section)}.&lawCode=${encodeURIComponent(code)}`
}

export class EvidenceRegistry {
  readonly sources: Evidence[] = []

  add(label: string, text: string, kind: string, url?: string): Evidence | undefined {
    const cleanLabel = label.replace(/\s+/g, ' ').trim().slice(0, 180)
    const cleanText = text.trim().slice(0, (kind === 'lookup_section' || kind === 'official live statute') ? 32000 : 6000)
    if (!cleanLabel || cleanText.length < 20) return undefined
    const existing = this.sources.find((s) => s.label.toLowerCase() === cleanLabel.toLowerCase() && s.kind === kind && s.text === cleanText)
    if (existing) {
      if (!existing.url) existing.url = safeSourceUrl(url)
      return existing
    }
    if (this.sources.length >= 80) return undefined
    const source = { id: this.sources.length + 1, label: cleanLabel, text: cleanText, kind, url: safeSourceUrl(url) }
    this.sources.push(source)
    return source
  }

  // Existing tools return numbered records. Only record bodies are registered,
  // and search previews are explicitly identified as such.
  annotate(content: string, tool: string): string {
    const recordTools = new Set(['search_california_law', 'lookup_section', 'resolve_citation',
      'search_bills', 'search_forms', 'search_rules', 'search_cases', 'search_jury_instructions',
      'search_discipline', 'web_search', 'search_open_data'])
    if (!recordTools.has(tool) || /^(?:Error|No matching|No section|Unknown code)/i.test(content.trim())) return content
    const lines = content.split('\n')
    const starts: number[] = []
    for (let i = 0; i < lines.length; i++) if (/^\[\d+\]\s+\S/.test(lines[i])) starts.push(i)
    if (!starts.length) {
      // Exact citation resolution returns a single unnumbered record.
      if (tool === 'resolve_citation') {
        const [head, ...rest] = content.split('\n')
        const body = rest.join('\n').trim()
        const url = body.match(/^(?:Source|URL|PDF):\s*(https?:\/\/\S+)/m)?.[1]
        const source = this.add(head, body, tool, url)
        if (source) return `[S${source.id}] ${content}`
      }
      return content
    }
    for (let j = starts.length - 1; j >= 0; j--) {
      const start = starts[j]
      const end = starts[j + 1] ?? lines.length
      const rawLabel = lines[start].replace(/^\[\d+\]\s+/, '').trim()
      const statute = rawLabel.match(/^([A-Z]{2,6}) § (\d+(?:\.\d+)*[a-z]?)\b/i)
      const constitution = rawLabel.match(/^Cal\. Const\. art\. [IVXLCDM]+, § \d+(?:\.\d+)*/i)
      const label = statute || constitution ? `${(statute ?? constitution)![0]}${rawLabel.includes('(REPEALED)') ? ' (REPEALED)' : ''}` : rawLabel
      const body = lines.slice(start + 1, end).join('\n').trim()
      const url = body.match(/^(?:Source|URL):\s*(https?:\/\/\S+)/m)?.[1] ??
        (statute ? statuteUrl(statute[1], statute[2]) : undefined)
      const kind = rawLabel.includes('OFFICIAL LIVE TEXT') ? 'official live statute' : tool === 'web_search' ? 'search preview'
        : tool === 'search_cases' || /, FAM_CASES(?:[: ]|$)/.test(rawLabel) ? 'case summary or opinion excerpt'
        : tool === 'search_bills' || /, BILLS(?:[: ]|$)/.test(rawLabel) ? 'bill catalog metadata'
        : /, wp-digest(?:[: ]|$)/i.test(rawLabel) ? 'secondary digest'
        : tool
      const source = this.add(label, body, kind, url)
      if (source) lines[start] = `[S${source.id}] ${label}`
    }
    // Reverse registration above keeps the original positions stable.
    return lines.join('\n')
  }

  prompt(): string {
    let remaining = 100000
    return this.sources.flatMap((s) => {
      if (remaining < 100) return []
      const text = s.text.slice(0, remaining)
      remaining -= text.length
      return [`[S${s.id}] ${s.label} (${s.kind})\n${text}`]
    }).join('\n\n')
  }
}

export function checkAnswer(answer: string, sources: Evidence[], query = ''): string | null {
  const ids = [...answer.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]))
  if (!ids.length) return 'The answer has no source references.'
  if (/\[[^\]]+\]\(https?:/i.test(answer)) return 'Use source references instead of model-generated links.'
  if (/\[\d+\]/.test(answer)) return 'Use server-assigned source references instead of search-result numbers.'
  if (ids.some((id) => !sources.some((s) => s.id === id))) return 'The answer cites a source that was not retrieved.'
  if (ids.some((id) => sources.find((s) => s.id === id)?.kind === 'search preview')) return 'Search previews cannot establish a legal rule; retrieve the underlying page.'
  // Reject raw URLs and markdown images from the model; only server-issued citations can be links.
  if (/!\[[^\]]*\]\(|https?:\/\/|<\/?(?:img|a|iframe|script)\b/i.test(answer)) return 'Use only server-assigned citations, not raw URLs or embedded content.'
  const mentioned = namedSections(answer)
  for (const ref of mentioned) {
    if (!sources.some((s) => ids.includes(s.id) && s.label.replace(/ \(REPEALED\)$/, '').toLowerCase() === statutoryCitation(ref.code, ref.section).toLowerCase())) {
      return `The answer names ${statutoryCitation(ref.code, ref.section)} without citing that section record.`
    }
  }
  // If the question asks specifically for current law, require live exact
  // sections when retrieved and refuse an expired or future version unless
  // it is clearly being discussed as a historical/future version.
  if (/\b(?:current|currently|as of today|in force|latest)\b/i.test(query)) {
    for (const ref of mentioned) {
      const label = statutoryCitation(ref.code, ref.section).toLowerCase()
      const official = sources.filter(s => s.kind === 'official live statute' && s.label.toLowerCase() === label)
      if (official.length && !official.some(s => ids.includes(s.id))) {
        return 'Cite the retrieved official live version for a current-law question.'
      }
    }
  }
  // Check substantial direct quotations against the retrieved text.
  for (const match of answer.matchAll(/[“"]([^“”"\n]{30,})[”"]/g)) {
    const normalize = (s: string) => s.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()
    if (!sources.some((s) => ids.includes(s.id) && normalize(s.text).includes(normalize(match[1])))) return 'A quotation does not match the retrieved text.'
  }
  return null
}

export function auditProblem(text: string): string | null {
  try {
    const json = text.trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\`\`\`\s*$/, '')
    const audit = JSON.parse(json) as { supported?: unknown; issues?: unknown }
    if (audit.supported === true && Array.isArray(audit.issues) && audit.issues.length === 0) return null
    const issues = Array.isArray(audit.issues) ? audit.issues.filter((i): i is string => typeof i === 'string').slice(0, 5).join('; ').slice(0, 1200) : ''
    return issues ? `Source audit found: ${issues}` : 'The source audit did not confirm support.'
  } catch {
    return 'The source audit did not return a valid result.'
  }
}

export function linkAnswer(answer: string, sources: Evidence[]): string {
  return answer.replace(/\[S(\d+)\]/g, (marker, id: string) => {
    const source = sources.find((s) => s.id === Number(id))
    if (!source) return marker
    const label = source.label.replace(/[\[\]]/g, '').slice(0, 90) +
      (source.kind === 'official live statute' ? ' · official text' : '')
    return source.url ? `[${label}](${source.url})` : `(${label})`
  })
}
