// A single credential-selection contract for all public LLM endpoints.
import { providerForKey, resolveProvider, type ChatOptions, type LlmProvider } from './llm.ts'
import { fail, LIMITS, optionalString, type Parsed } from './validate.ts'

const browserProviders: readonly LlmProvider[] = [
  'sarvam', 'venice', 'anthropic', 'cloudflare', 'orchestrate', 'openrouter', 'mistral', 'vercel',
]

export function requestCredentials(headers: Headers, body: Record<string, unknown> = {}): Parsed<ChatOptions & { provider: LlmProvider }> {
  const key = optionalString(headers.get('X-LLM-API-Key') ?? body.apiKey, 'API key', { max: LIMITS.apiKey })
  if (!key.ok) return key
  if (key.value && /\s/.test(key.value)) return fail('API key must not contain whitespace.')
  const requested = optionalString(headers.get('X-LLM-Provider') ?? body.provider, 'provider', { max: 32 })
  if (!requested.ok) return requested
  const explicit = requested.value?.toLowerCase() as LlmProvider | undefined
  if (explicit && !browserProviders.includes(explicit)) return fail('Unsupported language model provider.')
  const inferred = providerForKey(key.value)
  if (inferred && explicit && inferred !== explicit) return fail('This API key belongs to a different provider.')
  // A provider header alone must never switch to another server-owned credential.
  const provider = key.value ? explicit ?? inferred ?? resolveProvider() : resolveProvider()
  if (key.value && provider === 'pollinations') return fail('Choose the provider that issued this API key.')
  const account = optionalString(headers.get('X-Cloudflare-Account') ?? body.accountId, 'Cloudflare account id', {
    max: LIMITS.accountId, pattern: /^[a-f0-9]{32}$/i, patternHint: 'a 32-character hex account id',
  })
  if (!account.ok) return account
  const model = optionalString(headers.get('X-LLM-Model') ?? body.model, 'model', { max: LIMITS.model })
  if (!model.ok) return model
  if (key.value && provider === 'cloudflare' && !account.value && !process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    return fail('Cloudflare needs an account id as well as the token.')
  }
  return { ok: true, value: { provider, apiKey: key.value,
    accountId: key.value ? account.value : undefined, model: key.value ? model.value : undefined } }
}
