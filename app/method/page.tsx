/**
 * The research method: what the corpus is, how retrieval works, and what the
 * agent is allowed to claim. Written for a reader who wants to trust the
 * answers, not just read them.
 */
import { Metadata } from 'next'
import Link from 'next/link'
import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'
import { CODE_NAMES } from '@/lib/query-language'
// Aggregate the shipped corpus manifest so the page never drifts from the data.
import manifestData from '@/public/corpus/manifest.json'

export const dynamic = 'force-static'

export const metadata: Metadata = {
  title: 'Research method, California Law',
  description:
    'How this research assistant retrieves California law: the corpus, the multi-stage retrieval pipeline, the tools, and the honesty rules.',
}

interface ManifestDataset {
  file: string
  rows: number
  verified_at?: string
}

const GROUP_LABELS: Array<{ prefix: string; label: string }> = [
  { prefix: 'law/', label: 'California codes and the Constitution' },
  { prefix: 'rules/', label: 'California Rules of Court' },
  { prefix: 'forms/', label: 'Judicial Council forms' },
  { prefix: 'legislation/', label: 'Legislation, 2025-2026 session' },
  { prefix: 'cases/', label: 'Case annotations' },
  { prefix: 'instructions/', label: 'Civil jury instructions' },
  { prefix: 'discipline/', label: 'Judicial discipline records' },
  { prefix: 'directory/', label: 'Agency directory' },
  { prefix: 'library/', label: 'Reference library: West’s Digest, Rules of Professional Conduct, cross-references' },
]

function groupRows(datasets: ManifestDataset[], prefix: string): number {
  return datasets
    .filter((d) => d.file.startsWith(prefix))
    .reduce((sum, d) => sum + (d.rows || 0), 0)
}

const datasets = (manifestData as { datasets?: ManifestDataset[] }).datasets ?? []
const totalRows = datasets.reduce((sum, d) => sum + (d.rows || 0), 0)
const formSnapshot = datasets.find(d => d.file === 'forms/FORMS.jsonl.gz')?.verified_at
const lawCodes = datasets.filter((d) => d.file.startsWith('law/')).length

const PIPELINE_STAGES: Array<[string, string]> = [
  ['Question interpretation', 'The query is parsed into content terms, phrases, intent (definition, elements, procedure, comparison), code hints, and any statute, rule, measure or form numbers it names. Everyday words are mapped to the phrasings the statutes actually use, so a question about a "misdemeanor" can reach the section that defines one without saying the word.'],
  ['Hybrid retrieval (BM25)', 'Every candidate section is scored with BM25 over citation, structural path and text, fused with metadata: the code the question names, recency from legislative history, repealed status, and definitional language.'],
  ['Query enrichment', 'Discriminative terms are mined from the top of the first pass and fed back as an inspectable expanded query. The terms that were mined are reported with the results, so the second pass can be audited.'],
  ['Reranking', 'An IDF-weighted coverage, proximity and title pass over the top candidates. Matching a rare term counts far more than matching a common one.'],
  ['Screening', 'Optional include/exclude criteria filter the set before anything is handed to the model.'],
  ['Structured records', 'What comes back is citations, passages and score provenance, never a bare blob of text.'],
]

const TOOLS: Array<[string, string]> = [
  ['Statute search', 'The multi-stage pipeline above, over the codes and every dataset, optionally scoped to one code.'],
  ['Section lookup', 'Exact section by code and number, distinct versions and legislative history; official live text when available, with explicit fallback.'],
  ['Bill search', 'The 2025-2026 session catalog by subject, number or author, with each measure’s status. Enacted bills still require effective and operative date checks. The catalog is a snapshot.'],
  ['Form search', 'Bundled statewide Judicial Council forms: number, title, mandatory-or-optional designation, effective date, plain-language description, official PDF.'],
  ['Rule search', 'The Rules of Court in full, with a named rule number matched exactly.'],
  ['Case search', 'Family case annotations locally, plus published Supreme Court and Court of Appeal opinions live via CourtListener.'],
  ['Authority network', 'For any section: the official cross-references in and out of it, the case annotations linked to it, and the Digest topics that cite the connected case law. Built from the corpus, so it is instant and auditable.'],
  ['Citation lookup', 'The exact record behind a citation the question names: a code section, a rule of court, a rule of professional conduct, a bill, a form number, a jury instruction, or a case annotation.'],
  ['Deadline calculator', 'Conditional calendar calculations for selected civil procedures, using verified statewide 2026–2027 closure schedules and required trigger facts. Unsupported dates and appeal scenarios are withheld. Check current rules, service, exceptions and the local calendar.'],
  ['Open data', 'data.ca.gov, California’s open data portal: datasets from state agencies and many cities and counties, searched live and keyless.'],
  ['Jury instructions', 'The 2026 edition of the Civil Jury Instructions (CACI) — 667 instructions in full: the elements, definitions, and standards juries are given in civil cases, by instruction number or topic.'],
  ['Judicial discipline', 'Published Commission on Judicial Performance records — decisions, suspension, removal, censure, and public admonishment orders against California judges, with judge names, dates, and dispositions. Published disciplinary documents; the disposition and date are relayed exactly.'],
  ['Web research', 'When a Firecrawl key is configured: live web search, scraping, and full-text bill search alongside the corpus.'],
]

export default function MethodPage() {
  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <SiteHeader />
      <main className="px-6 py-16 sm:py-20 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-3xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50 sm:text-4xl">
            Research method
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
            Research uses a bundled corpus, official statutory retrieval when available, and a retrieval
            pipeline that is deterministic and inspectable. This page describes both, and the rules
            the assistant is held to.
          </p>

          <section className="mt-12">
            <h2 className="text-xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50">
              The corpus
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
              {totalRows.toLocaleString()} records across {datasets.length} datasets, cleaned from
              official and mirror sources: the California codes and the Constitution ({lawCodes}{' '}
              codes, full section text with legislative history), the Rules of Court, the Rules of
              Professional Conduct from the State Bar, Judicial Council forms from the courts&apos;
              self-help portal, the 2025-2026 legislative session bill catalog from LegInfo, family
              case annotations, the official Family Code cross-reference graph, an agency directory,
              and West&apos;s California Digest. The bundled forms catalog was retrieved from the Judicial Council&apos;s portal{formSnapshot ? ' on ' + formSnapshot : ' (verification date unavailable)'}. A scheduled source check prepares refresh artifacts for review; deployment is not automatic.
            </p>
            <ul className="mt-5 divide-y divide-neutral-200 dark:divide-neutral-800">
              {GROUP_LABELS.map(({ prefix, label }) => {
                const rows = groupRows(datasets, prefix)
                if (!rows) return null
                return (
                  <li key={prefix} className="flex items-baseline justify-between gap-4 py-2.5">
                    <span className="text-[14.5px] text-neutral-700 dark:text-neutral-300">{label}</span>
                    <span className="text-[13.5px] tabular-nums text-neutral-500 dark:text-neutral-500">
                      {rows.toLocaleString()} records
                    </span>
                  </li>
                )
              })}
            </ul>
            <p className="mt-4 text-[13.5px] leading-relaxed text-neutral-500 dark:text-neutral-500">
              Browse the datasets yourself in the{' '}
              <Link href="/corpus" className="underline underline-offset-2 hover:text-neutral-800 dark:hover:text-neutral-200">
                corpus browser
              </Link>
              . Code abbreviations used throughout: {Object.entries(CODE_NAMES)
                .filter(([code]) => !['ROC', 'FORMS', 'BILLS', 'FAM_CASES', 'DIRECTORY', 'WPDIGEST'].includes(code))
                .map(([code, name]) => `${code} (${name})`)
                .join(', ')}
              .
            </p>
          </section>

          <section className="mt-12">
            <h2 className="text-xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50">
              The retrieval pipeline
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
              Retrieval is treated as a search-engine problem, not a single lookup. For a fixed
              corpus and query the ranking is reproducible, and the stages below run in order:
            </p>
            <ol className="mt-5 space-y-4">
              {PIPELINE_STAGES.map(([title, body], i) => (
                <li key={title} className="flex gap-3">
                  <span className="mt-0.5 text-[13px] font-medium tabular-nums text-neutral-400 dark:text-neutral-600">
                    {i + 1}.
                  </span>
                  <div>
                    <p className="text-[14.5px] font-medium text-neutral-800 dark:text-neutral-200">{title}</p>
                    <p className="mt-1 text-[14px] leading-relaxed text-neutral-600 dark:text-neutral-400">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-5 text-[13.5px] leading-relaxed text-neutral-500 dark:text-neutral-500">
              Optional stages activate only when configured: dense-embedding fusion (any
              OpenAI-compatible embeddings endpoint) and LLM reranking. Neither is required; the
              deterministic pipeline is the default.
            </p>
          </section>

          <section className="mt-12">
            <h2 className="text-xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50">
              What the assistant can reach
            </h2>
            <ul className="mt-5 divide-y divide-neutral-200 dark:divide-neutral-800">
              {TOOLS.map(([name, body]) => (
                <li key={name} className="py-3">
                  <p className="text-[14.5px] font-medium text-neutral-800 dark:text-neutral-200">{name}</p>
                  <p className="mt-1 text-[14px] leading-relaxed text-neutral-600 dark:text-neutral-400">{body}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className="mt-12">
            <h2 className="text-xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50">
              The honesty rules
            </h2>
            <ul className="mt-4 list-disc space-y-2 pl-5 text-[14.5px] leading-relaxed text-neutral-600 dark:text-neutral-400">
              <li>Never fabricate a statute, bill, rule, form, case, or quotation. A citation must come from the retrieved material or the model&apos;s actual knowledge, and uncertainty is stated plainly.</li>
              <li>Statutory text beats recollection. The operative language is quoted, and every substantive claim carries its section.</li>
              <li>Case annotations are summaries of decisions, not the law itself, and are labelled as pointers.</li>
              <li>A bill&apos;s status travels with it: chaptered means law; active and vetoed mean it is not (yet).</li>
              <li>When the corpus does not answer the question, the answer says so instead of guessing.</li>
              <li>When a question turns on someone&apos;s specific circumstances, the answer says this is not legal advice.</li>
            </ul>
          </section>

          <section className="mt-12 border-t border-neutral-200 pt-6 dark:border-neutral-800">
            <p className="text-[13.5px] leading-relaxed text-neutral-500 dark:text-neutral-500">
              The language models behind the assistant are interchangeable; every one of them is
              checked live on the{' '}
              <Link href="/status" className="underline underline-offset-2 hover:text-neutral-800 dark:hover:text-neutral-200">
                provider status
              </Link>{' '}
              page. With no key configured at all, the site still answers from the corpus.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
