import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LuX } from 'react-icons/lu'
import { campaigns, type Schema } from '../../api'
import useDialogFocus from '../../hooks/useDialogFocus'
import { backdrop, panel, closeBtn, scrollArea, goldBtn, ghostBtn } from './wikiTemplateStyles'

type Sources = Schema<'CampaignSourcesOut'>

/** The ticked books, by group: what the dialog edits and saves. */
type Lists = Record<string, Set<string>>

function ticked(sources: Sources): Lists {
  const lists: Lists = {}
  for (const sheet of sources.sheets) {
    for (const group of sheet.groups) {
      const own = (lists[group.key] ||= new Set())
      for (const source of group.sources) if (source.allowed) own.add(source.code)
    }
  }
  return lists
}

const heading = {
  fontSize: 11,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.06em',
  color: 'var(--text-muted)',
  fontWeight: 600,
}

const linkBtn = {
  background: 'none',
  border: 'none',
  padding: 0,
  cursor: 'pointer',
  color: 'var(--text-muted)',
  fontSize: 11,
  textDecoration: 'underline',
}

/**
 * The GM ticks the books the table's characters build from, one list per kind
 * of entry, among the books the catalog holds (Nickramone fork). A book left
 * unticked is not offered when a character at the table picks; one imported
 * later stays out until it is ticked here. The campaign's own rulesets are
 * always in. "Admit every book" drops the lists altogether.
 */
export default function CampaignSourcesDialog({
  campaignId,
  sources,
  onSaved,
  onClose,
}: {
  campaignId: string
  sources: Sources
  onSaved: (next: Sources) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(dialogRef, { onClose })
  const [lists, setLists] = useState<Lists>(() => ticked(sources))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggle = (key: string, code: string) =>
    setLists((current) => {
      const own = new Set(current[key] || [])
      if (own.has(code)) own.delete(code)
      else own.add(code)
      return { ...current, [key]: own }
    })
  const setAll = (key: string, codes: string[]) =>
    setLists((current) => ({ ...current, [key]: new Set(codes) }))

  const save = async (next: Record<string, string[]> | null) => {
    setSaving(true)
    setError('')
    try {
      onSaved(await campaigns.setSources(campaignId, next))
      onClose()
    } catch {
      setError(t('campaignDetail.sources.saveFailed'))
    } finally {
      setSaving(false)
    }
  }
  const saveLists = () =>
    save(Object.fromEntries(Object.entries(lists).map(([key, codes]) => [key, [...codes].sort()])))

  const many = sources.sheets.length > 1

  return (
    <div style={backdrop} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="campaign-sources-title"
        style={panel}
      >
        <button onClick={onClose} aria-label={t('common.close')} style={closeBtn}>
          <LuX size={18} />
        </button>
        <h2
          id="campaign-sources-title"
          style={{ fontSize: 16, fontWeight: 600, margin: '0 0 6px', flexShrink: 0 }}
        >
          {t('campaignDetail.sources.title')}
        </h2>
        <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '0 0 12px', flexShrink: 0 }}>
          {t('campaignDetail.sources.hint')}
        </p>

        <div style={scrollArea}>
          {sources.sheets.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-dim)' }}>
              {t('campaignDetail.sources.none')}
            </p>
          ) : null}
          {sources.sheets.map((sheet) => (
            <section key={sheet.schema_id} style={{ marginBottom: 16 }}>
              {many ? (
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>{sheet.name}</h3>
              ) : null}
              {sheet.groups.map((group) => {
                const own = lists[group.key] || new Set<string>()
                const codes = group.sources.map((source) => source.code)
                return (
                  <fieldset
                    key={group.key}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '8px 12px 10px',
                      margin: '0 0 10px',
                    }}
                  >
                    <legend style={{ ...heading, padding: '0 4px' }}>
                      {group.label}{' '}
                      <span style={{ fontWeight: 400, textTransform: 'none' }}>
                        ({own.size}/{codes.length})
                      </span>
                    </legend>
                    <div style={{ display: 'flex', gap: 10, marginBottom: 6 }}>
                      <button
                        type="button"
                        style={linkBtn}
                        onClick={() => setAll(group.key, codes)}
                      >
                        {t('campaignDetail.sources.all')}
                      </button>
                      <button type="button" style={linkBtn} onClick={() => setAll(group.key, [])}>
                        {t('campaignDetail.sources.clear')}
                      </button>
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
                        gap: '4px 12px',
                      }}
                    >
                      {group.sources.map((source) => (
                        <label
                          key={source.code}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 13,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={own.has(source.code)}
                            onChange={() => toggle(group.key, source.code)}
                          />
                          <span>{source.code || t('campaignDetail.sources.noSource')}</span>
                          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                            {source.count}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )
              })}
            </section>
          ))}
        </div>

        {error ? (
          <p role="alert" style={{ color: 'var(--danger)', fontSize: 12, margin: '8px 0 0' }}>
            {error}
          </p>
        ) : null}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: 8,
            marginTop: 14,
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            style={ghostBtn}
            disabled={saving || !sources.restricted}
            onClick={() => void save(null)}
          >
            {t('campaignDetail.sources.admitAll')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={ghostBtn} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={goldBtn}
              disabled={saving || sources.sheets.length === 0}
              onClick={() => void saveLists()}
            >
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
