import { NextRequest, NextResponse } from 'next/server'
import { codeOf, loadDataset, loadManifest } from '@/lib/corpus-search'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Format = 'jsonl' | 'json' | 'csv' | 'md'

function csvCell(value: unknown): string {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  return '"' + text.replace(/"/g, '""') + '"'
}

function safeFilename(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_')
}

/**
 * Export complete, already-ingested corpus datasets.
 * GET /api/corpus-export?dataset=FORMS&format=jsonl
 * No credentials or external service required.
 */
export async function GET(req: NextRequest) {
  const dataset = (req.nextUrl.searchParams.get('dataset') || '').trim().toUpperCase()
  const format = (req.nextUrl.searchParams.get('format') || 'jsonl').toLowerCase() as Format

  if (!/^[A-Z0-9_-]{2,16}$/.test(dataset)) {
    return NextResponse.json({ error: 'Provide a valid dataset code.' }, { status: 400 })
  }
  if (!['jsonl', 'json', 'csv', 'md'].includes(format)) {
    return NextResponse.json({ error: 'Format must be jsonl, json, csv, or md.' }, { status: 400 })
  }

  try {
    const manifest = await loadManifest()
    const assetKey = Object.keys(manifest.assets).find((key) => codeOf(key).toUpperCase() === dataset)
    if (!assetKey) return NextResponse.json({ error: 'Dataset not found.' }, { status: 404 })

    const records = await loadDataset(assetKey)
    const rows = records.map((record) => ({
      dataset,
      citation: record.citation,
      title: record.title,
      text: record.text,
      url: record.url ?? '',
      id: record.id ?? '',
      recordKind: record.recordKind ?? '',
      path: record.path ?? '',
      history: record.history ?? '',
      extra: record.extra ?? {},
    }))

    let body: string
    let contentType: string
    if (format === 'json') {
      body = JSON.stringify({ dataset, count: rows.length, records: rows }, null, 2)
      contentType = 'application/json; charset=utf-8'
    } else if (format === 'csv') {
      const columns = ['dataset', 'citation', 'title', 'text', 'url', 'id', 'recordKind', 'path', 'history', 'extra'] as const
      body = [columns.join(','), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))].join('\r\n')
      contentType = 'text/csv; charset=utf-8'
    } else if (format === 'md') {
      body = rows.map((row) => [
        `# ${row.citation || row.title || row.id || 'Untitled record'}`,
        row.title && row.title !== row.citation ? `\n**Title:** ${row.title}` : '',
        row.url ? `\n**Source:** ${row.url}` : '',
        row.history ? `\n**History:** ${row.history}` : '',
        row.text ? `\n\n${row.text}` : '',
        row.extra && Object.keys(row.extra).length ? `\n\n**Metadata**\n\n\`\`\`json\n${JSON.stringify(row.extra, null, 2)}\n\`\`\`` : '',
      ].join('')).join('\n\n---\n\n')
      contentType = 'text/markdown; charset=utf-8'
    } else {
      body = rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
      contentType = 'application/x-ndjson; charset=utf-8'
    }

    return new NextResponse(body, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${safeFilename(dataset)}.${format === 'md' ? 'md' : format}"`,
        'Cache-Control': 'private, no-store',
        'X-Corpus-Dataset': dataset,
        'X-Corpus-Records': String(rows.length),
      },
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Corpus export failed.' },
      { status: 500 },
    )
  }
}
