// The imported statute history can contain multiple enacted versions of the
// same section. Do not equate an enactment date with an operative date.
export type VersionState = 'operative-in-snapshot' | 'not-yet-operative' | 'expired-in-snapshot' | 'date-unknown'
type RecordVersion = { history?: unknown; extra?: unknown; text?: unknown }

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December'
const DATE = '(' + MONTHS + ')\\s+(\\d{1,2}),\\s+(\\d{4})'
function dateAfter(text: string, prefix: string): string | undefined {
  const match = text.match(new RegExp(prefix + '\\s+' + DATE, 'i'))
  if (!match) return undefined
  const month = MONTHS.toLowerCase().split('|').indexOf(match[1].toLowerCase()) + 1
  return match[3] + '-' + String(month).padStart(2, '0') + '-' + match[2].padStart(2, '0')
}

export function statuteVersion(record: RecordVersion, asOf = new Date().toISOString().slice(0, 10)) {
  const history = String(record.history || '')
  const text = String(record.text || '')
  const operative = dateAfter(history, 'Operative') ?? dateAfter(text, 'shall become operative on')
  const effective = dateAfter(history, 'Effective')
  const expiry = dateAfter(history, 'Repealed as of') ?? dateAfter(text, 'remain in effect only until')
  const start = operative ?? effective
  const markedRepealed = !!record.extra && typeof record.extra === 'object' &&
    ['true', 'True', true].includes((record.extra as Record<string, unknown>).repealed as string | boolean)
  let state: VersionState = 'date-unknown'
  if (expiry && expiry <= asOf) state = 'expired-in-snapshot'
  else if (start && start > asOf) state = 'not-yet-operative'
  else if (markedRepealed && !expiry) state = 'date-unknown'
  else if (start) state = 'operative-in-snapshot'
  return { state, asOf, operative, effective, expiry }
}

export function versionRank(record: RecordVersion, asOf?: string): number {
  const state = statuteVersion(record, asOf).state
  return state === 'operative-in-snapshot' ? 0 : state === 'date-unknown' ? 1 : 2
}

export function versionNote(record: RecordVersion, asOf?: string): string {
  const v = statuteVersion(record, asOf)
  return `Version status from record history as of ${v.asOf}: ${v.state}` +
    (v.operative ? `; operative ${v.operative}` : '') +
    (v.effective ? `; effective ${v.effective}` : '') +
    (v.expiry ? `; repeal ${v.expiry}` : '') +
    '. Check the official current text and applicability to the event date.'
}
