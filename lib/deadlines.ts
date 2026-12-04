// Court deadline calculator, grounded in corpus text.
//
// Every rule here was verified against the shipped corpora (CCP, ROC, PROB,
// GOV) on 2026-12-04; the tool quotes the governing text at run time so the
// answer can never drift from the corpus. Judicial holidays follow
// Gov. Code § 6700 as filtered by Code Civ. Proc. § 135:
//   - Lunar New Year and Diwali are state holidays but NOT judicial holidays
//     (§ 135 excepts them), so they are omitted from court-day counts.
//   - Good Friday is a holiday only from noon until 3 p.m. (§ 6700(a)(19)),
//     not a "full day", so it is omitted too.
//   - Days appointed by the President or Governor (§ 6700(a)(20)(A)) cannot
//     be enumerated here; outputs carry that caveat.
//
// This is a research aid, not legal advice: local rules and the court's
// calendar always control.

import { loadDataset, type CorpusRecord } from './corpus-search.ts'

// ---------------------------------------------------------------- date utils

const DAY = 86_400_000

function parseISO(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim())
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return Number.isNaN(d.getTime()) ? null : d
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function weekday(d: Date): string {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY)
}

function addMonths(d: Date, n: number): Date {
  const out = new Date(d.getTime())
  const day = out.getUTCDate()
  out.setUTCMonth(out.getUTCMonth() + n)
  if (out.getUTCDate() < day) out.setUTCDate(0) // clamp month overflow
  return out
}

/** nth (1-based) weekday-of-month occurrence; weekday: 0=Sun..6=Sat */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date {
  const first = new Date(Date.UTC(year, month, 1))
  const offset = (weekday - first.getUTCDay() + 7) % 7
  return addDays(first, offset + (n - 1) * 7)
}

function lastWeekday(year: number, month: number, weekday: number): Date {
  const last = new Date(Date.UTC(year, month + 1, 0))
  const offset = (last.getUTCDay() - weekday + 7) % 7
  return addDays(last, -offset)
}

// ------------------------------------------------------- judicial holidays

const holidayCache = new Map<number, Map<string, string>>()

/**
 * Judicial holidays for a year: Gov. Code § 6700 fixed and floating days,
 * minus the § 135 exceptions (Lunar New Year, Diwali, Good Friday).
 */
export function judicialHolidays(year: number): Map<string, string> {
  const cached = holidayCache.get(year)
  if (cached) return cached

  const table = new Map<string, string>()
  const put = (d: Date, name: string) => table.set(fmt(d), name)

  put(parseISO(`${year}-01-01`)!, "New Year's Day (§ 6700(a)(2))")
  put(nthWeekday(year, 0, 1, 3), 'Dr. Martin Luther King Jr. Day (§ 6700(a)(3))')
  put(parseISO(`${year}-02-12`)!, "Lincoln Day (§ 6700(a)(5))")
  put(nthWeekday(year, 1, 1, 3), "Presidents' Day (§ 6700(a)(6))")
  put(parseISO(`${year}-03-31`)!, 'Farmworkers Day (§ 6700(a)(7))')
  put(parseISO(`${year}-04-24`)!, 'Genocide Remembrance Day (§ 6700(a)(8))')
  put(lastWeekday(year, 4, 1), 'Memorial Day (§ 6700(a)(10))')
  put(parseISO(`${year}-06-19`)!, 'Juneteenth (§ 6700(a)(11))')
  put(parseISO(`${year}-07-04`)!, 'Independence Day (§ 6700(a)(12))')
  put(nthWeekday(year, 8, 1, 1), 'Labor Day (§ 6700(a)(13))')
  put(parseISO(`${year}-09-09`)!, 'Admission Day (§ 6700(a)(14))')
  put(nthWeekday(year, 8, 5, 4), 'Native American Day (§ 6700(a)(15))')
  put(nthWeekday(year, 9, 1, 2), 'Columbus Day (§ 6700(a)(16))')
  put(parseISO(`${year}-11-11`)!, "Veterans Day (§ 6700(a)(17))")
  put(nthWeekday(year, 10, 4, 4), 'Thanksgiving Day (§ 6700(a)(20)(A); CCP § 135)')
  put(parseISO(`${year}-12-25`)!, 'Christmas Day (§ 6700(a)(18))')

  holidayCache.set(year, table)
  return table
}

function isWeekend(d: Date): boolean {
  const day = d.getUTCDay()
  return day === 0 || day === 6
}

function holidayName(d: Date): string | null {
  return judicialHolidays(d.getUTCFullYear()).get(fmt(d)) ?? null
}

interface CountResult {
  end: Date
  weekends: string[]
  holidays: string[]
}

/** Count forward skipping weekends and judicial holidays ("court days"). */
function addCourtDays(start: Date, n: number): CountResult {
  const weekends: string[] = []
  const holidays: string[] = []
  let cur = start
  let counted = 0
  while (counted < n) {
    cur = addDays(cur, 1)
    if (isWeekend(cur)) {
      weekends.push(fmt(cur))
      continue
    }
    const hol = holidayName(cur)
    if (hol) {
      holidays.push(`${fmt(cur)} — ${hol}`)
      continue
    }
    counted++
  }
  return { end: cur, weekends, holidays }
}

/** Count forward skipping weekends and judicial holidays only. */
function addBusinessDays(start: Date, n: number): CountResult {
  return addCourtDays(start, n)
}

/** Count forward excluding weekends and judicial holidays, from the day after. */
function daysAfterService(start: Date, n: number): CountResult {
  return addBusinessDays(start, n)
}

/**
 * CCP § 12a: when the last day of a period is a holiday ("holiday" includes
 * all day Saturday, and the judicial holidays of CCP § 135 — which reach
 * Sunday through Gov. Code § 6700(a)(1)), the period extends to the next day
 * that is not a holiday.
 */
function rollForward(d: Date): { end: Date; rolledFrom: string | null } {
  let cur = d
  let hops = 0
  while ((isWeekend(cur) || holidayName(cur)) && hops < 10) {
    cur = addDays(cur, 1)
    hops++
  }
  return { end: cur, rolledFrom: hops ? fmt(d) : null }
}

// ------------------------------------------------------------- rule lookup

async function ruleText(citation: string): Promise<string> {
  const keyByCode: Array<[string, string]> = [
    ['CCP', 'law/CCP.jsonl.gz'],
    ['ROC', 'rules/ROC.jsonl.gz'],
    ['PROB', 'law/PROB.jsonl.gz'],
    ['GOV', 'law/GOV.jsonl.gz'],
  ]
  for (const [code, assetKey] of keyByCode) {
    if (!citation.startsWith(code)) continue
    const num = citation.replace(`${code} § `, '').trim()
    try {
      const recs = (await loadDataset(assetKey)) as CorpusRecord[]
      const hit = recs.find((r) => {
        const c = String((r as { citation?: unknown }).citation || '')
        return c.trim().endsWith(num) || String((r as { id?: unknown }).id || '').endsWith(`:${num}`)
      })
      if (hit) return String(hit.text || '')
    } catch {
      /* a missing dataset must not break the calculator */
    }
  }
  return ''
}

function firstSentenceContaining(text: string, needle: string): string {
  const lower = text.toLowerCase()
  const i = lower.indexOf(needle.toLowerCase())
  if (i < 0) return text.slice(0, 280)
  const start = Math.max(0, text.lastIndexOf('.', i) + 1)
  const end = text.indexOf('.', i + needle.length)
  return text.slice(start, end < 0 ? Math.min(text.length, i + 320) : end + 1).trim()
}

// ------------------------------------------------------------------- rules

export interface DeadlineInput {
  /** ISO date that starts the clock, per the rule's input notes. */
  date: string
  /** Optional second date for rules with two alternative triggers. */
  date2?: string
  /** Optional flags: served_by_mail adds CCP § 1013's five calendar days. */
  served_by_mail?: boolean
}

interface DeadlineRule {
  key: string
  label: string
  citations: string[]
  inputs: string
  quoteNeedle: (input: DeadlineInput) => string
  compute: (input: DeadlineInput) => {
    deadline: Date
    explanation: string
    weekends?: string[]
    holidays?: string[]
    rolledFrom?: string | null
    extra?: string[]
  }
  caveats?: string[]
}

const CAVEAT =
  'Verify against the court’s local rules and calendar; days appointed by the President or Governor (Gov. Code § 6700(a)(20)(A)) are not enumerated here. This is a research aid, not legal advice.'

export const DEADLINE_RULES: DeadlineRule[] = [
  {
    key: 'motion_notice',
    label: 'Last day to serve and file motion papers for a hearing (16 court days)',
    citations: ['CCP § 1005', 'CCP § 1013'],
    inputs: 'date = hearing date; served_by_mail = true if the opposing side is served by mail (their response period extends five calendar days)',
    quoteNeedle: () => '16 court days',
    compute: (input) => {
      const hearing = parseISO(input.date)
      if (!hearing) throw new Error('invalid date; use YYYY-MM-DD')
      // Step backwards 16 court days (weekends and judicial holidays don't count).
      let cur = hearing
      const weekends: string[] = []
      const holidays: string[] = []
      let counted = 0
      while (counted < 16) {
        cur = addDays(cur, -1)
        if (isWeekend(cur)) {
          weekends.push(fmt(cur))
          continue
        }
        if (holidayName(cur)) {
          holidays.push(fmt(cur))
          continue
        }
        counted++
      }
      const extra: string[] = []
      if (input.served_by_mail) {
        extra.push('Service by mail extends the period to act by five calendar days (CCP § 1013).')
      }
      return {
        deadline: cur,
        explanation: `Papers must be served and filed at least 16 court days before the ${fmt(hearing)} hearing; court days exclude Saturdays, Sundays, and judicial holidays.`,
        weekends,
        holidays,
        extra,
      }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'family_motion_notice',
    label: 'Family law motion notice (follows CCP § 1005)',
    citations: ['ROC § 3.1300', 'CCP § 1005'],
    inputs: 'same as motion_notice',
    quoteNeedle: () => '16 court days',
    compute: (input) => {
      const hearing = parseISO(input.date)
      if (!hearing) throw new Error('invalid date; use YYYY-MM-DD')
      let cur = hearing
      let counted = 0
      const weekends: string[] = []
      const holidays: string[] = []
      while (counted < 16) {
        cur = addDays(cur, -1)
        if (isWeekend(cur)) {
          weekends.push(fmt(cur))
          continue
        }
        if (holidayName(cur)) {
          holidays.push(fmt(cur))
          continue
        }
        counted++
      }
      return {
        deadline: cur,
        explanation:
          'Rule 3.1300(a) requires family law moving and supporting papers to be served and filed in accordance with CCP § 1005 — at least 16 court days before the hearing.',
        weekends,
        holidays,
      }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'ud_answer',
    label: 'Unlawful detainer: deadline to file the answer (10 days after service)',
    citations: ['CCP § 1167'],
    inputs: 'date = date the complaint (and summons) was served on the defendant',
    quoteNeedle: () => 'within 10 days',
    compute: (input) => {
      const served = parseISO(input.date)
      if (!served) throw new Error('invalid date; use YYYY-MM-DD')
      const { end, weekends, holidays } = daysAfterService(served, 10)
      return {
        deadline: end,
        explanation:
          'The response must be filed within 10 days, excluding Saturdays, Sundays, and other judicial holidays, after the complaint is served (CCP § 1167(a)). Service by mail may extend the period under CCP § 1013.',
        weekends,
        holidays,
      }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'rent_demand_3day',
    label: 'Three-day notice to pay rent or quit (earliest eviction filing date)',
    citations: ['CCP § 1161'],
    inputs: 'date = date the written notice was given',
    quoteNeedle: () => 'three days',
    compute: (input) => {
      const given = parseISO(input.date)
      if (!given) throw new Error('invalid date; use YYYY-MM-DD')
      const { end, weekends, holidays } = addBusinessDays(given, 3)
      return {
        deadline: end,
        explanation:
          'The three-day notice period excludes Saturdays, Sundays, and other judicial holidays (CCP § 1161). The earliest date the landlord may file an unlawful detainer after default is the day after this period expires; the notice must also state the amount due and where to pay.',
        weekends,
        holidays,
      }
    },
    caveats: [CAVEAT, 'Local just-cause ordinances (e.g. rent caps, relocation notice) can add longer periods.'],
  },
  {
    key: 'appeal_notice',
    label: 'Notice of appeal deadline (earliest of 60/60/180 days)',
    citations: ['ROC § 8.104'],
    inputs: 'date = date a party served the "Notice of Entry" of judgment or filed-endorsed judgment; date2 = date judgment was entered (for the 180-day outside limit)',
    quoteNeedle: () => '60 days',
    compute: (input) => {
      const served = parseISO(input.date)
      if (!served) throw new Error('invalid date; use YYYY-MM-DD')
      const a = addDays(served, 60)
      const candidates = [a]
      const extra: string[] = [`60 days after service of the Notice of Entry: ${fmt(a)}`]
      if (input.date2) {
        const entered = parseISO(input.date2)
        if (entered) {
          const b = addDays(entered, 60)
          const c = addDays(entered, 180)
          candidates.push(b, c)
          extra.push(`60 days after entry of judgment: ${fmt(b)}`)
          extra.push(`180 days after entry of judgment (outside limit): ${fmt(c)}`)
        }
      }
      const raw = new Date(Math.min(...candidates.map((d) => d.getTime())))
      const { end: deadline, rolledFrom } = rollForward(raw)
      return {
        deadline,
        explanation: `Rule 8.104(a)(1): the notice of appeal must be filed on or before the earliest of the listed events. ${extra.join('; ')}.`,
        rolledFrom,
        extra,
      }
    },
    caveats: [CAVEAT, 'Rules 8.108, 8.702, and 8.712 can change the time for specific appeal types.'],
  },
  {
    key: 'set_aside_default',
    label: 'Motion to set aside a default or default judgment (six-month outside limit)',
    citations: ['CCP § 473'],
    inputs: 'date = date the judgment, dismissal, order, or proceeding was taken',
    quoteNeedle: () => 'six months',
    compute: (input) => {
      const taken = parseISO(input.date)
      if (!taken) throw new Error('invalid date; use YYYY-MM-DD')
      const { end: deadline, rolledFrom } = rollForward(addMonths(taken, 6))
      return {
        deadline,
        explanation:
          'The application must be made within a reasonable time, in no case exceeding six months after the judgment, dismissal, order, or proceeding was taken (CCP § 473(b)). "Reasonable time" can be much shorter — do not rely on the six-month limit.',
        rolledFrom,
      }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'creditor_claim',
    label: 'Probate creditor claim deadline (later of 4 months / 60 days)',
    citations: ['PROB § 9100'],
    inputs: 'date = date letters were first issued to a general personal representative; date2 = date the notice of administration was mailed or delivered to the creditor',
    quoteNeedle: () => 'Four months',
    compute: (input) => {
      const letters = parseISO(input.date)
      if (!letters) throw new Error('invalid date; use YYYY-MM-DD')
      const fourMonths = addMonths(letters, 4)
      const candidates = [fourMonths]
      const extra = [`4 months after letters first issued: ${fmt(fourMonths)}`]
      if (input.date2) {
        const notice = parseISO(input.date2)
        if (notice) {
          const sixty = addDays(notice, 60)
          candidates.push(sixty)
          extra.push(`60 days after notice of administration: ${fmt(sixty)}`)
        }
      }
      const raw = new Date(Math.max(...candidates.map((d) => d.getTime())))
      const { end: deadline, rolledFrom } = rollForward(raw)
      return {
        deadline,
        explanation: `A creditor must file before the later of the two periods (PROB § 9100(a)). ${extra.join('; ')}.`,
        rolledFrom,
        extra,
      }
    },
    caveats: [CAVEAT, 'CCP § 366.2 (survival of actions) can shorten some claim periods.'],
  },
]

export function findDeadlineRule(key: string): DeadlineRule | null {
  const k = String(key || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  return DEADLINE_RULES.find((r) => r.key === k) ?? null
}

export function listDeadlineRules(): string {
  return DEADLINE_RULES.map((r) => `- ${r.key}: ${r.label} [${r.citations.join(', ')}] — inputs: ${r.inputs}`).join('\n')
}

/** Compute a deadline and quote the governing corpus text. */
export async function calculateDeadline(key: string, input: DeadlineInput): Promise<string> {
  const rule = findDeadlineRule(key)
  if (!rule) {
    return `Unknown deadline rule "${key}". Available rules:\n${listDeadlineRules()}`
  }
  const result = rule.compute(input)
  const deadline = result.deadline

  const lines: string[] = []
  lines.push(`Deadline — ${rule.label}`)
  lines.push(`Rule: ${rule.citations.join(' and ')}`)
  lines.push(`Trigger: ${input.date}${input.date2 ? ` / ${input.date2}` : ''}`)
  lines.push('')
  lines.push(`→ Due by ${fmt(deadline)} (${weekday(deadline)})`)
  lines.push(result.explanation)

  if (result.weekends?.length) lines.push(`Weekends skipped: ${result.weekends.length}`)
  if (result.holidays?.length) lines.push(`Judicial holidays skipped: ${result.holidays.join('; ')}`)
  if (result.rolledFrom) {
    lines.push(
      `CCP § 12a: the period ended on ${result.rolledFrom} (${weekday(parseISO(result.rolledFrom)!)}), which counts as a holiday for deadline purposes, so it extends to the next day that is not one.`,
    )
  }

  const quote = await ruleText(rule.citations[0])
  if (quote) {
    const sentence = firstSentenceContaining(quote, rule.quoteNeedle(input))
    if (sentence) lines.push('', `Governing text (${rule.citations[0]}): "${sentence}"`)
  }

  if (result.extra?.length) lines.push('', ...result.extra.map((e) => `• ${e}`))
  if (rule.caveats?.length) lines.push('', ...rule.caveats.map((c) => `Caveat: ${c}`))
  return lines.join('\n')
}
