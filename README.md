<h1 align="center">California Law</h1>

<p align="center">
  <img src="https://media1.giphy.com/media/v1.Y2lkPTc5MGI3NjExaGJncnpmamlzc3RnMzNpeXNwcGk1Z3kwemd6c2w1ZDdxcGZwdWJwdiZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/hhNLykzY76wu7oGFU0/giphy.gif" alt="California Law Demo" width="100%">
</p>

A powerful AI-powered research tool for California law. It combines local corpus search over the California codes, Rules of Court, Judicial Council forms, and the LegiInfo bill catalog with Firecrawl web scraping and advanced AI reasoning.

This build merges the `ca` research assistant with the search and legislative-data tooling of its predecessor `CALEGINFO`: a six-stage retrieval pipeline (question parsing, code-hint targeting, phrase-aware inverted index, BM25, intent boosts, optional embedding fusion), seven dataset-specific tools (bills, forms, rules, case annotations, live bill text), three new provider tiers (OpenRouter, Mistral, and a keyless last resort), and a public `/method` page.

## Features

- **AI-Powered Legal Research**: Answers grounded in the California codes, Rules of Court, forms, and bill catalog
- **Local Corpus Search**: 203,900+ records across 40 datasets of California law data shipped with the repo; searches without any API key
- **Dataset Tools**: Bills, forms, rules, case annotations, and full-text section lookup the model calls on its own
- **Real-time Web Scraping**: Powered by Firecrawl for accurate, up-to-date information
- **Research trace**: Inspect retrieved sources and research steps
- **Smart Citations**: Automatic source tracking and citation generation
- **Split View Interface**: Side-by-side view of chat and search results
- **Voice Playback**: Listen to completed answers with Cartesia Sonic text-to-speech

## Prerequisites

- Node.js 22+ and npm (the test scripts use `--experimental-strip-types`, and `@mendable/firecrawl-js` requires Node 22)
- A model-provider API key is optional. Without one, the app returns labeled local corpus records and attempts live official lookups for named statutes.
  - `SARVAM_API_KEY` - For AI functionality (default model: `sarvam-105b`)
  - `VENICE_API_KEY` - Optional uncensored alternative provider
  - `ANTHROPIC_API_KEY` - Optional fallback provider (Claude)
  - `FIRECRAWL_API_KEY` - Optional for web search/scraping (can be added via UI); California corpus research works without it
  - `CARTESIA_API_KEY` - Optional for voice playback of completed answers

## Quick Start

1. **Clone the repository**
   ```bash
   git clone https://github.com/saintus-create/ca.git
   cd ca
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

   You can also skip the environment entirely: open the app, choose **API keys** in the
   menu (or the **Add key** banner), and paste your key. It is kept in your browser and
   sent with each request, so a deployment with no keys configured still works. On production, server-owned keys are disabled by default. Enable shared keys explicitly only behind access controls or provider budget/rate limits; browser keys are readable by scripts in that browser profile.

3. **Set up environment variables**
   ```bash
   cp .env.local.example .env.local
   ```
   
   Edit `.env.local` and add your API keys:
   ```
   ANTHROPIC_API_KEY=your_anthropic_api_key
   FIRECRAWL_API_KEY=your_firecrawl_api_key  # Optional, can be added via UI
   ```

4. **Run the development server**
   ```bash
   npm run dev
   ```

5. **Open your browser**
   Navigate to [http://localhost:3000](http://localhost:3000)

## Production deployment

- Use Node 22+, `npm ci`, `npm run build`, and `npm start`.
- Public production uses visitor-supplied credentials by default; set
  `CA_ENABLE_SHARED_KEYS=true` only with access controls or enforced provider
  budgets/rate limits. Do not enter confidential case details into public systems.
- `CA_LIVE_STATUTES=false` disables public LegInfo section retrieval; the app
  falls back to labeled bundled records. Neither source is a guarantee of case applicability.
- Validate all 40 corpus collections, legal regressions, smoke tests, and retrieval
  evaluation using the release gate documented in ENGINEERING.md.

## Answer verification

Research first retrieves source records and resolves explicitly named sections. The answer pass uses server-assigned source references. A separate model review checks the draft against the cited excerpts before it is displayed. Invalid references, unsupported quotations, and failed reviews trigger one revision, followed by a clear inability message if support remains unconfirmed.

The review is fallible. The bundled corpus may lag changes in law, and a model can miss an error or an omitted authority. Check the linked official sources and effective dates before relying on an answer. Follow-up questions include recent conversation context, which is not treated as evidence.

Without a configured provider, the app shows labeled corpus search results. Pollinations is available only when explicitly selected with `LLM_PROVIDER=pollinations`.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `SARVAM_API_KEY` | No | Optional Sarvam AI key; when configured, the agent runs on `sarvam-105b` |
| `FIRECRAWL_API_KEY` | No* | Firecrawl API key for web search and scraping |
| `FIRECRAWL_BASE_URL` | No | Point the Firecrawl SDK at a proxy or self-hosted deployment (default `https://api.firecrawl.dev`) |
| `SARVAM_MODEL` | No | Sarvam model id (default `sarvam-105b`) |
| `SARVAM_BASE_URL` | No | Default `https://api.sarvam.ai/v1` |
| `SARVAM_REASONING_EFFORT` | No | `low` \| `medium` \| `high` \| `none` |
| `LLM_PROVIDER` | No | `sarvam` (default), `cloudflare`, `venice`, or `anthropic` |
| `CLOUDFLARE_API_TOKEN` | No | Cloudflare Workers AI token; provider `cloudflare` |
| `CLOUDFLARE_ACCOUNT_ID` | No | Cloudflare account id, required with the token above |
| `CLOUDFLARE_MODEL` | No | Workers AI model (default `@cf/meta/llama-3.3-70b-instruct-fp8-fast`); must support tool calling |
| `VENICE_API_KEY` | No | Venice key; uncensored alternative provider (`venice-uncensored-1-2`) |
| `VENICE_MODEL` | No | Venice model id (default `venice-uncensored-1-2`) |
| `ANTHROPIC_API_KEY` | No | Fallback provider, used when no Sarvam key is set |
| `ANTHROPIC_MODEL` | No | Default `claude-opus-4-8` |
| `CARTESIA_API_KEY` | No | Cartesia key; enables the Listen button (Sonic TTS) |
| `CARTESIA_MODEL` | No | Cartesia model id (default `sonic-3.6`) |
| `CARTESIA_VOICE_ID` | No | Cartesia voice id (defaults to Skylar — Friendly Guide) |
| `CARTESIA_VERSION` | No | Cartesia API version header (default `2026-08-14`) |
| `OPENROUTER_API_KEY` | No | OpenRouter key; routes to `openrouter/auto` by default |
| `OPENROUTER_MODEL` | No | OpenRouter model id (default `openrouter/auto`) |
| `MISTRAL_API_KEY` | No | Mistral key; routed to `mistral-small-latest` |
| `MISTRAL_MODEL` | No | Mistral model id (default `mistral-small-latest`) |
| `POLLINATIONS_MODEL` | No | Optional Pollinations model, used only when explicitly selected (default `openai`) |
| `COURTLISTENER_API_KEY` | No | CourtListener key for full-text bill search; bill text still works keyless via LegInfo |
| `CORPUS_EMBEDDINGS_URL` | No | Optional OpenAI-compatible embeddings endpoint for dense fusion |
| `CORPUS_RERANK_URL` | No | Optional reranker endpoint; without it rerank is lexical |
| `CORPUS_EMBED_MODEL` | No | Embedding model id when the endpoint is set (default `text-embedding-3-small`) |
| `CORPUS_RERANK_MODEL` | No | Reranker model id when the endpoint is set |

*Can be provided through the UI if not set in environment variables

## Getting API Keys

- **Sarvam API Key**: Visit [Sarvam AI dashboard](https://dashboard.sarvam.ai)
- **Firecrawl API Key**: Visit [Firecrawl](https://www.firecrawl.dev/)
- **Venice API Key** (optional uncensored provider): Visit [Venice API settings](https://venice.ai/settings/api)
- **Cartesia API Key** (optional voice playback): Visit [Cartesia Playground](https://play.cartesia.ai/)
- **Anthropic API Key** (optional fallback): Visit [Anthropic Console](https://console.anthropic.com/)
- **OpenRouter API Key** (optional): Visit [OpenRouter](https://openrouter.ai/keys)
- **Mistral API Key** (optional): Visit [Mistral La Plateforme](https://console.mistral.ai/)
- **CourtListener API Key** (optional, free): Visit [CourtListener](https://www.courtlistener.com/) for full-text bill search

With no keys, the app returns labeled corpus search results, not generated legal conclusions. Named statutes may also be retrieved directly from the official LegInfo site.

## Usage

1. **Basic Search**: Enter your query in the chat interface
2. **Web Analysis**: The AI will automatically search and analyze relevant web content
3. **Follow-up Questions**: Ask follow-up questions to dive deeper
4. **View Sources**: Click on citations to see source information

## Project Structure

```
ca/
├── app/
│   ├── api/              # Routes: open-researcher (SSE), corpus-search, scrape, check-key, voice, tts
│   ├── open-researcher/  # Main application page
│   ├── method/           # Static page describing the research method
│   ├── corpus/ search/ status/ compliance/ faq/
│   └── layout.tsx        # Root layout
├── components/           # React components (thinking-chat, api-key-dialog, corpus, ui)
├── lib/
│   ├── llm.ts            # Provider routing (Sarvam/Cloudflare/watsonx/Anthropic/Venice/OpenRouter/Mistral/keyless)
│   ├── open-researcher-agent.ts  # 15 tool definitions, SSE stream, system prompt
│   ├── retrieval.ts      # Six-stage retrieval pipeline (parse, target, BM25, rerank)
│   ├── query-language.ts # Question-intent parsing and California citation grammar
│   ├── dataset-search.ts # Bills, forms, rules, case annotations, section lookup
│   ├── corpus-search.ts  # Corpus access layer on the pipeline
│   ├── related.ts        # Authority graph: cross-references, statutes citing a section, related cases
│   ├── deadlines.ts      # Court-deadline calculator (12a rollover, judicial holidays, service by mail)
│   └── live-search.ts    # Keyless live search (CA Open Data + head-term fallback)
├── scripts/              # Unit tests, e2e smoke test, eval harness, corpus packers, fetchers
├── reports/              # Eval run reports (JSON + Markdown), written by `npm run eval`
└── public/corpus/        # Base64-gzipped JSONL corpora + manifest
```

## Development

```bash
# Run development server
npm run dev

# Build for production
npm run build

# Start production server
npm start

# Run linting
npm run lint

# End-to-end tests (needs Node 22; every upstream API is a local stand-in,
# so no keys or network access are required)
npm run test

# Retrieval quality gate: golden questions over the shipped corpus.
# Writes reports/eval-<date>.{json,md} and fails below the recall@5
# threshold (0.8) when --min-recall5 is passed.
npm run eval

# Refresh the Judicial Council forms dataset from selfhelp.courts.ca.gov
npm run update-forms
```

A weekly GitHub Actions workflow runs the forms refresh and the eval harness
against the committed reports, so retrieval regressions surface without
anyone watching.

## Tech Stack

- **Next.js 15** - React framework
- **TypeScript** - Type safety
- **Tailwind CSS** - Styling
- **LLM providers** - Sarvam, Cloudflare Workers AI, watsonx Orchestrate, Anthropic, Venice, OpenRouter, Mistral, and explicitly selected Pollinations
- **Firecrawl** - Web scraping (optional; corpus tools work without it)
- **LegiInfo API** - Live bill text and status (optional; catalog ships in the repo)
- **Radix UI** - UI components

## Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- Built with [Firecrawl](https://www.firecrawl.dev/) for powerful web scraping
- Powered by [Anthropic's Claude](https://www.anthropic.com/) for AI capabilities
- UI components from [Radix UI](https://www.radix-ui.com/) and [shadcn/ui](https://ui.shadcn.com/)