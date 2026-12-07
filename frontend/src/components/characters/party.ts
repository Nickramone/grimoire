// The party's shared values on a sheet (Nickramone fork).
//
// A field with `from_campaign: party:<key>` shows a number the whole table
// shares - the purse nobody has split yet. Anyone at the table edits it; the
// server writes it to the campaign, unless it changed since this sheet read it.

type Values = Record<string, unknown>
type Fields = Record<string, { from_campaign?: unknown } | undefined>

/** A field the party shares (`from_campaign: party:<key>`). */
export function isPartyValue(source: unknown): boolean {
  return typeof source === 'string' && source.startsWith('party:')
}

/** The names of the sheet's fields the campaign decides, shared ones included. */
export function campaignFields(fields: Fields | undefined): string[] {
  return Object.entries(fields || {})
    .filter(([, definition]) => Boolean(definition?.from_campaign))
    .map(([name]) => name)
}

/** The names of the sheet's shared party values. */
export function partyFields(fields: Fields | undefined): string[] {
  return Object.entries(fields || {})
    .filter(([, definition]) => isPartyValue(definition?.from_campaign))
    .map(([name]) => name)
}

/** What `data` holds for `names`, as a fresh object. */
export function pick(data: Values | undefined | null, names: string[]): Values {
  const out: Values = {}
  for (const name of names) if (data && name in data) out[name] = data[name]
  return out
}
