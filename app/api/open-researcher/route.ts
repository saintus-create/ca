import { NextRequest, NextResponse } from 'next/server'
import { billSessionIn, measuresIn } from '@/lib/query-language'
import { namedSections, parseHistory } from '@/lib/research-evidence'
import { performResearchWithStreaming } from '@/lib/open-researcher-agent'
import { searchCorpus, type CorpusHit } from '@/lib/corpus-search'
import {
  isProviderConfigured,
  providerDefaults,
} from '@/lib/llm'
import { fetchOfficialStatutes } from '@/lib/official-statutes'
import { serverKeysAllowed } from '@/lib/public-api'
import { requestCredentials } from '@/lib/request-credentials'
import { DATASET_PATTERN, LIMITS, optionalString, readJsonObject, requiredString } from '@/lib/validate'

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-store, no-transform',
  'X-Accel-Buffering': 'no',
  'Connection': 'keep-alive',
}

/** One corpus hit as a section of a document, not a line in a dump. */
function renderHit(hit: CorpusHit, index: number): string {
  const heading =
    hit.title && hit.title.trim() && hit.title.trim() !== hit.citation.trim()
      ? `${hit.citation} — ${hit.title}`
      : hit.citation
  const snippet = hit.snippet.replace(/\s+/g, ' ').trim()
  const source = hit.url ? `\n\n[Open official source](${hit.url})` : ''
  return `### ${index + 1}. ${heading}\n\n> ${snippet}${hit.history ? '\n\n' + hit.history : ''}${hit.versionStatus ? '\n\n' + hit.versionStatus : ''}${source}`
}

/**
 * Answers straight from the California corpus, labelled as such.
 *
 * Used when the language model is missing, or configured but unusable (no
 * credit, rejected key, retired model). A model problem must not take the chat
 * down: the corpus is the part that always works.
 */
function corpusOnlyResponse(query: string, dataset: string | undefined, reason: string): NextResponse {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
      try {
        const refs = namedSections(query).filter(ref => !dataset || dataset === ref.code).slice(0, 6)
        const [hits, official] = await Promise.all([
          searchCorpus(query, dataset, 6),
          Promise.all(refs.map(ref => fetchOfficialStatutes(ref.code, ref.section))).then(results => results.flat()),
        ])
        const liveText = official.map(rec => `### ${rec.code} § ${rec.section} · Official text\n\nRetrieved ${rec.retrievedAt.slice(0, 10)}. [Open official section](${rec.url})\n\n${rec.text}\n\n${rec.history}`).join('\n\n')
        const session = billSessionIn(query)
        const measures = measuresIn(query)
        const billLinks = session && session !== '20252026' && measures.length && (!dataset || dataset === 'BILLS')
          ? 'The bundled bill catalog does not cover this session. Official LegInfo records (not retrieved or verified):\n\n' +
            measures.map(measure => `- [${measure.toUpperCase()} (${session.slice(0,4)}–${session.slice(4)})](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=${session}0${measure.toUpperCase().replace(/\s+/g,'')})`).join('\n')
          : ''
        const body = billLinks || (hits.length
          ? hits.map(renderHit).join('\n\n')
          : '_No matching sections. Try a section number, e.g. “PEN 459”, or a different phrase._')
        const intro = hits.length
          ? `**${hits.length} ${hits.length === 1 ? 'record' : 'records'}** in the California corpus for “${query}”.`
          : `No records in the California corpus matched “${query}”.`
        const notice = `> **Corpus-only result.** ${reason}\n\n`

        send({ type: 'event', event: { type: 'tool_call', tool: 'search_california_law', parameters: { query, dataset }, timestamp: Date.now() } })
        send({ type: 'event', event: { type: 'tool_result', tool: 'search_california_law', result: hits.map((h) => `[${h.citation}] ${h.snippet}`).join('\n\n'), timestamp: Date.now() } })
        send({ type: 'response', content: `${notice}${liveText ? liveText + '\n\n---\n\n' : ''}**Bundled corpus** (not live-verified)\n\n${intro}\n\n${body}` })
        send({ type: 'done' })
      } catch {
        send({ type: 'error', error: 'Corpus search failed. Please try again.' })
        send({ type: 'done' })
      } finally {
        controller.close()
      }
    },
  })
  return new NextResponse(stream, { headers: SSE_HEADERS })
}

export async function POST(req: NextRequest) {
  try {
    const bodyResult = await readJsonObject(req)
    if (!bodyResult.ok) return NextResponse.json({ error: bodyResult.error }, { status: 400 })
    const body = bodyResult.value

    const queryResult = requiredString(body.query, 'query', { max: LIMITS.query })
    if (!queryResult.ok) return NextResponse.json({ error: queryResult.error }, { status: 400 })
    const query = queryResult.value
    const history = parseHistory(body.history)
    if (!history) return NextResponse.json({ error: 'Invalid conversation history.' }, { status: 400 })

    const datasetResult = optionalString(body.dataset, 'dataset', {
      max: 16,
      pattern: DATASET_PATTERN,
      patternHint: 'a dataset code such as CIV or FAM_CASES',
    })
    if (!datasetResult.ok) return NextResponse.json({ error: datasetResult.error }, { status: 400 })
    const scopeDataset = datasetResult.value

    const credentials = requestCredentials(req.headers)
    if (!credentials.ok) return NextResponse.json({ error: credentials.error }, { status: 400 })
    const chatOptions = credentials.value
    const provider = chatOptions.provider
    const browserKey = chatOptions.apiKey

    // No usable model: answer from the corpus rather than dead-ending the chat.
    if ((!browserKey && provider !== 'pollinations' && !serverKeysAllowed()) || !isProviderConfigured(provider, browserKey)) {
      const { apiKeyEnv } = providerDefaults(provider)
      return corpusOnlyResponse(
        query,
        scopeDataset,
        `No language model is configured on this deployment (\`${apiKeyEnv}\` is unset). Add your key in the app, or set ${apiKeyEnv}.`
      )
    }

    // Firecrawl is optional. A key supplied through the UI takes precedence;
    // without one, the California law corpus and the language model still run,
    // and only the web search/scrape tools return a tool-level error if used.
    // Passed down per request rather than written into process.env, so a key
    // supplied by one visitor is never reused by the next request.
    const firecrawl = optionalString(req.headers.get('X-Firecrawl-API-Key'), 'Firecrawl API key', { max: LIMITS.apiKey })
    if (!firecrawl.ok) return NextResponse.json({ error: firecrawl.error }, { status: 400 })
    const firecrawlApiKey = firecrawl.value

    // Create a streaming response
    const encoder = new TextEncoder()
    // A disconnected browser cancels the stream; that has to stop the research
    // loop and any in-flight model call, or the run keeps spending tokens for a
    // client that has gone and only stops when enqueue throws mid-agent.
    const abort = new AbortController()
    let closed = false
    const stream = new ReadableStream({
      cancel() {
        closed = true
        abort.abort()
      },
      async start(controller) {
        const send = (payload: unknown) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
          } catch {
            closed = true
            abort.abort()
          }
        }
        try {
          // Perform research with streaming events
          const finalResponse = await performResearchWithStreaming(query, (event) => {
            // Add timestamp to events
            const eventWithTimestamp = { ...event, timestamp: Date.now() }
            send({ type: 'event', event: eventWithTimestamp })
          }, scopeDataset, firecrawlApiKey, chatOptions, AbortSignal.any([abort.signal, AbortSignal.timeout(180_000)]), history)

          // Send only the checked final response
          if (finalResponse) {
            send({ type: 'response', content: finalResponse })
          }

          // Send done event
          send({ type: 'done' })
          closed = true
          try {
            controller.close()
          } catch {
            /* the cancel handler already closed it */
          }
        } catch (error) {
          if (abort.signal.aborted || closed) return
          // Research error occurred
          const errorMessage = error instanceof Error ? error.message : 'Unknown error'

          // A configured-but-unusable key must not take the chat down either:
          // fall back to the corpus, labelled, before surfacing an error.
          try {
            const hits = await searchCorpus(query, scopeDataset, 6)
            if (hits.length > 0) {
              const notice =
                `> **Corpus-only result.** The language model is unavailable on this ` +
                `deployment, so this is a direct search of the California ` +
                `corpus rather than a reasoned answer.\n\n`
              const intro = `**${hits.length} ${hits.length === 1 ? 'record' : 'records'}** in the California corpus for “${query}”.\n\n`
              send({ type: 'event', event: { type: 'tool_call', tool: 'search_california_law', parameters: { query, dataset: scopeDataset }, timestamp: Date.now() } })
              send({ type: 'event', event: { type: 'tool_result', tool: 'search_california_law', result: hits.map((h) => `[${h.citation}] ${h.snippet}`).join('\n\n'), timestamp: Date.now() } })
              send({ type: 'response', content: notice + intro + hits.map(renderHit).join('\n\n') })
              send({ type: 'done' })
              closed = true
              try {
                controller.close()
              } catch {
                /* already closed */
              }
              return
            }
          } catch {
            // Corpus unavailable too - fall through and report the model error.
          }

          // More user-friendly error messages
          let userFriendlyError = 'Research is temporarily unavailable. Please retry or search the corpus directly.'
          if (errorMessage.includes('Authentication error')) {
            userFriendlyError = `The language model API key was rejected. Check ${providerDefaults(provider).apiKeyEnv}.`
          } else if (errorMessage.includes('Model error')) {
            userFriendlyError = `The configured model is not available for this API key (${providerDefaults(provider).model}). Set SARVAM_MODEL (or VENICE_MODEL / ANTHROPIC_MODEL / OPENROUTER_MODEL / MISTRAL_MODEL).`
          } else if (errorMessage.includes('FIRECRAWL_API_KEY')) {
            userFriendlyError = 'The Firecrawl API key is not configured. Add it in the app or as FIRECRAWL_API_KEY.'
          }

          if (!abort.signal.aborted) {
            send({
              type: 'error',
              error: userFriendlyError,
            })
          }
          closed = true
          try {
            controller.close()
          } catch {
            /* already closed */
          }
        }
      }
    })

    return new NextResponse(stream, { headers: SSE_HEADERS })
  } catch {
    // Keep internal diagnostic details off the public wire.
    return NextResponse.json(
      {
        error: 'Internal server error',
      },
      { status: 500 }
    )
  }
}
