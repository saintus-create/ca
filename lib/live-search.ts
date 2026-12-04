// Live (network) search that is not part of the shipped corpus:
//   search_open_data — California's open data portal (data.ca.gov, CKAN 3).
//   Public and keyless: every state agency, and many cities and counties,
//   publish there. (Case law lives in dataset-search.ts, which queries
//   CourtListener inside search_cases.)
//
// Both degrade gracefully: a failed or unauthenticated call returns a plain
// explanation the model can relay, never an exception that kills the run.

export interface LiveSearchResult {
  content: string
  ok: boolean
}

// ------------------------------------------------------------- open data

function stripHtml(s: string): string {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

interface CKANPackage {
  title?: string
  name?: string
  notes?: string
  organization?: { title?: string; name?: string }
  num_resources?: number
}

interface CKANResponse {
  success?: boolean
  result?: { count?: number; results?: CKANPackage[] }
  help?: string
}

/**
 * Search data.ca.gov (California's open data portal, CKAN 3). Keyless and
 * public: state agencies publish datasets here, and many cities and counties
 * mirror their records too. Returns dataset titles, publishers, and links —
 * the raw data itself is fetched by whoever needs it, from the listed URLs.
 */
export async function searchOpenData(query: string, opts: { limit?: number } = {}): Promise<LiveSearchResult> {
  const q = String(query || '').trim()
  if (!q) return { ok: false, content: 'No query provided.' }
  try {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 10)
    const params = new URLSearchParams({ q, rows: String(limit) })
    const res = await fetch(`https://data.ca.gov/api/3/action/package_search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) {
      return { ok: false, content: `data.ca.gov responded with HTTP ${res.status}. Try again later.` }
    }
    const data = (await res.json()) as CKANResponse
    let results = data.result?.results || []
    let total = data.result?.count ?? results.length
    // CKAN matches literally; a multi-word phrase often finds nothing even
    // when a single head term does. Retry once with the first significant word.
    if (!results.length) {
      const head = q
        .split(/\s+/)
        .filter((w) => w.length > 3 && !/^(the|and|for|with|from|that|this)$/i.test(w))[0]
      if (head && head.toLowerCase() !== q.toLowerCase()) {
        const retry = await fetch(`https://data.ca.gov/api/3/action/package_search?${new URLSearchParams({ q: head, rows: String(limit) }).toString()}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        })
        if (retry.ok) {
          const retryData = (await retry.json()) as CKANResponse
          results = retryData.result?.results || []
          total = retryData.result?.count ?? results.length
        }
      }
    }
    if (!results.length) {
      return { ok: true, content: `data.ca.gov has no datasets matching "${q}". Try broader terms (a county name, "housing", "crime", "budget").` }
    }
    const lines = [`California open data portal (data.ca.gov) datasets for "${q}" (${total} total):`, '']
    results.forEach((p, i) => {
      const title = p.title || p.name || 'Untitled dataset'
      const org = p.organization?.title || p.organization?.name || ''
      const notes = stripHtml(p.notes || '').slice(0, 220)
      lines.push(`[${i + 1}] ${title}${org ? ` — ${org}` : ''}${p.num_resources ? ` (${p.num_resources} resources)` : ''}`)
      if (notes) lines.push(`    ${notes}`)
      lines.push(`    https://data.ca.gov/dataset/${p.name || ''}`)
      lines.push('')
    })
    lines.push('These are the publishers\' own datasets; check each portal for terms of use and refresh dates.')
    return { ok: true, content: lines.join('\n').trim() }
  } catch (e) {
    return { ok: false, content: `Open data search failed: ${e instanceof Error ? e.message : 'network error'}.` }
  }
}
