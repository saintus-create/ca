#!/usr/bin/env node
/**
 * Live answer-quality evaluation.
 *
 * Unlike the retrieval harness, this sends real prompts to the configured LLM,
 * supplies actual California corpus passages, and independently grades the
 * resulting legal analysis against those passages. It is intentionally kept
 * separate from offline CI because it uses a live model provider.
 *
 * Run: node --experimental-strip-types scripts/answer-quality-eval.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { searchCorpus } from '../lib/corpus-search.ts'
import { createChat, resolveProvider } from '../lib/llm.ts'

const cases = [
  {
    id: 'ordinary-negligence-duty',
    question: 'Under California law, what is the general statutory standard of care for injury caused by another person, and what does the statute say about the injured person’s own lack of ordinary care?',
    query: 'Civil Code section 1714 ordinary care negligence',
    dataset: 'CIV',
    expected: ['1714'],
  },
  {
    id: 'dvpa-abuse-and-relationship',
    question: 'Explain the distinction between “abuse” under California Family Code section 6203 and the relationship-based scope of “domestic violence” under section 6211. Identify the statutory categories and explain why the two provisions perform different functions.',
    query: 'Family Code 6203 definition abuse and 6211 domestic violence relationship',
    dataset: 'FAM',
    expected: ['6203', '6211'],
  },
  {
    id: 'misdemeanor-limitations',
    question: 'What is the default California statute of limitations for a misdemeanor under Penal Code section 802(a), and how should a researcher describe the effect of statutory exceptions?',
    query: 'Penal Code section 802(a) misdemeanor prosecution one year limitations',
    dataset: 'PEN',
    expected: ['802'],
  },
  {
    id: 'dvpa-duration-renewal',
    question: 'Under California Family Code section 6345, what duration may a domestic violence restraining order have, and what does the statute provide about renewal?',
    query: 'Family Code section 6345 duration renewal domestic violence restraining order',
    dataset: 'FAM',
    expected: ['6345'],
  },
]

const report = {
  date: new Date().toISOString(),
  provider: resolveProvider(),
  cases: [],
}
const failures = []

function extractJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('grader did not return JSON')
  return JSON.parse(text.slice(start, end + 1))
}

for (const test of cases) {
  const started = Date.now()
  const hits = await searchCorpus(test.query, test.dataset, 8)
  const selected = hits.filter((hit) => test.expected.some((section) => {
    const normalized = String(hit.citation || '').replace(/\s/g, '')
    return new RegExp(`${section}(?:\\([a-z0-9]+\\))?#!/usr/bin/env node
/**
 * Live answer-quality evaluation.
 *
 * Unlike the retrieval harness, this sends real prompts to the configured LLM,
 * supplies actual California corpus passages, and independently grades the
 * resulting legal analysis against those passages. It is intentionally kept
 * separate from offline CI because it uses a live model provider.
 *
 * Run: node --experimental-strip-types scripts/answer-quality-eval.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { searchCorpus } from '../lib/corpus-search.ts'
import { createChat, resolveProvider } from '../lib/llm.ts'

const cases = [
  {
    id: 'ordinary-negligence-duty',
    question: 'Under California law, what is the general statutory standard of care for injury caused by another person, and what does the statute say about the injured person’s own lack of ordinary care?',
    query: 'Civil Code section 1714 ordinary care negligence',
    dataset: 'CIV',
    expected: ['1714'],
  },
  {
    id: 'dvpa-abuse-and-relationship',
    question: 'Explain the distinction between “abuse” under California Family Code section 6203 and the relationship-based scope of “domestic violence” under section 6211. Identify the statutory categories and explain why the two provisions perform different functions.',
    query: 'Family Code 6203 definition abuse and 6211 domestic violence relationship',
    dataset: 'FAM',
    expected: ['6203', '6211'],
  },
  {
    id: 'misdemeanor-limitations',
    question: 'What is the default California statute of limitations for a misdemeanor under Penal Code section 802(a), and how should a researcher describe the effect of statutory exceptions?',
    query: 'Penal Code section 802(a) misdemeanor prosecution one year limitations',
    dataset: 'PEN',
    expected: ['802'],
  },
  {
    id: 'dvpa-duration-renewal',
    question: 'Under California Family Code section 6345, what duration may a domestic violence restraining order have, and what does the statute provide about renewal?',
    query: 'Family Code section 6345 duration renewal domestic violence restraining order',
    dataset: 'FAM',
    expected: ['6345'],
  },
]

const report = {
  date: new Date().toISOString(),
  provider: resolveProvider(),
  cases: [],
}
const failures = []

function extractJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('grader did not return JSON')
  return JSON.parse(text.slice(start, end + 1))
}

for (const test of cases) {
  const started = Date.now()
  const hits = await searchCorpus(test.query, test.dataset, 8)
  const selected = hits.filter((hit) => test.expected.some((section) => {
, 'i').test(normalized)
  })).slice(0, 6)

  if (selected.length !== test.expected.length) {
    const missing = test.expected.filter((section) => !selected.some((hit) =>
      new RegExp(`${section}(?:\\([a-z0-9]+\\))?#!/usr/bin/env node
/**
 * Live answer-quality evaluation.
 *
 * Unlike the retrieval harness, this sends real prompts to the configured LLM,
 * supplies actual California corpus passages, and independently grades the
 * resulting legal analysis against those passages. It is intentionally kept
 * separate from offline CI because it uses a live model provider.
 *
 * Run: node --experimental-strip-types scripts/answer-quality-eval.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { searchCorpus } from '../lib/corpus-search.ts'
import { createChat, resolveProvider } from '../lib/llm.ts'

const cases = [
  {
    id: 'ordinary-negligence-duty',
    question: 'Under California law, what is the general statutory standard of care for injury caused by another person, and what does the statute say about the injured person’s own lack of ordinary care?',
    query: 'Civil Code section 1714 ordinary care negligence',
    dataset: 'CIV',
    expected: ['1714'],
  },
  {
    id: 'dvpa-abuse-and-relationship',
    question: 'Explain the distinction between “abuse” under California Family Code section 6203 and the relationship-based scope of “domestic violence” under section 6211. Identify the statutory categories and explain why the two provisions perform different functions.',
    query: 'Family Code 6203 definition abuse and 6211 domestic violence relationship',
    dataset: 'FAM',
    expected: ['6203', '6211'],
  },
  {
    id: 'misdemeanor-limitations',
    question: 'What is the default California statute of limitations for a misdemeanor under Penal Code section 802(a), and how should a researcher describe the effect of statutory exceptions?',
    query: 'Penal Code section 802(a) misdemeanor prosecution one year limitations',
    dataset: 'PEN',
    expected: ['802'],
  },
  {
    id: 'dvpa-duration-renewal',
    question: 'Under California Family Code section 6345, what duration may a domestic violence restraining order have, and what does the statute provide about renewal?',
    query: 'Family Code section 6345 duration renewal domestic violence restraining order',
    dataset: 'FAM',
    expected: ['6345'],
  },
]

const report = {
  date: new Date().toISOString(),
  provider: resolveProvider(),
  cases: [],
}
const failures = []

function extractJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('grader did not return JSON')
  return JSON.parse(text.slice(start, end + 1))
}

for (const test of cases) {
  const started = Date.now()
  const hits = await searchCorpus(test.query, test.dataset, 8)
  const selected = hits.filter((hit) => test.expected.some((section) => {
    const normalized = String(hit.citation || '').replace(/\s/g, '')
    return new RegExp(`${section}(?:\\([a-z0-9]+\\))?#!/usr/bin/env node
/**
 * Live answer-quality evaluation.
 *
 * Unlike the retrieval harness, this sends real prompts to the configured LLM,
 * supplies actual California corpus passages, and independently grades the
 * resulting legal analysis against those passages. It is intentionally kept
 * separate from offline CI because it uses a live model provider.
 *
 * Run: node --experimental-strip-types scripts/answer-quality-eval.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { searchCorpus } from '../lib/corpus-search.ts'
import { createChat, resolveProvider } from '../lib/llm.ts'

const cases = [
  {
    id: 'ordinary-negligence-duty',
    question: 'Under California law, what is the general statutory standard of care for injury caused by another person, and what does the statute say about the injured person’s own lack of ordinary care?',
    query: 'Civil Code section 1714 ordinary care negligence',
    dataset: 'CIV',
    expected: ['1714'],
  },
  {
    id: 'dvpa-abuse-and-relationship',
    question: 'Explain the distinction between “abuse” under California Family Code section 6203 and the relationship-based scope of “domestic violence” under section 6211. Identify the statutory categories and explain why the two provisions perform different functions.',
    query: 'Family Code 6203 definition abuse and 6211 domestic violence relationship',
    dataset: 'FAM',
    expected: ['6203', '6211'],
  },
  {
    id: 'misdemeanor-limitations',
    question: 'What is the default California statute of limitations for a misdemeanor under Penal Code section 802(a), and how should a researcher describe the effect of statutory exceptions?',
    query: 'Penal Code section 802(a) misdemeanor prosecution one year limitations',
    dataset: 'PEN',
    expected: ['802'],
  },
  {
    id: 'dvpa-duration-renewal',
    question: 'Under California Family Code section 6345, what duration may a domestic violence restraining order have, and what does the statute provide about renewal?',
    query: 'Family Code section 6345 duration renewal domestic violence restraining order',
    dataset: 'FAM',
    expected: ['6345'],
  },
]

const report = {
  date: new Date().toISOString(),
  provider: resolveProvider(),
  cases: [],
}
const failures = []

function extractJson(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('grader did not return JSON')
  return JSON.parse(text.slice(start, end + 1))
}

for (const test of cases) {
  const started = Date.now()
  const hits = await searchCorpus(test.query, test.dataset, 8)
  const selected = hits.filter((hit) => test.expected.some((section) => {
, 'i').test(normalized)
  })).slice(0, 6)

  if (selected.length !== test.expected.length) {
    const missing = test.expected.filter((section) => !selected.some((hit) =>
, 'i').test(String(hit.citation || '').replace(/\s/g, ''))))
    failures.push(`${test.id}: retrieval missing authority section(s) ${missing.join(', ')}`)
    report.cases.push({
      id: test.id, pass: false, missing, retrieved: hits.map((h) => h.citation),
      duration_ms: Date.now() - started,
    })
    continue
  }

  const sources = selected.map((hit, index) => ({
    ref: index + 1,
    citation: hit.citation,
    title: hit.title,
    text: hit.text.slice(0, 5000),
    url: hit.url || null,
  }))
  const evidence = sources.map((source) =>
    `[${source.ref}] ${source.citation} — ${source.title}\n${source.text}`
  ).join('\n\n')

  const answerResult = await createChat({
    system: [
      'You are a senior California legal research attorney.',
      'Answer the precise question using only the supplied primary-source excerpts.',
      'Cite every material legal proposition with the supplied bracket reference, such as [1].',
      'Do not invent facts, exceptions, dates, quotations, or authorities.',
      'Distinguish the function of each statute. State when the supplied text does not establish a proposition.',
      'Be concise but substantively complete. Explain the operative rule and its limits.',
    ].join(' '),
    messages: [{
      role: 'user',
      content: `QUESTION:\n${test.question}\n\nAUTHORITATIVE EXCERPTS:\n${evidence}`,
    }],
    maxTokens: 1800,
  })
  const answer = answerResult.text.trim()
  const citationRefs = [...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]))
  const invalidRefs = citationRefs.filter((ref) => ref < 1 || ref > sources.length)
  const missingCitations = test.expected.filter((section) => {
    const escaped = section
    return !new RegExp(`(?:§|section)\\s*${escaped}\\b`, 'i').test(answer)
  })

  const gradeResult = await createChat({
    system: [
      'You are an exacting, independent California legal research quality auditor.',
      'Compare the proposed answer only against the supplied statutory excerpts.',
      'Do not reward fluency. Penalize unsupported claims, omitted statutory distinctions, incorrect descriptions, fabricated exceptions, and citations that do not support the proposition.',
      'Return JSON only with numeric integer scores from 0 to 5 for accuracy, citation_support, completeness, legal_distinctions, and restraint; also return an array of concise issues.',
      'A score of 5 means fully correct and source-supported. A score below 4 is a failure.',
    ].join(' '),
    messages: [{
      role: 'user',
      content: `QUESTION:\n${test.question}\n\nSOURCES:\n${evidence}\n\nANSWER TO AUDIT:\n${answer}\n\nReturn JSON with keys accuracy, citation_support, completeness, legal_distinctions, restraint, issues.`,
    }],
    maxTokens: 700,
  })
  let grade
  try {
    grade = extractJson(gradeResult.text)
  } catch (error) {
    grade = { accuracy: 0, citation_support: 0, completeness: 0, legal_distinctions: 0, restraint: 0, issues: [String(error)] }
  }
  const dimensions = ['accuracy', 'citation_support', 'completeness', 'legal_distinctions', 'restraint']
  const scoresValid = dimensions.every((key) => Number.isInteger(grade[key]) && grade[key] >= 0 && grade[key] <= 5)
  const minScore = scoresValid ? Math.min(...dimensions.map((key) => grade[key])) : 0
  const pass = answer.length > 100 && citationRefs.length > 0 && invalidRefs.length === 0 &&
    missingCitations.length === 0 && scoresValid && minScore >= 4 &&
    Array.isArray(grade.issues) && grade.issues.length === 0

  if (!pass) failures.push(`${test.id}: answer-quality gate failed (minimum rubric ${minScore}/5; invalid refs ${invalidRefs.length}; missing authorities ${missingCitations.join(',') || 'none'}; issues ${(grade.issues || []).join('; ')})`)

  report.cases.push({
    id: test.id,
    pass,
    provider: answerResult.provider,
    model: answerResult.model,
    duration_ms: Date.now() - started,
    retrieved: sources.map((source) => source.citation),
    answer,
    rubric: grade,
    invalid_citation_refs: invalidRefs,
    missing_expected_authorities: missingCitations,
  })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${test.id} · ${answerResult.provider}/${answerResult.model} · ${Date.now() - started}ms · min rubric ${minScore}/5`)
}

report.passed = report.cases.filter((test) => test.pass).length
report.total = report.cases.length
report.failures = failures
report.pass = failures.length === 0
const output = resolve('reports', `answer-quality-${new Date().toISOString().slice(0, 10)}.json`)
mkdirSync(resolve('reports'), { recursive: true })
writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
console.log(`\nAnswer quality: ${report.passed}/${report.total} · ${report.pass ? 'PASS' : 'FAIL'} · report ${output}`)
if (!report.pass) process.exitCode = 1
