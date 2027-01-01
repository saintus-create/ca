#!/usr/bin/env node
/**
 * Retrieval quality harness: the measurement loop behind the site's
 * self-improvement workflow.
 *
 * A golden set of questions with known-good answers runs through the same
 * code paths the agent uses (searchCorpus, the dataset searchers, the
 * authority network, the deadline calculator, the citation resolver). Each
 * case scores recall@3 / recall@5 and reciprocal rank. Results are written
 * to reports/eval-<date>.json and .md, and the process exits non-zero when
 * a threshold regresses, so the weekly workflow (weekly-eval.yml) turns a
 * quiet quality drop into a visible failure.
 *
 * Offline by design: live-network tools (web search, CourtListener, open
 * data, leginfo) are covered by the smoke suite, not here.
 *
 * Usage:
 *   node --experimental-strip-types scripts/eval-harness.mjs
 *   node --experimental-strip-types scripts/eval-harness.mjs --min-recall5 0.85
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPORTS = resolve(ROOT, 'reports')

const { searchCorpus } = await import('../lib/corpus-search.ts')
const {
  searchBillsContent,
  searchCasesContent,
  searchFormsContent,
  searchRulesContent,
  searchJuryInstructionsContent,
  resolveCitationContent,
  searchDisciplineContent,
} = await import('../lib/dataset-search.ts')
const { findRelatedAuthorities, formatRelatedAuthorities } = await import('../lib/related.ts')
const { calculateDeadline } = await import('../lib/deadlines.ts')

// ------------------------------------------------------------- golden set

/** @type {Array<{id: string, kind: string, question?: string, expect?: any, args?: any, note?: string}>} */
const CASES = [
  // --- corpus retrieval (recall = expected citation within top-k) ---
  { id: 'burglary-elements', kind: 'corpus', question: 'elements of burglary', expect: ['PEN § 459'] },
  { id: 'jury-negligence-corpus', kind: 'corpus', question: 'CACI 400', dataset: 'CACI', expect: ['CACI No. 400'], expectText: ['negligence'] },
  { id: 'robbery-vs-theft', kind: 'corpus', question: 'definition of robbery', dataset: 'PEN', expect: ['PEN § 211'], expectText: ['felonious taking', 'personal property'] },
  { id: 'security-deposit', kind: 'corpus', question: 'how much can a landlord charge for a security deposit', expect: ['CIV § 1950.5'] },
  { id: 'dVRO-temporary', kind: 'corpus', question: 'ex parte emergency protective order domestic violence law enforcement', expect: ['FAM § 6250'], dataset: 'FAM' },
  { id: 'eviction-notice', kind: 'corpus', question: 'three day notice to pay rent or quit', expect: ['CCP § 1161'] },
  { id: 'dui-pen', kind: 'corpus', question: 'driving under the influence blood alcohol limit', expect: ['VEH § 23152'], expectText: ['0.08 percent'] },
  { id: 'marital-dissolution-grounds', kind: 'corpus', question: 'grounds for divorce in california irreconcilable differences', expect: ['FAM § 2310'], dataset: 'FAM' },
  { id: 'custody-best-interest', kind: 'corpus', question: 'best interest of the child factors the court considers custody', expect: ['FAM § 3011'], dataset: 'FAM' },
  { id: 'evidence-hearsay', kind: 'corpus', question: 'hearsay exception excited utterance', expect: ['EVID § 1240'] },
  { id: 'small-claims-limit', kind: 'corpus', question: 'small claims dollar limit individual', expect: ['CCP § 116.220'] },
  { id: 'probate-intestate', kind: 'corpus', question: 'who inherits when someone dies without a will', expect: ['PROB § 6401', 'PROB § 6402', 'PROB § 6406'], dataset: 'PROB' },
  { id: 'employment-at-will', kind: 'corpus', question: 'employment at will termination notice', expect: ['LAB § 2922'] },
  { id: 'rpc-conflict', kind: 'corpus', question: 'conflict of interest current clients lawyer must not represent', expect: ['Cal. R. Prof. Conduct 1.7'] },
  { id: 'rpc-candor', kind: 'corpus', question: 'candor toward the tribunal lawyer false evidence', expect: ['Cal. R. Prof. Conduct 3.3'] },
  { id: 'marijuana-hs', kind: 'corpus', question: 'marijuana possession adult legal age', expect: ['HSC § 11357', 'HSC § 11362.7'] },
  { id: 'identity-theft', kind: 'corpus', question: 'identity theft penalty pc 530', expect: ['PEN § 530'] },
  { id: 'dVRO-custody', kind: 'corpus', question: 'protective order firearm possession prohibition', expect: ['FAM § 6389'], dataset: 'FAM' },
  { id: 'landlord-entry', kind: 'corpus', question: 'landlord entry tenant notice 24 hours', expect: ['CIV § 1954'] },
  { id: 'child-support-guideline', kind: 'corpus', question: 'how is child support calculated', expect: ['FAM § 4055'], dataset: 'FAM' },
  { id: 'dUI-challenge', kind: 'corpus', question: 'refusal chemical test suspension revocation hearing', expect: ['VEH § 23612', 'VEH § 13353'] },

  // --- dataset searchers ---
  { id: 'bills-ab1930', kind: 'bills', question: 'AB 1930', expectContains: ['AB 1930'] },
  { id: 'bills-status-guide', kind: 'bills', question: 'wildfire insurance residential', expectContains: ['Chaptered'] },
  { id: 'forms-feewaiver', kind: 'forms', question: 'fee waiver request', expectContains: ['FW-001'] },
  { id: 'forms-divorce', kind: 'forms', question: 'start a divorce case', expectContains: ['FL-100'] },
  { id: 'cjp-dismissal', kind: 'discipline', question: 'judge dismissal disciplinary action Murray', expectContains: ['Murray'] },
  { id: 'cjp-admonition', kind: 'discipline', question: 'public admonition judicial misconduct', expectContains: ['CJP'] },
  { id: 'jury-fiduciary', kind: 'jury', question: 'fiduciary duty explained', expectContains: ['CACI No. 4100'] },
  { id: 'jury-negligence', kind: 'jury', question: 'CACI 400', expectContains: ['CACI No. 400'] },
  { id: 'rules-appeal-time', kind: 'rules', question: 'time to appeal civil judgment', expectContains: ['8.104'] },
  { id: 'rules-motion', kind: 'rules', question: 'motion papers served filed time', expectContains: ['3.1300'] },
  { id: 'cases-dvro', kind: 'cases', question: 'domestic violence restraining order child support', expectContains: ['Cal.App'] },

  // --- authority network ---
  { id: 'related-fam2030', kind: 'related', args: { ref: 'FAM 2030' }, expectNonEmpty: ['incoming', 'cases'] },
  { id: 'related-fam6250', kind: 'related', args: { ref: 'FAM 6250' }, expectNonEmpty: ['incoming'] },

  // --- deadline calculator (deterministic; verified by hand) ---
  { id: 'deadline-ud', kind: 'deadline', args: { rule: 'ud_answer', date: '2026-12-01', service_method: 'personal' }, expect: '2026-12-15' },
  { id: 'deadline-motion', kind: 'deadline', args: { rule: 'motion_notice', date: '2027-01-15' }, expect: '2026-12-22' },
  { id: 'deadline-appeal-rollover', kind: 'deadline', args: { rule: 'appeal_notice', case_type: 'unlimited_civil', entry_date: '2026-10-01', clerk_service_date: '2026-10-20', party_service_date: null, no_special_extension: true }, expect: '2026-12-21' },
  { id: 'deadline-creditor', kind: 'deadline', args: { rule: 'creditor_claim', date: '2026-06-27', date2: '2026-07-01' }, expect: '2026-10-27' },
  { id: 'deadline-3day', kind: 'deadline', args: { rule: 'rent_demand_3day', date: '2026-12-03' }, expect: '2026-12-08' },

  // --- citation resolver ---
  { id: 'resolve-statute', kind: 'resolver', args: { citation: 'CIV 1950.5' }, expectContains: ['1950.5'] },
  { id: 'resolve-rpc', kind: 'resolver', args: { citation: 'RPC 1.1' }, expectContains: ['Competence'] },
  { id: 'resolve-form', kind: 'resolver', args: { citation: 'FL-100' }, expectContains: ['FL-100'] },
  { id: 'resolve-rule', kind: 'resolver', args: { citation: 'rule 8.104' }, expectContains: ['8.104'] },
  { id: 'resolve-bill', kind: 'resolver', args: { citation: 'AB 1930' }, expectContains: ['AB 1930'] },
]

// ------------------------------------------------------------------ runner

function hitCitations(hits) {
  return hits.map((h) => String(h.citation || ''))
}

function rankOf(citation, citations) {
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const idx = citations.findIndex((c) => norm(c) === norm(citation))
  return idx < 0 ? null : idx + 1
}

async function runCase(c) {
  const start = Date.now()
  try {
    switch (c.kind) {
      case 'corpus': {
        const limit = 5
        const hits = await searchCorpus(c.question, c.dataset, limit)
        const citations = hitCitations(hits)
        const ranks = (Array.isArray(c.expect) ? c.expect : [c.expect]).map((e) => rankOf(e, citations))
        const best = Math.min(...ranks.filter((r) => r != null), Infinity)
        const expectedCitation = (Array.isArray(c.expect) ? c.expect : [c.expect]).find((e) => rankOf(e, citations) != null)
        const evidenceHit = expectedCitation
          ? hits.find((h) => rankOf(expectedCitation, [String(h.citation || '')]) === 1)
          : undefined
        const evidenceTerms = c.expectText || []
        const evidencePass = evidenceTerms.length === 0 || (
          evidenceHit && evidenceTerms.every((term) => String(evidenceHit.text || '').toLowerCase().includes(term.toLowerCase()))
        )
        return {
          pass: Number.isFinite(best) && best <= 5 && Boolean(evidencePass),
          rank3: ranks.some((r) => r != null && r <= 3),
          rank5: Number.isFinite(best) && best <= 5,
          rr: Number.isFinite(best) ? 1 / best : 0,
          evidencePass: Boolean(evidencePass),
          evidenceChecked: evidenceTerms.length > 0,
          detail: `top: ${citations.slice(0, 3).join(' | ') || '(none)'}${evidenceTerms.length ? ` · evidence: ${evidencePass ? 'verified' : 'MISSING'}` : ''}`,
          ms: Date.now() - start,
        }
      }
      case 'bills':
      case 'forms':
      case 'rules':
      case 'discipline':
      case 'jury':
      case 'cases': {
        const fn = { bills: searchBillsContent, forms: searchFormsContent, rules: searchRulesContent, cases: searchCasesContent, jury: searchJuryInstructionsContent, discipline: searchDisciplineContent }[c.kind]
        const { content } = await fn(c.question, 5)
        const found = (c.expectContains || []).every((s) => content.includes(s))
        return { pass: found, rank3: found, rank5: found, rr: found ? 1 : 0, detail: content.slice(0, 120).replace(/\n/g, ' '), ms: Date.now() - start }
      }
      case 'related': {
        const result = await findRelatedAuthorities(c.args.ref)
        // Exercise the formatter too — an eval case that crashes in rendering
        // is a failing case.
        const text = formatRelatedAuthorities(result)
        if (!text || text.length < 20) throw new Error('formatRelatedAuthorities returned nothing')
        const checks = (c.expectNonEmpty || []).map((k) => {
          if (k === 'incoming') return result.incoming.length > 0
          if (k === 'outgoing') return result.outgoing.length > 0
          if (k === 'cases') return result.cases.length > 0
          return false
        })
        const pass = checks.every(Boolean) && checks.length > 0
        return { pass, rank3: pass, rank5: pass, rr: pass ? 1 : 0, detail: `incoming=${result.incoming.length} outgoing=${result.outgoing.length} cases=${result.cases.length}`, ms: Date.now() - start }
      }
      case 'deadline': {
        const out = await calculateDeadline(c.args.rule, c.args)
        const pass = out.includes(c.expect)
        return { pass, rank3: pass, rank5: pass, rr: pass ? 1 : 0, detail: pass ? c.expect : out.slice(0, 140).replace(/\n/g, ' '), ms: Date.now() - start }
      }
      case 'resolver': {
        const { content } = await resolveCitationContent(c.args.citation)
        const found = (c.expectContains || []).every((s) => content.includes(s))
        return { pass: found, rank3: found, rank5: found, rr: found ? 1 : 0, detail: content.slice(0, 120).replace(/\n/g, ' '), ms: Date.now() - start }
      }
      default:
        return { pass: false, rank3: false, rank5: false, rr: 0, detail: `unknown kind ${c.kind}`, ms: 0 }
    }
  } catch (e) {
    return { pass: false, rank3: false, rank5: false, rr: 0, detail: `error: ${e instanceof Error ? e.message : e}`, ms: Date.now() - start }
  }
}

async function main() {
  const args = process.argv.slice(2)
  const argValue = (name, fallback) => {
    const index = args.indexOf(name)
    const value = index >= 0 ? args[index + 1] : undefined
    return value && !value.startsWith('--') ? Number(value) : fallback
  }
  const minRecall5 = argValue('--min-recall5', 0.8)

  console.log(`running ${CASES.length} eval cases...`)
  const results = []
  for (const c of CASES) {
    const r = await runCase(c)
    results.push({ id: c.id, kind: c.kind, question: c.question || c.args?.citation || c.args?.ref || JSON.stringify(c.args || {}), ...r })
    const mark = r.pass ? 'ok  ' : 'FAIL'
    console.log(`  ${mark} ${c.id.padEnd(24)} ${r.detail.slice(0, 90)}`)
  }

  const total = results.length
  const passed = results.filter((r) => r.pass).length
  const recall3 = results.filter((r) => r.rank3).length / total
  const recall5 = results.filter((r) => r.rank5).length / total
  const mrr = results.reduce((s, r) => s + r.rr, 0) / total
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b)
  const percentile = (p) => latencies[Math.min(latencies.length - 1, Math.ceil(p * latencies.length) - 1)] || 0
  const p50 = percentile(0.5)
  const p95 = percentile(0.95)
  const evidenceResults = results.filter((r) => r.evidenceChecked)
  const evidenceRate = evidenceResults.length
    ? evidenceResults.filter((r) => r.evidencePass).length / evidenceResults.length
    : 1
  const minEvidence = argValue('--min-evidence', 1)
  const pass = recall5 >= minRecall5 && evidenceRate >= minEvidence

  const summary = {
    date: new Date().toISOString(),
    total,
    passed,
    recall_at_3: Number(recall3.toFixed(4)),
    recall_at_5: Number(recall5.toFixed(4)),
    mrr: Number(mrr.toFixed(4)),
    latency_ms: { p50, p95, max: latencies[latencies.length - 1] || 0 },
    min_recall5: minRecall5,
    evidence_checked: evidenceResults.length,
    evidence_accuracy: Number(evidenceRate.toFixed(4)),
    min_evidence: minEvidence,
    pass,
    failures: results.filter((r) => !r.pass).map((r) => ({ id: r.id, kind: r.kind, detail: r.detail })),
    results: results.map(({ id, kind, question, pass, rank3, rank5, rr, ms }) => ({ id, kind, question, pass, rank3, rank5, rr, ms })),
  }

  mkdirSync(REPORTS, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 10)
  writeFileSync(resolve(REPORTS, `eval-${stamp}.json`), JSON.stringify(summary, null, 2))

  const md = [
    `# Retrieval eval — ${stamp}`,
    '',
    `**${passed}/${total} passed** · recall@3 ${recall3.toFixed(3)} · recall@5 ${recall5.toFixed(3)} · MRR ${mrr.toFixed(3)} · latency p50/p95 ${p50}/${p95}ms · evidence accuracy ${evidenceRate.toFixed(3)} (${evidenceResults.length} checked) · thresholds recall@5 ≥ ${minRecall5}, evidence ≥ ${minEvidence} → **${pass ? 'PASS' : 'FAIL'}**`,
    '',
    '| case | kind | result | detail |',
    '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} | ${r.kind} | ${r.pass ? 'pass' : '**FAIL**'} | ${r.detail.replace(/\|/g, '/').slice(0, 100)} |`),
    '',
  ].join('\n')
  writeFileSync(resolve(REPORTS, `eval-${stamp}.md`), md)

  console.log(`\n${passed}/${total} passed · recall@5 ${recall5.toFixed(3)} (min ${minRecall5}) · evidence ${evidenceRate.toFixed(3)} (min ${minEvidence}) · MRR ${mrr.toFixed(3)} · latency p50/p95 ${p50}/${p95}ms → ${pass ? 'PASS' : 'FAIL'}`)
  console.log(`report: reports/eval-${stamp}.md`)
  process.exit(pass ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
