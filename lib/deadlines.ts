// Conditional calendar calculations for selected California civil procedures.
// The statewide closure tables were checked against the Judicial Branch's
// published 2026/2027 schedules on 2027-01-01. Other years fail closed.
import { loadDataset, type CorpusRecord } from './corpus-search.ts'

// ---------------------------------------------------------------- date utils

const DAY = 86_400_000

function parseISO(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim())
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return Number.isNaN(d.getTime()) || fmt(d) !== iso.trim() ? null : d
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

// Sources: https://courts.ca.gov/about/court-holidays and Rule 1.11.
// 2027-12-31 is the observed 2028 New Year's holiday, confirmed by
// https://sf.courts.ca.gov/general-information/holiday-schedule/2027-holiday-schedule.
const HOLIDAY_DATES: Record<number, Record<string, string>> = {
  2026: {
    '01-01': "New Year's Day", '01-19': 'Martin Luther King Jr. Day', '02-12': "Lincoln's Birthday",
    '02-16': "Presidents' Day", '03-31': 'Farmworkers Day', '05-25': 'Memorial Day',
    '06-19': 'Juneteenth', '07-03': 'Independence Day (observed)', '09-07': 'Labor Day',
    '09-25': 'Native American Day', '11-11': 'Veterans Day', '11-26': 'Thanksgiving',
    '11-27': 'Day after Thanksgiving', '12-25': 'Christmas',
  },
  2027: {
    '01-01': "New Year's Day", '01-18': 'Martin Luther King Jr. Day', '02-12': "Lincoln's Birthday",
    '02-15': "Washington's Birthday", '04-09': 'Farmworkers Day', '05-31': 'Memorial Day',
    '06-18': 'Juneteenth (observed)', '07-05': 'Independence Day (observed)', '09-06': 'Labor Day',
    '09-24': 'Native American Day', '11-11': 'Veterans Day', '11-25': 'Thanksgiving',
    '11-26': 'Day after Thanksgiving', '12-24': 'Christmas (observed)', '12-31': "2028 New Year's Day (observed)",
  },
}

export function judicialHolidays(year: number): Map<string, string> {
  const dates = HOLIDAY_DATES[year]
  if (!dates) throw new Error('The published statewide court holiday calendar for this year has not been verified. Check courts.ca.gov/about/court-holidays.')
  return new Map(Object.entries(dates).map(([date, name]) => [`${year}-${date}`, name]))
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
        return c === (code === 'ROC' ? `Cal. Rules of Court, rule ${num}` : `${code} § ${num}`)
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
  /** Confirmed case category, service facts, and ordinary rule applicability. */
  case_type?: 'unlimited_civil' | 'limited_civil'
  entry_date?: string
  clerk_service_date?: string | null
  party_service_date?: string | null
  no_special_extension?: boolean
  service_method?: 'personal' | 'address_confidentiality' | 'mail_california' | 'mail_us' | 'mail_international' | 'overnight' | 'electronic'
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
    citations?: string[]
  }
  caveats?: string[]
}

const CAVEAT =
  'Conditional calculation under the stated rule and confirmed facts, not a case-specific filing guarantee. Confirm the current rule, court calendar, service completion, local rules, emergency closures and any order changing time. Official statewide calendar: https://courts.ca.gov/about/court-holidays.'

export const DEADLINE_RULES: DeadlineRule[] = [
  {
    key: 'motion_notice',
    label: 'Last day to serve and file motion papers for a hearing (16 court days)',
    citations: ['CCP § 1005'],
    inputs: 'date = hearing date; service_method = personal, mail_california, mail_us, address_confidentiality, mail_international, overnight or electronic; confirm no court order or special rule changes time',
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
      const method = input.service_method
      if (input.served_by_mail && !method) throw new Error('Specify the notice service method and mailing location; CCP 1005(b) has different extensions.')
      if (method === 'electronic') throw new Error('Electronic service must be evaluated under current CCP 1010.6 and the applicable rules; this calculator does not determine that deadline.')
      const days = method === 'mail_california' ? 5 : method === 'mail_us' ? 10 : method === 'mail_international' ? 20 : method === 'address_confidentiality' ? 12 : method === 'overnight' ? 2 : 0
      const filing = cur
      if (days) {
        cur = addDays(cur, -days)
        while (isWeekend(cur) || holidayName(cur)) cur = addDays(cur, -1)
        extra.push(`Base filing date: ${fmt(filing)}. Notice service date: ${fmt(cur)} (${days} additional calendar days under CCP 1005(b), with non-court-day adjustment).`)
      } else if (!method) {
        extra.push('Base filing/ personal-service calculation only; verify service method before relying on it.')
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
      const base = DEADLINE_RULES.find(r => r.key === 'motion_notice')!.compute(input)
      return { ...base, explanation: 'Ordinary moving papers under Rule 3.1300 and CCP 1005(b); family-law-specific rules or orders may change time. ' + base.explanation }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'ud_answer',
    label: 'Unlawful detainer: response period after completed service',
    citations: ['CCP § 1167'],
    inputs: 'date = legally completed service date; service_method = personal (ordinary service completed) or address_confidentiality (CCP 1167(b)); do not infer service completion',
    quoteNeedle: () => 'within 10 days',
    compute: (input) => {
      const served = parseISO(input.date)
      if (!served) throw new Error('invalid date; use YYYY-MM-DD')
      if (input.service_method !== 'personal' && input.service_method !== 'address_confidentiality') {
        throw new Error('Confirm ordinary completed service or completed service through the Secretary of State address confidentiality program.')
      }
      const days = input.service_method === 'address_confidentiality' ? 15 : 10
      const { end, weekends, holidays } = daysAfterService(served, days)
      return {
        deadline: end,
        explanation:
          `CCP 1167(a) sets 10 court days after completed service; subdivision (b) adds five court days for qualifying address confidentiality program service. Calculation: ${days} court days.`,
        weekends,
        holidays,
      }
    },
    caveats: [CAVEAT],
  },
  {
    key: 'rent_demand_3day',
    label: 'Three-day notice to pay rent or quit (notice expiration, not filing date)',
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
          'The three-day notice period excludes Saturdays, Sundays, and other judicial holidays (CCP § 1161). This is the expiration of the notice period, not a determination of eligibility to file. Filing depends on valid notice, service, default and applicable local and state restrictions.',
        weekends,
        holidays,
      }
    },
    caveats: [CAVEAT, 'Local just-cause ordinances (e.g. rent caps, relocation notice) can add longer periods.'],
  },
  {
    key: 'appeal_notice',
    label: 'Ordinary civil appeal: conditional notice deadline',
    citations: ['ROC § 8.104', 'ROC § 8.822'],
    inputs: 'case_type = unlimited_civil or limited_civil; entry_date = legally defined entry date; clerk_service_date and party_service_date = qualifying service dates or explicit null if confirmed absent; no_special_extension = true only if no exception, extension, or specialized appeal rule applies',
    quoteNeedle: () => 'Normal time',
    compute: (input) => {
      if (input.case_type !== 'unlimited_civil' && input.case_type !== 'limited_civil') {
        throw new Error('Confirm whether this is an ordinary unlimited or limited civil appeal; other appeal types have different rules.')
      }
      if (input.no_special_extension !== true) throw new Error('Confirm whether an extension, special statute, postjudgment motion, or other appeal rule applies before calculating.')
      const entered = parseISO(input.entry_date || '')
      if (!entered) throw new Error('Provide the legally defined judgment/order entry date.')
      if (input.clerk_service_date === undefined || input.party_service_date === undefined) {
        throw new Error('Confirm both qualifying service triggers separately (use null only for confirmed absence). Unknown service is not the same as no service.')
      }
      const short = input.case_type === 'limited_civil' ? 30 : 60
      const long = input.case_type === 'limited_civil' ? 90 : 180
      const citation = input.case_type === 'limited_civil' ? 'ROC § 8.822' : 'ROC § 8.104'
      const candidates = [addDays(entered, long)]
      const extra = [`${long} calendar days from entry: ${fmt(candidates[0])}`]
      for (const [who, date] of [['clerk', input.clerk_service_date], ['party', input.party_service_date]] as const) {
        if (date === null) continue
        const served = parseISO(date)
        if (!served || served < entered) throw new Error('Qualifying service date is invalid or precedes entry; verify the documents.')
        const due = addDays(served, short)
        candidates.push(due)
        extra.push(`${short} calendar days from qualifying ${who} service: ${fmt(due)}`)
      }
      const raw = new Date(Math.min(...candidates.map(d => d.getTime())))
      const { end: deadline, rolledFrom } = rollForward(raw)
      return { deadline, rolledFrom, extra, citations: [citation],
        explanation: `${citation}: the earliest applicable trigger controls. Service extensions are not added to this ordinary appeal period.` }
    },
    caveats: [CAVEAT, 'Review Rules 8.108 or 8.823 (as applicable) and other specialized appeal rules before relying on the calculation.'],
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
  let result: ReturnType<DeadlineRule['compute']>
  try {
    result = rule.compute(input)
    judicialHolidays(result.deadline.getUTCFullYear())
  } catch (error) {
    return 'Deadline calculation withheld: ' + (error instanceof Error ? error.message : 'Required facts are missing.')
  }
  const citations = result.citations ?? rule.citations
  const deadline = result.deadline

  const lines: string[] = []
  lines.push(`Deadline — ${rule.label}`)
  lines.push(`Rule: ${citations.join(' and ')}`)
  lines.push(`Trigger: ${input.entry_date || input.date}${input.date2 ? ` / ${input.date2}` : ''}`)
  lines.push('')
  lines.push(`→ Conditional date: ${fmt(deadline)} (${weekday(deadline)})`)
  lines.push(result.explanation)

  if (result.weekends?.length) lines.push(`Weekends skipped: ${result.weekends.length}`)
  if (result.holidays?.length) lines.push(`Judicial holidays skipped: ${result.holidays.join('; ')}`)
  if (result.rolledFrom) {
    lines.push(
      `CCP § 12a: the period ended on ${result.rolledFrom} (${weekday(parseISO(result.rolledFrom)!)}), which counts as a holiday for deadline purposes, so it extends to the next day that is not one.`,
    )
  }

  const quote = await ruleText(citations[0])
  if (quote) {
    const sentence = firstSentenceContaining(quote, rule.quoteNeedle(input))
    if (sentence) lines.push('', `Bundled rule excerpt (${citations[0]}): "${sentence}"`)
  }

  const official = citations.map(c => {
    const m = c.match(/^ROC § (\d+)\.(\d+)$/)
    if (m) return `https://courts.ca.gov/cms/rules/index/${m[1] === '8' ? 'eight' : 'three'}/rule${m[1]}_${m[2]}`
    const sc = c.match(/^([A-Z]+) § ([\d.]+)$/)
    return sc ? `https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=${sc[1]}&sectionNum=${sc[2]}.` : ''
  }).filter(Boolean)
  for (const url of official) lines.push(`Source: ${url}`)
  if (result.extra?.length) lines.push('', ...result.extra.map((e) => `• ${e}`))
  if (rule.caveats?.length) lines.push('', ...rule.caveats.map((c) => `Caveat: ${c}`))
  return lines.join('\n')
}
