import { NextResponse } from 'next/server'
import { providerDefaults, resolveProvider, isProviderConfigured } from '@/lib/llm'
import { publicServerKey, serverKeysAllowed } from '@/lib/public-api'

export const dynamic = 'force-dynamic'
export async function GET() {
  const provider = resolveProvider()
  const { apiKeyEnv, model } = providerDefaults(provider)
  // Expose feature availability only, even in local development; never key prefixes.
  return NextResponse.json({ environmentStatus: {
    FIRECRAWL_API_KEY: !!publicServerKey('FIRECRAWL_API_KEY'),
    CARTESIA_API_KEY: !!publicServerKey('CARTESIA_API_KEY'),
    SARVAM_API_KEY: !!publicServerKey('SARVAM_API_KEY'),
    VENICE_API_KEY: !!publicServerKey('VENICE_API_KEY'),
    ANTHROPIC_API_KEY: !!publicServerKey('ANTHROPIC_API_KEY'),
    AI_GATEWAY_API_KEY: !!publicServerKey('AI_GATEWAY_API_KEY'),
    LLM_PROVIDER: provider,
    LLM_MODEL: model,
    LLM_KEY_ENV: apiKeyEnv,
    LLM_KEY_CONFIGURED: (provider === 'pollinations' || serverKeysAllowed()) && isProviderConfigured(provider),
    FIRESTARTER_DISABLE_CREATION_DASHBOARD: process.env.FIRESTARTER_DISABLE_CREATION_DASHBOARD === 'true',
  } }, { headers: { 'Cache-Control': 'no-store' } })
}
