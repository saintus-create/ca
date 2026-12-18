// API keys held in the visitor's own browser.
//
// A deployment can set its keys in the environment, but that means a redeploy
// before the app can be used at all. This lets someone paste their own key and
// start immediately: it is stored in localStorage, sent as a header on each
// request, and used for that request only. It is never written to the server's
// environment, so it cannot leak to another visitor.
//
// The trade-off is honest and worth knowing: a key in localStorage is readable
// by any script running on the page, and by anyone using that browser profile.
// That is fine for your own machine; for a shared or public deployment, set the
// key in the environment instead.

export const LLM_KEY_STORAGE = 'ca-llm-key'
export const LLM_PROVIDER_STORAGE = 'ca-llm-provider'
export const FIRECRAWL_KEY_STORAGE = 'ca-firecrawl-key'
export const CLOUDFLARE_ACCOUNT_STORAGE = 'ca-cloudflare-account'

export type BrowserProvider =
  | 'sarvam'
  | 'venice'
  | 'anthropic'
  | 'cloudflare'
  | 'orchestrate'
  | 'openrouter'
  | 'mistral'
  | 'vercel'

function read(name: string): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(name)?.trim() ?? ''
  } catch {
    // Private mode, or storage disabled.
    return ''
  }
}

function write(name: string, value: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (value.trim()) window.localStorage.setItem(name, value.trim())
    else window.localStorage.removeItem(name)
    return true
  } catch {
    return false
  }
}

export function readLlmKey(): string {
  return read(LLM_KEY_STORAGE)
}

export function readLlmProvider(): BrowserProvider | '' {
  // Infer a provider from the saved key first. This repairs older browser
  // sessions where a Vercel Gateway key was saved before the provider existed.
  const key = read(LLM_KEY_STORAGE)
  if (key.startsWith('vck_')) return 'vercel'
  if (key.startsWith('cfat_')) return 'cloudflare'
  if (key.startsWith('sk-ant-')) return 'anthropic'
  if (key.startsWith('sk-or-')) return 'openrouter'

  const value = read(LLM_PROVIDER_STORAGE)
  return value === 'sarvam' ||
    value === 'venice' ||
    value === 'anthropic' ||
    value === 'cloudflare' ||
    value === 'orchestrate' ||
    value === 'openrouter' ||
    value === 'mistral' ||
    value === 'vercel'
    ? value
    : ''
}

export function readCloudflareAccount(): string {
  return read(CLOUDFLARE_ACCOUNT_STORAGE)
}

export function readFirecrawlKey(): string {
  return read(FIRECRAWL_KEY_STORAGE)
}

/** Headers carrying whatever keys this browser holds. */
export function keyHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const llmKey = readLlmKey()
  if (llmKey) headers['X-LLM-API-Key'] = llmKey
  const provider = readLlmProvider()
  if (provider) headers['X-LLM-Provider'] = provider
  const firecrawlKey = readFirecrawlKey()
  if (firecrawlKey) headers['X-Firecrawl-API-Key'] = firecrawlKey
  const account = readCloudflareAccount()
  if (account) headers['X-Cloudflare-Account'] = account
  return headers
}

export function saveKeys(input: {
  llmKey: string
  provider: BrowserProvider | ''
  firecrawlKey: string
  cloudflareAccount?: string
}): boolean {
  const results = [
    write(LLM_KEY_STORAGE, input.llmKey),
    write(LLM_PROVIDER_STORAGE, input.provider),
    write(FIRECRAWL_KEY_STORAGE, input.firecrawlKey),
  ]
  if (input.cloudflareAccount !== undefined) {
    results.push(write(CLOUDFLARE_ACCOUNT_STORAGE, input.cloudflareAccount))
  }
  return results.every(Boolean)
}
