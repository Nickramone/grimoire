import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { LuSearch, LuX, LuCheck, LuPlus } from 'react-icons/lu'
import { content as contentApi } from '../../api'
import { useCharacterMedia } from './characterMedia'
import type { Schema } from '../../api'
import Spinner from '../Spinner'
import ContentEntryDetail from './ContentEntryDetail'
import type { ContentTypeDefinition } from './ContentEntryDetail'
import { goldBtn, ghostBtn, iconBtn, fieldInput, fieldLabel, card } from './characterStyles'

type CatalogEntry = Schema<'CatalogEntry'>
type Facets = NonNullable<Schema<'CatalogResponse'>['filters_available']>

/**
 * A content_ref/content_list value: a reference to a catalog entry (`_ref`,
 * `_source`) or a freeform `_inline` entry, plus the character's own `_per`
 * notes on it.
 */
export interface ContentRefValue {
  _ref?: string
  _source?: string
  _inline?: boolean
  _per?: Record<string, unknown>
  name?: string
  [key: string]: unknown
}

export interface ContentBrowserProps {
  schemaId: string
  contentType: string
  typeDefinition?: ContentTypeDefinition
  multiple?: boolean
  chosen?: (ContentRefValue | null | undefined)[]
  // The field's own `filter`: always applied, and its fields offer no facet,
  // so a base weapon is picked from the weapons and nothing else.
  fixedFilters?: Record<string, unknown>
  // The field's `filter_default_from`: the facets the browser opens on, which
  // the player may set back to any (a spell list opening on the character's
  // classes). A key with several values matches any of them.
  defaultFilters?: Record<string, string[]>
  // The field's `entry_note`: a note beside each entry's name (a weapon's mastery).
  entryNote?: (entry: Record<string, unknown>) => string
  // The reference to store, and the picked entry's own properties.
  onChoose?: (ref: { _ref: string; _source: string }, entry: Record<string, unknown>) => void
  onClose?: () => void
}

/**
 * The catalog picker: search, filter, and choose entries for a sheet.
 *
 * Opened by `content_ref` (pick one) and `content_list` (pick many), and the
 * same component serves both — `multiple` only changes whether choosing an
 * entry closes the dialog or accumulates.
 *
 * Search and filtering happen server-side. The catalog may hold thousands of
 * entries, so paging through them in the browser would mean shipping the whole
 * 5e spell list to render a picker.
 */
export default function ContentBrowser({
  schemaId,
  contentType,
  typeDefinition = {},
  multiple = false,
  chosen = [],
  fixedFilters,
  defaultFilters,
  entryNote,
  onChoose,
  onClose,
}: ContentBrowserProps) {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<CatalogEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [facets, setFacets] = useState<Facets>({})
  const [filters, setFilters] = useState<Record<string, string | string[]>>(() =>
    Object.fromEntries(
      Object.entries(defaultFilters || {}).map(([field, values]) => [
        field,
        values.length === 1 ? values[0] : values,
      ])
    )
  )
  // The presets as first worked out, so the facet can offer them back once cleared.
  const [presets] = useState<Record<string, string[]>>(() => ({ ...(defaultFilters || {}) }))
  const [withoutParent, setWithoutParent] = useState<Record<string, boolean>>({})
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState<CatalogEntry | null>(null)

  const noteOf = (entry: CatalogEntry) =>
    entryNote ? entryNote({ ...(entry.data || {}), name: entry.name }) : ''
  const requestId = useRef(0)

  const searchRef = useRef<HTMLInputElement>(null)
  // Serialised, so a definition rebuilt on every render does not reload.
  const fixedKey = JSON.stringify(fixedFilters || {})

  // Browsing for a character offers what its sheet reads: its campaign's
  // rulesets, and a house-rule rewrite in place of the original.
  const characterId = useCharacterMedia()?.character.id
  const load = useCallback(async () => {
    const current = ++requestId.current
    setLoading(true)
    try {
      const result = await contentApi.browse(schemaId, contentType, {
        search,
        page,
        character_id: characterId || undefined,
        filters: { ...filters, ...(JSON.parse(fixedKey) as Record<string, unknown>) },
      })
      if (current !== requestId.current) return
      setEntries(result.entries || [])
      setTotal(result.total || 0)
      // The server narrows each facet by the other filters, so they are taken
      // as they come; the fixed filters are not the player's to change.
      const fixed = JSON.parse(fixedKey) as Record<string, unknown>
      setFacets(
        Object.fromEntries(
          Object.entries(result.filters_available || {}).filter(([field]) => !(field in fixed))
        ) as Facets
      )
      setWithoutParent(result.filters_without_parent || {})
      setError('')
    } catch (e) {
      if (current !== requestId.current) return
      setError((e as Error).message || t('characters.catalogFailed'))
    } finally {
      if (current === requestId.current) setLoading(false)
    }
  }, [schemaId, contentType, search, page, filters, fixedKey, characterId, t])

  useEffect(() => {
    void load()
    return () => {
      requestId.current += 1
    }
  }, [load])

  // Close on Escape, the way every other dialog in the app does.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    searchRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const chosenIds = new Set(chosen.map((item) => item?._ref).filter(Boolean))
  const dependencies = typeDefinition.filter_depends || {}
  const pageSize = 50
  const pages = Math.max(1, Math.ceil(total / pageSize))

  const choose = (entry: CatalogEntry) => {
    // The entry's own properties ride along beside the reference, so a pick
    // with `on_pick` rules can act on it straight away rather than waiting for
    // the sheet to resolve it.
    onChoose?.(
      { _ref: entry.entry_id, _source: entry.source },
      { ...(entry.data || {}), name: entry.name }
    )
    if (!multiple) onClose?.()
  }

  // A preset of several values shows in its facet as one choice, named by all of them.
  const presetLabel = (field: string) =>
    (presets[field] || []).length > 1 ? presets[field].join(', ') : ''

  const setFilter = (field: string, value: string) => {
    setPage(1)
    setFilters((prev) => {
      const next = { ...prev }
      if (value !== prev[field]) {
        for (const [child, parent] of Object.entries(dependencies)) {
          if (parent === field) delete next[child]
        }
      }
      if (!value) delete next[field]
      else if (value === presetLabel(field)) next[field] = presets[field]
      else next[field] = value
      return next
    })
  }

  const label = typeDefinition.label_plural || typeDefinition.label || contentType

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('characters.browseLabel', { label })}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--scrim-strong)',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.()
      }}
    >
      <div
        style={{
          background: 'var(--bg-panel)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          width: '100%',
          maxWidth: 900,
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16, flex: 1 }}>{label}</h2>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {t('characters.entryCount', { count: total })}
          </span>
          <button onClick={onClose} aria-label={t('common.close')} style={iconBtn}>
            <LuX size={18} />
          </button>
        </header>

        <div style={{ display: 'flex', gap: 8, padding: '12px 20px', alignItems: 'center' }}>
          <LuSearch size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <input
            ref={searchRef}
            value={search}
            onChange={(event) => {
              setPage(1)
              setSearch(event.target.value)
            }}
            placeholder={t('characters.searchCatalog')}
            aria-label={t('characters.searchCatalog')}
            style={{ ...fieldInput, flex: 1 }}
          />
        </div>

        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          {Object.keys(facets).length ? (
            <aside
              aria-label={t('characters.filters')}
              style={{
                width: 190,
                flexShrink: 0,
                borderRight: '1px solid var(--border)',
                padding: '0 12px 12px',
                overflowY: 'auto',
              }}
            >
              {Object.entries(facets).map(([field, options]) => (
                <div key={field} style={{ marginBottom: 14 }}>
                  <label htmlFor={`facet-${field}`} style={fieldLabel}>
                    {typeDefinition.fields?.[field]?.label || field}
                  </label>
                  <select
                    id={`facet-${field}`}
                    disabled={Boolean(
                      dependencies[field] &&
                      facets[dependencies[field]]?.length &&
                      !filters[dependencies[field]] &&
                      !withoutParent[field]
                    )}
                    value={
                      Array.isArray(filters[field])
                        ? (filters[field] as string[]).join(', ')
                        : String(
                            options.find(
                              (option) =>
                                String(option.value).trim().toLowerCase() ===
                                String(filters[field] || '')
                                  .trim()
                                  .toLowerCase()
                            )?.value ??
                              filters[field] ??
                              ''
                          )
                    }
                    onChange={(event) => setFilter(field, event.target.value)}
                    style={fieldInput}
                  >
                    <option value="">{t('characters.filterAny')}</option>
                    {presetLabel(field) ? (
                      <option value={presetLabel(field)}>{presetLabel(field)}</option>
                    ) : null}
                    {options.map((option) => {
                      // A facet is a column of scalar values.
                      const value = option.value as string | number
                      return (
                        <option key={value} value={value}>
                          {value} ({option.count})
                        </option>
                      )
                    })}
                  </select>
                </div>
              ))}
            </aside>
          ) : null}

          <div style={{ flex: 1, overflowY: 'auto', padding: '0 20px 12px', minWidth: 0 }}>
            {error ? (
              <p role="alert" style={{ color: 'var(--danger)' }}>
                {error}
              </p>
            ) : loading ? (
              <Spinner />
            ) : entries.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>{t('characters.noEntries')}</p>
            ) : (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
                {entries.map((entry) => {
                  const picked = chosenIds.has(entry.entry_id)
                  return (
                    <li key={`${entry.source}:${entry.entry_id}`}>
                      <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <button
                          onClick={() =>
                            setDetail(detail?.entry_id === entry.entry_id ? null : entry)
                          }
                          style={{
                            flex: 1,
                            textAlign: 'left',
                            background: 'none',
                            border: 'none',
                            color: 'var(--text)',
                            cursor: 'pointer',
                            font: 'inherit',
                            minWidth: 0,
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>
                            {entry.name}
                            {noteOf(entry) ? (
                              <span
                                style={{
                                  marginLeft: 6,
                                  fontSize: 12,
                                  fontWeight: 400,
                                  color: 'var(--text-muted)',
                                }}
                              >
                                {noteOf(entry)}
                              </span>
                            ) : null}
                          </div>
                          {entry.display ? (
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {entry.display}
                            </div>
                          ) : null}
                        </button>
                        <button
                          onClick={() => choose(entry)}
                          disabled={picked && !multiple}
                          aria-label={
                            picked ? t('characters.alreadyAdded') : t('characters.addEntry')
                          }
                          title={picked ? t('characters.alreadyAdded') : t('characters.addEntry')}
                          style={
                            picked
                              ? { ...ghostBtn, padding: '6px 10px' }
                              : { ...goldBtn, padding: '6px 10px' }
                          }
                        >
                          {picked ? <LuCheck size={14} /> : <LuPlus size={14} />}
                        </button>
                      </div>
                      {detail?.entry_id === entry.entry_id ? (
                        <ContentEntryDetail entry={entry} typeDefinition={typeDefinition} />
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>

        {pages > 1 ? (
          <footer
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: '10px 20px',
              borderTop: '1px solid var(--border)',
            }}
          >
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              style={ghostBtn}
            >
              {t('characters.previous')}
            </button>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t('characters.pageOf', { page, pages })}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              disabled={page >= pages}
              style={ghostBtn}
            >
              {t('characters.next')}
            </button>
          </footer>
        ) : null}
      </div>
    </div>
  )
}
