import { NextRequest, NextResponse } from 'next/server'
import { LIMITS, readJsonObject, requiredString } from '@/lib/validate'
import {
  createChat,
  isProviderConfigured,
  providerDefaults,
  providerForKey,
  resolveProvider,
  type LlmProvider,
} from '@/lib/llm'

export async function POST(req: NextRequest) {
  try {
    const body = await readJsonObject(req)
    if (!body.ok) return NextResponse.json({ error: body.error }, { status: 400 })

    const queryResult = requiredString(body.value.query, 'query', { max: LIMITS.followUpQuery })
    if (!queryResult.ok) return NextResponse.json({ error: queryResult.error }, { status: 400 })
    const query = queryResult.value

    // The research provider (Sarvam by default, Anthropic as a fallback)
    // answers follow-up generation too, so one key covers both routes. A key
    // supplied by the browser is used for this request only.
    const browserKey = req.headers.get('X-LLM-API-Key')?.trim() || undefined
    const browserProviderHeader = req.headers.get('X-LLM-Provider')?.trim().toLowerCase()
    const browserProvider: LlmProvider | undefined =
      browserProviderHeader === 'sarvam' ||
      browserProviderHeader === 'venice' ||
      browserProviderHeader === 'anthropic' ||
      browserProviderHeader === 'cloudflare' ||
      browserProviderHeader === 'orchestrate' ||
      browserProviderHeader === 'openrouter' ||
      browserProviderHeader === 'mistral' ||
      browserProviderHeader === 'vercel'
        ? browserProviderHeader
        : undefined
    const provider = browserProvider ?? providerForKey(browserKey) ?? resolveProvider()
    if (!isProviderConfigured(provider, browserKey)) {
      return NextResponse.json(
        { error: `${providerDefaults(provider).apiKeyEnv} is not configured` },
        { status: 500 }
      )
    }

    // Generate follow-up questions based on the initial query
    const prompt = `Based on this search query: "${query}"

Generate 5 relevant follow-up questions that would help explore this topic further. The questions should:
1. Be directly related to the original query
2. Explore different aspects or deeper details
3. Be concise and clear

Format the response as a JSON array of strings, like:
["question 1", "question 2", "question 3", "question 4", "question 5"]

Only return the JSON array, nothing else.`

    const result = await createChat({
      system: 'You write concise follow-up research questions and reply with JSON only.',
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 400,
    }, browserKey || browserProvider
      ? {
          apiKey: browserKey,
          provider: browserProvider,
          accountId: req.headers.get('X-Cloudflare-Account')?.trim() || undefined,
        }
      : undefined)

    // Reasoning-capable models may return thinking blocks before the answer,
    // so use the concatenated text rather than the first block.
    const text = result.text
    if (!text) {
      // A reasoning model can answer with thinking only, or refuse. Follow-up
      // chips are a nicety: degrade to none rather than failing the panel.
      return NextResponse.json({ questions: [] })
    }

    // Parse the JSON response (tolerating a Markdown code fence)
    try {
      const json = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
      const questions = JSON.parse(json)
      if (!Array.isArray(questions)) {
        throw new Error('Response is not an array')
      }

      const seen = new Set([query.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()])
      const unique: string[] = []
      for (const question of questions) {
        if (typeof question !== 'string') continue
        const text = question.trim()
        const key = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        if (!key || text.length > 200 || seen.has(key)) continue
        seen.add(key)
        unique.push(text)
        if (unique.length === 5) break
      }
      return NextResponse.json({ questions: unique })
    } catch {
      // Failed to parse follow-up questions
      return NextResponse.json({ questions: [] })
    }

  } catch {
    // Error generating follow-up questions
    return NextResponse.json(
      { error: 'Failed to generate follow-up questions' },
      { status: 500 }
    )
  }
}
