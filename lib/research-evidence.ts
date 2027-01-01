// Source records used by the answer pass. References are assigned by the server.
import { CODE_NAMES } from './query-language.ts'

export type Evidence = { id: number; label: string; text: string; url?: string; kind: string }
export type ResearchTurn = { role: 'user' | 'assistant'; content: string }

const STATUTE_CODES = Object.keys(CODE_NAMES).filter((c) =>
  !['ROC', 'FORMS', 'BILLS', 'FAM_CASES', 'DIRECTORY', 'WPDIGEST', 'CACI', 'CJP'].includes(c),
)

export function namedSections(query: string): Array<{ code: string; section: string }> {
  const found: Array<{ code: string; section: string }> = []
  for (const code of STATUTE_CODES) {
    const names = [code, CODE_NAMES[code]].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const re = new RegExp('\\b(?:' + names.join('|') + ')\\s*(?:§{1,2}|sections?|sec\\.?)?\\s*(\\d+(?:\\.\\d+)*)\\b', 'gi')
    for (const match of query.matchAll(re)) {
      if (!found.some((r) => r.code === code && r.section === match[1])) found.push({ code, section: match[1] })
    }
  }
  return found.slice(0, 6)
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
    const cleanText = text.trim().slice(0, kind === 'lookup_section' ? 32000 : 6000)
    if (!cleanLabel || cleanText.length < 20) return undefined
    const existing = this.sources.find((s) => s.label.toLowerCase() === cleanLabel.toLowerCase() && s.kind === kind)
    if (existing) {
      if (cleanText.length > existing.text.length) existing.text = cleanText
      if (!existing.url) existing.url = safeSourceUrl(url)
      return existing
    }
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
      const statute = rawLabel.match(/^([A-Z]{2,6}) § (\d+(?:\.\d+)*)\b/)
      const label = statute ? `${statute[0]}${rawLabel.includes('(REPEALED)') ? ' (REPEALED)' : ''}` : rawLabel
      const body = lines.slice(start + 1, end).join('\n').trim()
      const url = body.match(/^(?:Source|URL):\s*(https?:\/\/\S+)/m)?.[1] ??
        (statute ? statuteUrl(statute[1], statute[2]) : undefined)
      const kind = tool === 'web_search' ? 'search preview' : tool === 'search_cases' ? 'case summary or opinion excerpt' : tool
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

export function checkAnswer(answer: string, sources: Evidence[]): string | null {
  const ids = [...answer.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]))
  if (!ids.length) return 'The answer has no source references.'
  if (/\[[^\]]+\]\(https?:/i.test(answer)) return 'Use source references instead of model-generated links.'
  if (/\[\d+\]/.test(answer)) return 'Use server-assigned source references instead of search-result numbers.'
  if (ids.some((id) => !sources.some((s) => s.id === id))) return 'The answer cites a source that was not retrieved.'
  if (ids.every((id) => sources.find((s) => s.id === id)?.kind === 'search preview')) return 'Search previews alone cannot establish a legal rule.'
  const mentioned = namedSections(answer)
  for (const ref of mentioned) {
    if (!sources.some((s) => s.label === `${ref.code} § ${ref.section}` || s.label === `${ref.code} § ${ref.section} (REPEALED)`)) {
      return `The answer names ${ref.code} § ${ref.section} without a retrieved section record.`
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
    const label = source.label.replace(/[\[\]]/g, '').split(', ')[0].slice(0, 90)
    return source.url ? `[${label}](${source.url})` : `(${label})`
  })
}
