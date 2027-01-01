import { NextRequest, NextResponse } from 'next/server'
import { FirecrawlClient } from '@/lib/firecrawl-client'
import { publicServerKey } from '@/lib/public-api'
import { readJsonObject, optionalString, LIMITS } from '@/lib/validate'

export async function POST(request: NextRequest) {
  const parsed = await readJsonObject(request, { maxBytes: 32 * 1024 })
  if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  const { url, urls } = parsed.value
  const key = optionalString(request.headers.get('X-Firecrawl-API-Key'), 'Firecrawl key', { max: LIMITS.apiKey })
  if (!key.ok) return NextResponse.json({ success: false, error: key.error }, { status: 400 })
  const apiKey = key.value || publicServerKey('FIRECRAWL_API_KEY')
  if (!apiKey) return NextResponse.json({ success: false, error: 'Web scraping is not configured for this request.' }, { status: 503 })
  const targets = typeof url === 'string' && urls === undefined ? [url] : url === undefined && Array.isArray(urls) ? urls : []
  if (!targets.length || targets.length > 5 || targets.some(target => !publicUrl(target))) {
    return NextResponse.json({ success: false, error: 'Provide 1–5 public HTTPS URLs, without credentials.' }, { status: 400 })
  }
  try {
    const apiUrl = process.env.FIRECRAWL_BASE_URL?.replace(/\/+$/, '') || undefined
    const app = new FirecrawlClient(apiKey, apiUrl)
    const options = { formats: ['markdown'] as ['markdown'] }
    const result = typeof url === 'string'
      ? await app.scrapeUrl(targets[0], options)
      : await app.batchScrapeUrls(targets, options)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ success: false, error: 'Web scraping failed. Please retry.' }, { status: 502 })
  }
}

function publicUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.port && host.includes('.') && !/^\d/.test(host) &&
      !/\.(?:local|internal|localhost|test|invalid)$/.test(host)
  } catch { return false }
}
