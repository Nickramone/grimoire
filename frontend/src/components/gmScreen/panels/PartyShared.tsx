import { useTranslation } from 'react-i18next'
import type { PartyOverview } from '../types'

type Row = Record<string, unknown>

const muted = { margin: 0, fontSize: 12, color: 'var(--text-muted)' } as const

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

/**
 * What the party holds in common, under its cards (Nickramone fork): the
 * shared values a sheet reads with `from_campaign: party:<key>` - the purse -
 * who changed them last and how, and each shared list - every magic item the
 * active characters carry, by name, with its owner.
 *
 * Read-only here: the values are changed from any sheet at the table.
 */
export default function PartyShared({ shared }: { shared: PartyOverview['party'] }) {
  const { t } = useTranslation()
  if (!shared) return null
  const values = shared.values || []
  const log = shared.log || []
  const lists = Object.entries(shared.lists || {})
  if (!values.length && !lists.length) return null

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {values.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <strong style={{ fontSize: 13 }}>{t('gmScreen.party.shared')}</strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {values.map((value) => (
              <span key={value.key}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{value.label}</span>{' '}
                <strong>{text(value.value)}</strong>
              </span>
            ))}
          </div>
          {shared.edited && (
            <p style={muted}>{t('gmScreen.party.sharedEdited', { who: shared.edited })}</p>
          )}
          {log.length > 0 && (
            <details>
              <summary style={{ fontSize: 12, cursor: 'pointer' }}>
                {t('gmScreen.party.sharedHistory')}
              </summary>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12 }}>
                {log.map((change, index) => (
                  <li key={`${change.at}-${index}`}>
                    {change.at} · {change.user} · {change.label} {text(change.before ?? '-')} →{' '}
                    {text(change.after)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {lists.map(([field, rows]) => (
        <div key={field} style={{ display: 'grid', gap: 4 }}>
          <strong style={{ fontSize: 13 }}>
            {field === 'magic_items'
              ? t('gmScreen.party.sharedMagicItems')
              : t('gmScreen.party.sharedList', { name: field })}
          </strong>
          {!rows.length && <p style={muted}>{t('gmScreen.party.sharedListEmpty')}</p>}
          {(rows as Row[]).map((row, index) => (
            <details key={`${text(row.character_id)}-${text(row.name)}-${index}`}>
              <summary style={{ fontSize: 13, cursor: 'pointer' }}>
                {text(row.name)}{' '}
                <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  · {text(row.owner)}
                  {row.attuned ? ` · ${t('gmScreen.party.attuned')}` : ''}
                </span>
              </summary>
              {text(row.description) && (
                <p style={{ ...muted, whiteSpace: 'pre-wrap', marginTop: 4 }}>
                  {text(row.description)}
                </p>
              )}
            </details>
          ))}
        </div>
      ))}
    </div>
  )
}
