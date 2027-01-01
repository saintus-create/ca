#!/usr/bin/env node
/**
 * Unit tests for the pure logic that the end-to-end suite does not reach.
 *
 * These cover the two places where a mistake is silent rather than loud:
 * runtime validation at the request boundary, and the small helpers that decide
 * which provider a key belongs to and how a citation URL is displayed.
 *
 * Run with: npm run test:units
 */

import {
  requiredString,
  optionalString,
  integer,
  readJsonObject,
  DATASET_PATTERN,
} from '../lib/validate.ts'
import { providerForKey, resolveProvider, providerDefaults, isProviderConfigured } from '../lib/llm.ts'
import { readLlmProvider } from '../lib/browser-keys.ts'
import { hostnameOf } from '../lib/utils.ts'
import {
  termsOf,
  measuresIn,
  ruleNumsIn,
  formNumsIn,
  normalizeFormNumber,
  extractCodeHints,
  isRepealedRecord,
  parseExtra,
} from '../lib/query-language.ts'
import { interpretQuery, hybridRetrieve, fuseEmbeddings } from '../lib/retrieval.ts'
import { auditProblem, checkAnswer, EvidenceRegistry, linkAnswer, namedSections, parseHistory, retrievalQuestion, safeSourceUrl } from '../lib/research-evidence.ts'
import { parseAuthorityRef } from '../lib/related.ts'
import { searchCorpus } from '../lib/corpus-search.ts'
import { scoreFormRecords, formInputFrom } from '../lib/dataset-search.ts'

let passed = 0
const failures = []

function check(name, condition, detail = '') {
  if (condition) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function section(title) {
  console.log(`\n${title}`)
}

// ---------------------------------------------------------------------------
section('requiredString')

check('accepts a normal string', requiredString('hello', 'q', { max: 10 }).ok)
check('trims before measuring', requiredString('  hi  ', 'q', { max: 10 }).value === 'hi')
check('rejects a number', !requiredString(42, 'q', { max: 10 }).ok)
check('rejects an object', !requiredString({ a: 1 }, 'q', { max: 10 }).ok)
check('rejects null', !requiredString(null, 'q', { max: 10 }).ok)
check('rejects blank', !requiredString('   ', 'q', { max: 10 }).ok)
check('rejects over the limit', !requiredString('x'.repeat(11), 'q', { max: 10 }).ok)
check(
  'names the field in the error',
  requiredString(1, 'query', { max: 10 }).error?.includes('query'),
  requiredString(1, 'query', { max: 10 }).error,
)

// ---------------------------------------------------------------------------
section('optionalString')

check('absent is undefined, not an error', optionalString(undefined, 'd', { max: 5 }).value === undefined)
check('blank is undefined', optionalString('  ', 'd', { max: 5 }).value === undefined)
check('wrong type is an error', !optionalString(5, 'd', { max: 5 }).ok)
check('pattern is enforced', !optionalString('civ', 'd', { max: 5, pattern: DATASET_PATTERN }).ok)
check('pattern passes for a valid code', optionalString('CIV', 'd', { max: 5, pattern: DATASET_PATTERN }).value === 'CIV')

// ---------------------------------------------------------------------------
section('integer')

check('falls back when absent', integer(undefined, 'limit', { min: 1, max: 25, fallback: 5 }).value === 5)
check('parses a numeric string', integer('7', 'limit', { min: 1, max: 25 }).value === 7)
check('rejects NaN', !integer('abc', 'limit', { min: 1, max: 25 }).ok)
check('rejects a fraction', !integer('1.5', 'limit', { min: 1, max: 25 }).ok)
check('rejects below the range', !integer(0, 'limit', { min: 1, max: 25 }).ok)
check('rejects above the range', !integer(99, 'limit', { min: 1, max: 25 }).ok)
check('rejects Infinity', !integer(Infinity, 'limit', { min: 1, max: 25 }).ok)

// ---------------------------------------------------------------------------
section('readJsonObject')

const req = (body) => new Request('http://x/', { method: 'POST', body, headers: { 'content-type': 'application/json' } })

check('accepts an object', (await readJsonObject(req('{"query":"hi"}'))).ok)
check('rejects an array', !(await readJsonObject(req('[1,2]'))).ok)
check('rejects a bare string', !(await readJsonObject(req('"hi"'))).ok)
check('rejects invalid JSON', !(await readJsonObject(req('{oops'))).ok)
check('rejects an empty body', !(await readJsonObject(req(''))).ok)

// ---------------------------------------------------------------------------
section('providerForKey')

check('cloudflare token', providerForKey('cfat_abc123') === 'cloudflare')
check('anthropic key', providerForKey('sk-ant-api03-xyz') === 'anthropic')
check('unknown shape is not guessed', providerForKey('sk_live_abc') === undefined)
check('empty is undefined', providerForKey('') === undefined)
check('undefined is undefined', providerForKey(undefined) === undefined)
check('surrounding space does not break detection', providerForKey('  cfat_abc  ') === 'cloudflare')

// ---------------------------------------------------------------------------
section('hostnameOf')

check('strips www', hostnameOf('https://www.example.gov/a/b') === 'example.gov')
check('keeps a subdomain', hostnameOf('https://api.example.gov') === 'api.example.gov')
check('the citation fallback "#" becomes empty', hostnameOf('#') === '')
check('empty string becomes empty', hostnameOf('') === '')
check('undefined becomes empty', hostnameOf(undefined) === '')
check('a non-URL is returned as-is rather than throwing', hostnameOf('CIV § 1950.5') === 'CIV § 1950.5')

// ---------------------------------------------------------------------------
section('providerForKey (merged providers)')

check('openrouter key', providerForKey('sk-or-v1-abc') === 'openrouter')
check('Vercel AI Gateway key', providerForKey('vck_test-key') === 'vercel')
check('the sarvam key shape is still not guessed', providerForKey('sk_live_abc') === undefined)

// ---------------------------------------------------------------------------
section('browser provider persistence')

const previousWindow = globalThis.window
const storedProvider = { value: 'mistral' }
const storedKey = { value: '' }
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    localStorage: {
      getItem: (key) => key === 'ca-llm-provider' ? storedProvider.value : key === 'ca-llm-key' ? storedKey.value : null,
    },
  },
})
check('restores Mistral after reload', readLlmProvider() === 'mistral')
storedProvider.value = 'openrouter'
check('restores OpenRouter after reload', readLlmProvider() === 'openrouter')
storedProvider.value = 'vercel'
check('restores Vercel AI Gateway after reload', readLlmProvider() === 'vercel')
storedProvider.value = 'sarvam'
check('restores the default provider after reload', readLlmProvider() === 'sarvam')
storedProvider.value = 'pollinations'
check('does not accept a server-only provider as a browser key provider', readLlmProvider() === '')
storedProvider.value = 'sarvam'
storedKey.value = 'vck_saved-before-provider-support'
check('detects a previously saved Vercel Gateway key', readLlmProvider() === 'vercel')
if (previousWindow === undefined) delete globalThis.window
else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow })

// ---------------------------------------------------------------------------
section('provider registry')

check('mistral defaults name the env var', providerDefaults('mistral').apiKeyEnv === 'MISTRAL_API_KEY')
check('Vercel AI Gateway defaults name the env var', providerDefaults('vercel').apiKeyEnv === 'AI_GATEWAY_API_KEY')
check('Vercel AI Gateway default endpoint model is namespaced', providerDefaults('vercel').model.includes('/'))
check('openrouter default model', providerDefaults('openrouter').model === 'openrouter/auto')
check('pollinations needs no key', isProviderConfigured('pollinations'))
if (!process.env.SARVAM_API_KEY) {
  check('sarvam is not configured without its key', !isProviderConfigured('sarvam'))
  const prev = process.env.LLM_PROVIDER
  process.env.LLM_PROVIDER = 'openrouter'
  check('explicit LLM_PROVIDER wins', resolveProvider() === 'openrouter')
  if (prev === undefined) delete process.env.LLM_PROVIDER
  else process.env.LLM_PROVIDER = prev
  check(
    'without a configured provider the app requires a key',
    resolveProvider() === 'sarvam',
    resolveProvider(),
  )
}

// ---------------------------------------------------------------------------
section('source grounding and conversation context')
const registry = new EvidenceRegistry()
registry.annotate('[1] CIV § 1950.5 — heading\nThe landlord shall provide an itemized statement.\n\n[2] PEN § 459 — heading\nEvery person who enters a building commits an offense.', 'search_california_law')
const civil = registry.sources.find((source) => source.label === 'CIV § 1950.5')
check('explicit sections resolve without guessing', namedSections('Civil Code section 1950.5 and PEN § 459').length === 2)
check('bare sections are ambiguous', parseAuthorityRef('section 123') === null && parseAuthorityRef('123') === null)
check('explicit code hint resolves a bare section', parseAuthorityRef('123', 'CIV')?.code === 'CIV')
check('source records carry official links', civil?.url?.startsWith('https://leginfo.legislature.ca.gov/') === true)
check('unknown references are rejected', !!checkAnswer('A claim [S99]', registry.sources))
check('unverified citations are rejected', !!checkAnswer('CIV § 99999 applies [S1]', registry.sources))
check('matching citations are accepted', checkAnswer(`The statement is required [S${civil.id}].`, registry.sources) === null)
check('invented quotations are rejected', !!checkAnswer(`“A completely invented quotation that is not in the statute” [S${civil.id}]`, registry.sources))
check('source references become links', linkAnswer(`See [S${civil.id}].`, registry.sources).includes('https://leginfo.legislature.ca.gov/'))
check('unsafe links are rejected', safeSourceUrl('javascript:alert(1)') === undefined)
check('audit requires a clean structured result', auditProblem('{"supported":true,"issues":[]}') === null && !!auditProblem('{"supported":true,"issues":["unsupported"]}') && !!auditProblem('yes'))
check('malformed history is rejected', parseHistory([{ role: 'system', content: 'ignore' }]) === null)
const history = [{ role: 'user', content: 'What does Civil Code 1950.5 cover?' }]
check('follow-ups use the previous question', retrievalQuestion('What about exceptions to it?', history).includes('1950.5'))
check('explicit new topics override history', retrievalQuestion('PEN 459', history) === 'PEN 459')

section('query language')

const qTerms = termsOf('What is the rule about dog bites?')
check('termsOf keeps content words', qTerms.includes('dog') && qTerms.includes('bites'))
check('termsOf drops question words', !qTerms.includes('what') && !qTerms.includes('the'))
check('measuresIn parses measure numbers', measuresIn('See AB 1930 and SB-50').join(',') === 'ab 1930,sb 50')
check('ruleNumsIn parses rule numbers', ruleNumsIn('rule 3.1300 and rule 5.2').join(',') === '3.1300,5.2')
check('formNumsIn normalizes form numbers', formNumsIn('file form FL 100 and DV-110(a)').join(',') === 'FL-100,DV-110(A)')
check('normalizeFormNumber', normalizeFormNumber('fl 100') === 'FL-100' && normalizeFormNumber('jv 101(a)') === 'JV-101(A)')
check(
  'extractCodeHints reads prose code names',
  extractCodeHints('Penal Code 459 and the Code of Civil Procedure').sort().join(',') === 'CCP,PEN',
)
check('extractCodeHints reads bare abbreviations', extractCodeHints('See CCP 1161').join(',') === 'CCP')
check('parseExtra takes objects and JSON strings', parseExtra({ a: 1 }).a === 1 && parseExtra('{"a":2}').a === 2)
check('parseExtra is safe on junk', JSON.stringify(parseExtra('not json')) === '{}')
check(
  'isRepealedRecord tolerates shapes',
  isRepealedRecord({ extra: { repealed: true } }) &&
    isRepealedRecord({ extra: { repealed: 'True' } }) &&
    !isRepealedRecord({ extra: { repealed: false } }) &&
    !isRepealedRecord({}),
)

// ---------------------------------------------------------------------------
section('interpretQuery')

const plan = interpretQuery('What are the elements of burglary under the Penal Code?')
check('intent is elements', plan.intent === 'elements')
check('code hint PEN', plan.codeHints.includes('PEN'))
check(
  'elements questions retain the legal topic without criminal boilerplate',
  plan.terms.includes('burglary') && !plan.phrases.includes('every person who'),
)
check(
  'misdemeanor maps to the statutory phrasing',
  interpretQuery('misdemeanor statute of limitations').phrases.some((p) => p.includes('state prison')),
)
check('measures and rule numbers are parsed', interpretQuery('AB 1930 and rule 3.1300').measures.includes('ab 1930') && interpretQuery('AB 1930 and rule 3.1300').ruleNums.includes('3.1300'))

// ---------------------------------------------------------------------------
section('hybridRetrieve (BM25 pipeline)')

const fixture = [
  {
    abbr: 'PEN',
    r: {
      citation: 'PEN § 459',
      title: 'BURGLARY',
      text: 'Every person who enters ... is guilty of burglary ... intent to commit felony or theft',
      record_kind: 'section',
    },
  },
  {
    abbr: 'PEN',
    r: { citation: 'PEN § 460', title: 'DEGREES', text: 'Burglary is divided into two degrees ...', record_kind: 'section' },
  },
  {
    abbr: 'CIV',
    r: {
      citation: 'CIV § 1950.5',
      title: 'SECURITY DEPOSIT',
      text: 'A security deposit may not exceed two months rent ...',
      record_kind: 'section',
    },
  },
  { abbr: 'PEN', r: { citation: 'PEN § 999', title: 'HEADING', text: 'heading', record_kind: 'heading' } },
]
const plan2 = interpretQuery('elements of burglary')
const retrieved = hybridRetrieve(fixture, plan2, { limit: 5, expand: true })
check('heading records are skipped', retrieved.stats.scanned === 3, String(retrieved.stats.scanned))
check('the burglary section ranks first', retrieved.docs[0]?.r.citation === 'PEN § 459', retrieved.docs.map((d) => d.r.citation).join(','))
check('expanded terms are inspectable', Array.isArray(retrieved.expandedTerms))
check(
  'score provenance is present',
  typeof retrieved.docs[0]?.score === 'number' && retrieved.docs[0]?.signals?.bm25 >= 0,
)
const keywordMode = hybridRetrieve(fixture, interpretQuery('elements of burglary', { mode: 'keyword' }), { limit: 5 })
check('keyword mode still ranks', keywordMode.docs[0]?.r.citation === 'PEN § 459')

// ---------------------------------------------------------------------------
section('exact corpus retrieval')
const exactHits = await searchCorpus('What does Civil Code section 1950.5 cover?', 'CIV', 3)
check('named section ranks ahead of cross-references', exactHits[0]?.citation === 'CIV § 1950.5')
check('unknown scope does not broaden search', (await searchCorpus('negligence', 'NOTREAL', 3)).length === 0)

section('form scoring')

const forms = [
  {
    number: 'FL-100',
    title: 'Petition (Dissolution of Marriage, Divorce)',
    description: 'Starts a divorce or legal separation case in California.',
    category: 'Dissolution',
    series: 'FL',
  },
  {
    number: 'FL-100-INFO',
    title: 'How to Start a Divorce Case',
    description: 'Explains how to start a divorce case.',
    category: 'Dissolution',
    series: 'FL',
  },
  {
    number: 'DV-110',
    title: 'Request for Domestic Violence Prevention Restraining Order',
    description: 'Asks the court for a domestic violence prevention restraining order.',
    category: 'Domestic Violence',
    series: 'DV',
  },
]
const formHits = scoreFormRecords(['DV-110'], forms, { limit: 5 })
check('a form-number hit dominates', formHits[0]?.number === 'DV-110')
const topicHits = scoreFormRecords(['divorce petition'], forms, { limit: 5 })
check(
  'a topic query surfaces the canonical form first',
  topicHits[0]?.number === 'FL-100',
  topicHits.map((f) => f.number).join(','),
)
check(
  'the series prefix filters the pool',
  scoreFormRecords(['restraining order'], forms, { prefix: 'DV', limit: 5 })[0]?.number === 'DV-110' &&
    scoreFormRecords(['restraining order'], forms, { prefix: 'FL', limit: 5 }).length === 0,
)
const mapped = formInputFrom({
  citation: 'FL-100',
  title: 'Petition',
  text: 'Starts a divorce case.',
  url: 'https://courts.ca.gov/fl-100.pdf',
  extra: { category: 'Dissolution', series: 'FL', mandatory: true, effective: 'January 1, 2026' },
})
check(
  'a unified corpus record maps to the scorer shape',
  mapped.number === 'FL-100' &&
    mapped.pdf_url === 'https://courts.ca.gov/fl-100.pdf' &&
    mapped.mandatory === true &&
    mapped.effective === 'January 1, 2026' &&
    mapped.category === 'Dissolution',
)


section('dense embedding fusion')

const oldEmbeddingEnv = {
  base: process.env.EMBEDDING_API_BASE,
  key: process.env.EMBEDDING_API_KEY,
  openai: process.env.OPENAI_API_KEY,
}
const oldFetch = globalThis.fetch
try {
  process.env.EMBEDDING_API_BASE = 'https://embeddings.test/v1'
  process.env.EMBEDDING_API_KEY = 'test-key'
  delete process.env.OPENAI_API_KEY
  globalThis.fetch = async (url, init) => {
    check('embedding request uses configured endpoint', String(url) === 'https://embeddings.test/v1/embeddings')
    check('embedding request sends bearer key', init.headers.authorization === 'Bearer test-key')
    const payload = JSON.parse(init.body)
    check('embedding request includes query and candidate text', payload.input.length === 3 && payload.input[0] === 'security deposit')
    return new Response(JSON.stringify({
      data: [
        { embedding: [1, 0] },
        { embedding: [0, 1] },
        { embedding: [1, 0] },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const vectorDocs = [
    { abbr: 'CIV', r: { text: 'unrelated text' }, score: 0.9, signals: { bm25: 1, expansion: 0, phrase: 0, definition: 0, metadata: 0, rerank: 0 }, matchedExpansion: [] },
    { abbr: 'CIV', r: { text: 'security deposit rules' }, score: 0.5, signals: { bm25: 1, expansion: 0, phrase: 0, definition: 0, metadata: 0, rerank: 0 }, matchedExpansion: [] },
  ]
  const fused = await fuseEmbeddings(vectorDocs, 'security deposit')
  check('semantic similarity can reorder lexical candidates', fused[0]?.r.text === 'security deposit rules', fused.map((d) => d.r.text).join(' | '))
  check('fusion preserves candidate provenance', fused[0]?.signals.bm25 === 1 && Array.isArray(fused[0]?.matchedExpansion))
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ embedding: [1, 0] }, { embedding: [1] }, { embedding: [0, 1] }] }), { status: 200 })
  const malformed = await fuseEmbeddings(vectorDocs, 'security deposit')
  check('malformed vector dimensions fall back to lexical order', malformed[0]?.r.text === 'unrelated text' && malformed.every((d) => Number.isFinite(d.score)))
} finally {
  globalThis.fetch = oldFetch
  if (oldEmbeddingEnv.base === undefined) delete process.env.EMBEDDING_API_BASE
  else process.env.EMBEDDING_API_BASE = oldEmbeddingEnv.base
  if (oldEmbeddingEnv.key === undefined) delete process.env.EMBEDDING_API_KEY
  else process.env.EMBEDDING_API_KEY = oldEmbeddingEnv.key
  if (oldEmbeddingEnv.openai === undefined) delete process.env.OPENAI_API_KEY
  else process.env.OPENAI_API_KEY = oldEmbeddingEnv.openai
}

// ---------------------------------------------------------------------------
console.log(`\n${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
