// Direct, read-only lookup from California Legislative Information. Only the
// code and section are sent to the fixed official host, never the user's
// question, key, case details or conversation context.
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { CODE_NAMES } from './query-language.ts'
import { statuteUrl } from './research-evidence.ts'

export interface OfficialStatute {
  code: string
  section: string
  text: string
  history: string
  url: string
  retrievedAt: string
}

const normal = (value: string) => value.replace(/\s+/g, ' ').trim()
function isElement(node: Tree.Node): node is Tree.Element { return 'tagName' in node }
function children(node: Tree.Node): Tree.ChildNode[] { return 'childNodes' in node ? node.childNodes : [] }
function descendants(root: Tree.Node, match: (el: Tree.Element) => boolean): Tree.Element[] {
  const queue: Tree.Node[] = [...children(root)].reverse(), result: Tree.Element[] = []
  while (queue.length) {
    const node = queue.pop()!
    if (isElement(node) && match(node)) result.push(node)
    queue.push(...children(node).slice().reverse())
  }
  return result
}
function textOf(node: Tree.Node): string {
  if ('value' in node && node.nodeName === '#text') return node.value
  if (isElement(node) && ['script', 'style', 'template'].includes(node.tagName)) return ''
  return children(node).map(textOf).join('')
}
function findTag(node: Tree.Node, tag: string) { return descendants(node, el => el.tagName === tag) }
function findId(node: Tree.Node, id: string) { return descendants(node, el => el.attrs.some(a => a.name === 'id' && a.value === id)) }

export function parseOfficialStatutes(html: string, code: string, section: string, retrievedAt: string): OfficialStatute[] {
  const outer = findId(parse(html), 'single_law_section')
  if (outer.length !== 1) return []
  const roots = findId(outer[0], 'codeLawSectionNoHead')
  if (roots.length !== 1) return []
  const container = roots[0]
  const heading = findTag(container, 'h4')[0]
  if (!heading || !normal(textOf(heading)).endsWith(' - ' + code)) return []
  const records: OfficialStatute[] = []
  for (const block of findTag(container, 'font')) {
    const headings = findTag(block,'h6')
    if (headings.length !== 1 || normal(textOf(headings[0])).replace(/\.$/, '').toLowerCase() !== section.toLowerCase()) continue
    const paragraphs = findTag(block,'p').map(p => normal(textOf(p))).filter(Boolean)
    const historyNode = children(block).find(n => isElement(n) && n.tagName === 'i')
    const history = historyNode ? normal(textOf(historyNode)) : ''
    const text = paragraphs.join('\n\n')
    // A page containing tables cannot be represented faithfully as paragraphs.
    if (text.length >= 12 && !findTag(block,'table').length) {
      records.push({ code, section, text, history, url: statuteUrl(code, section), retrievedAt })
    }
  }
  return records
}

export function liveStatutesEnabled() {
  return process.env.CA_LIVE_STATUTES === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.CA_LIVE_STATUTES !== 'false')
}

export async function fetchOfficialStatutes(code: string, section: string, signal?: AbortSignal): Promise<OfficialStatute[]> {
  if (!liveStatutesEnabled() || !CODE_NAMES[code] || code === 'CONS' ||
      !/^[A-Z]{2,5}$/.test(code) || !/^\d+(?:\.\d+)*[a-z]?$/i.test(section)) return []
  try {
    const response = await fetch(statuteUrl(code, section), {
      redirect: 'error', cache: 'no-store',
      headers: { Accept: 'text/html', 'User-Agent': 'CaliforniaLawResearch/1.0' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return []
    const html = await response.text()
    if (html.length > 2_000_000) return []
    return parseOfficialStatutes(html, code, section, new Date().toISOString())
  } catch { return [] }
}
