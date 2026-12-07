import EntryMarkdown from './EntryMarkdown'
import FieldRenderer from './FieldRenderer'
import type { FieldDefinition } from './FieldRenderer'
import { isMarkdownField } from './markdownField'

/** A content type as a schema declares it: its fields and how an entry reads. */
export interface ContentTypeDefinition {
  label?: string
  label_plural?: string
  identity_field?: string
  compact_display?: string
  filter_depends?: Record<string, string>
  fields?: Record<string, FieldDefinition>
  [key: string]: unknown
}

/** A content_ref/content_list field's definition - the keys those fields read. */
export interface ContentFieldDefinition extends FieldDefinition {
  allow_freeform?: boolean
  per_entry_fields?: Record<string, FieldDefinition>
  // Values worked out for each row, read as `row.<name>`: name -> formula.
  row_computed?: Record<string, string | { formula: string }>
  display_columns?: (string | { key: string; label?: string })[]
  // Fixed browser filters: a value, or a list of values any of which matches.
  filter?: Record<string, unknown>
  // Browser filters worked out from the character: field -> formula.
  filter_from?: Record<string, string>
  // Browser filters it opens on, worked out from the character; the player may clear them.
  filter_default_from?: Record<string, string>
  // A note beside each entry's name in the browser, reading it as `entry`.
  entry_note?: string
}

export interface ContentEntryDetailProps {
  // A catalog entry, or anything carrying an entry's values under `data`.
  entry: { data?: Record<string, unknown> }
  typeDefinition: ContentTypeDefinition
  // Leave out fields the entry has no value for. A compendium entry is read,
  // not filled in, and a stat block's dozen empty resistances are noise. The
  // Nickramone fork always leaves them out, so this changes nothing there.
  hideEmpty?: boolean
}

/**
 * One entry, rendered read-only through the same FieldRenderer the sheet uses.
 *
 * Deliberately not a second renderer: a content type is a field schema applied
 * to catalog entries, so the component that draws a character's fields draws an
 * entry's too.
 */
function isBlank(value: unknown, type?: string): boolean {
  return (
    // An unticked checkbox says the entry lacks the property (a shield is not
    // Finesse): the detail lists what an entry has, as a dash would add nothing.
    (type === 'checkbox' && value !== true) ||
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  )
}

export default function ContentEntryDetail({ entry, typeDefinition }: ContentEntryDetailProps) {
  const fields = typeDefinition.fields || {}
  const identity = typeDefinition.identity_field || 'name'

  return (
    <div
      style={{
        margin: '6px 0 0',
        padding: 12,
        border: '1px solid var(--border)',
        borderRadius: 8,
        background: 'var(--bg-deep)',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
        gap: 10,
      }}
    >
      {Object.entries(fields)
        // The name is already the row's heading; repeating it wastes a cell.
        // A field a schema marks `visible_if: "false"` is bookkeeping for the
        // sheet's formulas, and an empty value or an unticked
        // checkbox only adds a dash.
        .filter(
          ([name, definition]) =>
            name !== identity &&
            (definition as { visible_if?: unknown }).visible_if !== 'false' &&
            !isBlank(entry.data?.[name], definition.type)
        )
        .map(([name, definition]) => (
          <div
            key={name}
            // A text area spans the row and keeps its paragraphs. Markdown makes
            // its own, and would show the line breaks between them twice.
            style={
              definition.type === 'textarea'
                ? {
                    gridColumn: '1 / -1',
                    whiteSpace: isMarkdownField(definition) ? undefined : 'pre-wrap',
                  }
                : undefined
            }
          >
            {definition.type === 'textarea' && typeof entry.data?.[name] === 'string' ? (
              // Long text reads as Markdown (tables, lists, images) rather than
              // a read-only textarea showing the raw markup.
              <EntryMarkdown label={definition.label || name} body={entry.data[name] as string} />
            ) : (
              <FieldRenderer
                name={name}
                definition={definition}
                value={entry.data?.[name]}
                readOnly
              />
            )}
          </div>
        ))}
    </div>
  )
}
