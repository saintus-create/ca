'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, Download, Loader2, Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { fetchDatasets, groupDatasets, displayTitle, displayNameFor, type DatasetInfo } from '@/components/corpus/datasets'

interface CorpusHit {
  dataset: string
  citation: string
  title: string
  url?: string
  snippet: string
  text: string
  fullLength: number
  recordId?: string
  versionStatus?: string
  history?: string
}

function sourceLink(url?: string) {
  try {
    const parsed = new URL(url ?? '')
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : undefined
  } catch { return undefined }
}

function ResultCard({ hit }: { hit: CorpusHit }) {
  const link = sourceLink(hit.url)
  const citation = hit.citation || displayTitle(hit.title) || 'Untitled record'
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{displayNameFor(hit.dataset)}</Badge>
          <Badge variant="outline">Bundled record</Badge>
        </div>
        <h3 className="mt-3 text-lg font-semibold leading-snug tracking-tight">{citation}</h3>
        {hit.title && hit.title !== hit.citation && <p className="mt-1 text-sm text-muted-foreground">{displayTitle(hit.title)}</p>}
        <p className="mt-4 whitespace-pre-line font-serif text-base leading-relaxed">{hit.snippet}</p>
        {(hit.history || hit.versionStatus) && (
          <div className="mt-4 rounded-md bg-muted px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            {hit.history && <p>{hit.history}</p>}
            {hit.versionStatus && <p className="mt-1">{hit.versionStatus}</p>}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border/70 pt-4">
          {link && <Button variant="outline" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight aria-hidden="true" /></a></Button>}
          {hit.recordId && <span className="font-mono text-xs text-muted-foreground">{hit.recordId}</span>}
        </div>
        {hit.text && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-brand-ink">Read {hit.fullLength > hit.text.length ? 'retrieved excerpt' : 'record text'}</summary>
            <div className="mt-3 whitespace-pre-wrap break-words rounded-md border border-border p-4 font-serif text-sm leading-relaxed">
              {hit.text}{hit.fullLength > hit.text.length && <p className="mt-3 font-sans text-xs text-muted-foreground">Excerpt only. Open the linked source or export the complete dataset.</p>}
            </div>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

export function CorpusBrowser() {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CorpusHit[] | null>(null)
  const [submitted, setSubmitted] = useState<{ query: string; scope: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [indexError, setIndexError] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let mounted = true
    fetchDatasets().then(data => { if (mounted) setDatasets(data) })
      .catch(() => { if (mounted) setIndexError(true) })
    return () => { mounted = false; abortRef.current?.abort() }
  }, [])

  const selectedInfo = datasets.find(d => d.code === selected)
  const total = datasets.reduce((sum, d) => sum + d.rows, 0)

  async function runSearch(e: React.FormEvent) {
    e.preventDefault()
    if (!query.trim()) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const request = { query: query.trim(), scope: selectedInfo?.name ?? 'All sources' }
    setSubmitted(request)
    setLoading(true)
    setError('')
    setHits(null)
    try {
      const params = new URLSearchParams({ q: request.query, limit: '25' })
      if (selected) params.set('dataset', selected.toUpperCase())
      const res = await fetch('/api/corpus-search?' + params, { signal: controller.signal })
      const data = await res.json()
      if (!res.ok || !Array.isArray(data.hits)) throw new Error(data.error || 'Search is temporarily unavailable.')
      if (!controller.signal.aborted) setHits(data.hits)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Search failed. Please retry.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-12">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-citation">Research library</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight sm:text-4xl">California legal sources</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">Search the actual text and records, without an AI-generated answer. Check linked authorities for current law.</p>
        </div>
        {datasets.length > 0 && <div className="flex gap-5 text-sm text-muted-foreground"><div><strong className="block text-xl text-foreground">{total.toLocaleString()}</strong> Records</div><div><strong className="block text-xl text-foreground">{datasets.length}</strong> Collections</div></div>}
      </header>

      <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start">
        <aside aria-label="Source filters" className="space-y-4 lg:sticky lg:top-6">
          <Card className="gap-0 py-0 shadow-none">
            <CardContent className="space-y-4 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4 text-brand-ink" aria-hidden="true" /> Search scope</div>
              <label htmlFor="corpus-scope" className="block text-xs text-muted-foreground">Collection</label>
              <select id="corpus-scope" value={selected} onChange={e => setSelected(e.target.value)} className="w-full rounded-md border border-input bg-background p-2 text-sm focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">All California sources</option>
                {groupDatasets(datasets).map(({ group, items }) => <optgroup key={group} label={group}>{items.map(d => <option key={d.code} value={d.code}>{d.name}</option>)}</optgroup>)}
              </select>
              {indexError && <p role="alert" className="text-xs text-destructive">The collection index could not load. You can still search all sources.</p>}
              {selectedInfo ? (
                <div className="rounded-md bg-muted p-3">
                  <p className="text-sm font-medium">{selectedInfo.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{selectedInfo.rows.toLocaleString()} records · bundled snapshot</p>
                  <p className="mt-3 flex items-center gap-1.5 text-xs font-medium"><Download className="size-3" aria-hidden="true" /> Export collection</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">{['jsonl', 'json', 'csv', 'md'].map(format => <Button key={format} variant="outline" size="sm" asChild><a href={'/api/corpus-export?dataset=' + encodeURIComponent(selectedInfo.code) + '&format=' + format}>{format === 'md' ? 'Markdown' : format.toUpperCase()}</a></Button>)}</div>
                </div>
              ) : <p className="text-xs leading-relaxed text-muted-foreground">Select a collection to narrow results and access complete dataset exports.</p>}
            </CardContent>
          </Card>
          <div className="rounded-lg border border-border p-4 text-sm">
            <p className="font-medium">Authority and currency</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Legislation, case annotations, jury instructions and statutes are different source types. An imported record is not confirmation that it is still in force.</p>
            <a className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-citation underline underline-offset-4" href="/method">Research method <ArrowUpRight className="size-3.5" aria-hidden="true" /></a>
          </div>
        </aside>
        <section aria-label="Search results" className="min-w-0 space-y-4">
          <form onSubmit={runSearch} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-sm">
            <label htmlFor="corpus-query" className="sr-only">Search the selected legal sources</label>
            <Search className="ml-2 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input id="corpus-query" value={query} onChange={e => setQuery(e.target.value)} maxLength={400} placeholder="Section, citation, or legal topic" className="min-w-36 flex-1 border-0 shadow-none" />
            {query && <Button type="button" variant="ghost" size="icon" aria-label="Clear search query" onClick={() => setQuery('')}><X /></Button>}
            <Button type="submit" disabled={!query.trim() || loading} className="bg-brand text-brand-foreground hover:bg-brand/90">{loading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} Search</Button>
          </form>
          <div aria-live="polite" role="status" className="min-h-5 text-sm text-muted-foreground">
            {loading ? 'Searching the collection…' : submitted && hits ? `${hits.length} results for “${submitted.query}” · ${submitted.scope}` : 'Search by a specific citation for the most precise results.'}
          </div>
          {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
          {!loading && !error && hits === null && <Card className="border-dashed py-10 shadow-none"><CardContent className="flex flex-col items-center gap-3 text-center"><BookOpen className="size-9 text-brand-ink" aria-hidden="true" /><h2 className="font-serif text-xl font-semibold">Find the authority behind your research</h2><p className="max-w-md text-sm text-muted-foreground">Try <button type="button" className="font-medium text-citation underline" onClick={() => setQuery('Family Code 6320')}>Family Code 6320</button>, <button type="button" className="font-medium text-citation underline" onClick={() => setQuery('CACI 400')}>CACI 400</button>, or a court rule number.</p></CardContent></Card>}
          {hits?.length === 0 && <Card className="py-8 shadow-none"><CardContent><h2 className="font-medium">No matching records</h2><p className="mt-2 text-sm text-muted-foreground">Check the citation, broaden the scope, or use different search terms.</p></CardContent></Card>}
          {hits && hits.length > 0 && <ul className="space-y-3">{hits.map((hit, i) => <li key={hit.recordId || hit.dataset + '-' + hit.citation + '-' + i}><ResultCard hit={hit} /></li>)}</ul>}
        </section>
      </div>
    </div>
  )
}
