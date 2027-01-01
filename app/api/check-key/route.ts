import { NextRequest, NextResponse } from 'next/server'
import { createChat, providerDefaults } from '@/lib/llm'
import { requestCredentials } from '@/lib/request-credentials'
import { readJsonObject } from '@/lib/validate'

export const dynamic = 'force-dynamic'

// Use the identical provider adapter as research. A separate implementation
// previously sent OpenRouter, Mistral and Orchestrate keys to Sarvam.
const headers = { 'Cache-Control': 'no-store' }
export async function POST(req: NextRequest) {
  const parsed = await readJsonObject(req, { allowEmpty: true, maxBytes: 16 * 1024 })
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers })
  const credentials = requestCredentials(req.headers, parsed.value)
  if (!credentials.ok) return NextResponse.json({ ok: false, error: credentials.error }, { status: 400, headers })
  const options = credentials.value
  if (!options.apiKey) return NextResponse.json({ ok: false, error: 'No key provided.' }, { status: 400, headers })
  const model = options.model ?? providerDefaults(options.provider).model
  try {
    const result = await createChat({
      system: 'Reply with OK only.',
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 16,
    }, { ...options, signal: AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]) })
    return NextResponse.json({ ok: true, provider: result.provider, model: result.model }, { headers })
  } catch (error) {
    // Never expose a raw upstream body: it could contain a credential.
    const message = error instanceof Error ? error.message : ''
    const hint = message.includes('Authentication error') ? 'The provider rejected this key.'
      : message.includes('Model error') ? 'The provider could not use this model.'
        : 'The provider is unavailable or could not complete the request.'
    return NextResponse.json({ ok: false, provider: options.provider, model, error: hint }, { headers })
  }
}
