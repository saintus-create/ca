import { NextRequest, NextResponse } from 'next/server'
import { providerDefaults, providerForKey, resolveProvider, type LlmProvider } from '@/lib/llm'
import { LIMITS, optionalString, readJsonObject } from '@/lib/validate'

// Answers one question: does this key actually work with this provider?
//
// The key is used for this single request and never stored or logged, so it is
// safe to call with a key the visitor has typed but not yet saved. The provider
// is asked for a one-token completion, which is the smallest call that
// distinguishes a good key from a rejected one.

const TIMEOUT_MS = 20_000

function providerFrom(value: string | null): LlmProvider | undefined {
  const provider = value?.trim().toLowerCase()
  return provider === 'sarvam' ||
    provider === 'venice' ||
    provider === 'anthropic' ||
    provider === 'cloudflare' ||
    provider === 'orchestrate' ||
    provider === 'openrouter' ||
    provider === 'mistral' ||
    provider === 'vercel'
    ? provider
    : undefined
}

export async function POST(req: NextRequest) {
  // An empty body is allowed: the key may arrive in the header instead. A body
  // that is present but malformed is still an error.
  let body: Record<string, unknown> = {}
  const hasBody = req.headers.get('content-length') !== '0' && req.method === 'POST'
  if (hasBody) {
    const parsed = await readJsonObject(req)
    if (!parsed.ok) {
      // No body at all is fine; a body of the wrong shape is not.
      const text = parsed.error
      if (!text.includes('required')) return NextResponse.json({ ok: false, error: text }, { status: 400 })
    } else {
      body = parsed.value
    }
  }

  const apiKey = (req.headers.get('X-LLM-API-Key') || String(body.apiKey ?? '')).trim()
  if (!apiKey) {
    return NextResponse.json({ ok: false, error: 'No key provided.' }, { status: 400 })
  }
  if (apiKey.length > LIMITS.apiKey) {
    return NextResponse.json({ ok: false, error: 'That key is too long to be a real key.' }, { status: 400 })
  }

  const provider =
    providerFrom(req.headers.get('X-LLM-Provider') || String(body.provider ?? '') || null) ??
    providerForKey(apiKey) ??
    resolveProvider()
  const accountResult = optionalString(
    req.headers.get('X-Cloudflare-Account') ?? body.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID,
    'Cloudflare account id',
    { max: LIMITS.accountId, pattern: /^[a-f0-9]{32}$/, patternHint: 'a 32-character hex account id' },
  )
  if (!accountResult.ok) return NextResponse.json({ ok: false, error: accountResult.error }, { status: 400 })
  const accountId = accountResult.value ?? ''
  const modelResult = optionalString(req.headers.get('X-LLM-Model') ?? body.model, 'model', {
    max: LIMITS.model,
  })
  if (!modelResult.ok) return NextResponse.json({ ok: false, error: modelResult.error }, { status: 400 })
  const model = modelResult.value ?? providerDefaults(provider).model

  try {
    let url: string
    let headers: Record<string, string>
    let payload: unknown

    if (provider === 'cloudflare') {
      if (!accountId) {
        return NextResponse.json(
          { ok: false, error: 'Cloudflare needs an account id as well as the token.' },
          { status: 200 },
        )
      }
      const base = process.env.CLOUDFLARE_BASE_URL || 'https://api.cloudflare.com/client/v4'
      url = `${base.replace(/\/+$/, '')}/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`
      headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }
      payload = { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
    } else if (provider === 'anthropic') {
      url = 'https://api.anthropic.com/v1/messages'
      headers = {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      }
      payload = { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
    } else {
      const base =
        provider === 'venice'
          ? (process.env.VENICE_BASE_URL || 'https://api.venice.ai/api/v1')
          : provider === 'vercel'
            ? (process.env.VERCEL_AI_GATEWAY_BASE_URL || 'https://ai-gateway.vercel.sh/v1')
            : (process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai/v1')
      url = `${base.replace(/\/+$/, '')}/chat/completions`
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'api-subscription-key': apiKey,
      }
      payload = { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })

    if (response.ok) {
      return NextResponse.json({ ok: true, provider, model })
    }

    const raw = await response.text().catch(() => '')
    let detail = raw.slice(0, 300)
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string; code?: string } }
      if (parsed.error?.message) detail = parsed.error.message
      if (parsed.error?.code) detail = `${detail} (${parsed.error.code})`
    } catch {
      /* keep the raw text */
    }

    const hint =
      response.status === 401 || response.status === 403
        ? 'The provider rejected this key.'
        : response.status === 404
          ? `The provider does not recognise the model ${model}.`
          : 'The provider returned an error.'

    return NextResponse.json(
      { ok: false, provider, model, status: response.status, error: `${hint} ${detail}`.trim() },
      { status: 200 },
    )
  } catch (error) {
    const message =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
        ? `No response within ${TIMEOUT_MS / 1000}s.`
        : error instanceof Error
          ? error.message
          : 'Unknown error'
    return NextResponse.json({ ok: false, provider, model, error: message }, { status: 200 })
  }
}
