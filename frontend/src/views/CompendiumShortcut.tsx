/**
 * Fork: the sidebar's Compendium and Bestiary, and older entry links.
 *
 * The compendium lives in a system's Compendium tab. `/compendium` and
 * `/bestiary` open the tab of the system last used (see `lastCompendium`), or
 * the only one there is, or let the reader choose. `/compendium/<type>/<id>`
 * and `/bestiary/<type>/<id>`, with `?schema=<sheet>`, are links written before
 * the tab existed, in notes and in converted entries; they open the entry in
 * the first system the reader can see whose compendium holds it.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { compendium as compendiumApi, type Schema } from '../api'
import Spinner from '../components/Spinner'
import { compendiumEntryPath, compendiumPath } from '../components/compendium/compendiumPaths'
import { kindOf, readLastCompendium } from '../components/compendium/lastCompendium'
import usePageTitle from '../hooks/usePageTitle'

type System = Schema<'CompendiumSystemSummary'>

export default function CompendiumShortcut({ bestiary = false }: { bestiary?: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { contentType, entryId } = useParams()
  const [params] = useSearchParams()
  const schema = params.get('schema')
  const kind = bestiary ? 'bestiary' : 'compendium'
  const [systems, setSystems] = useState<System[] | null>(null)
  const [failed, setFailed] = useState(false)
  usePageTitle(t(bestiary ? 'bestiary.title' : 'compendium.title'))

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    setSystems(null)
    if (contentType && entryId) {
      compendiumApi
        .locate(contentType, entryId, schema)
        .then((found) => {
          if (cancelled) return
          const ref = { systemId: found.system_id, gameType: found.game_type }
          void navigate(compendiumEntryPath(ref, contentType, entryId, found.origin), {
            replace: true,
          })
        })
        .catch(() => !cancelled && setFailed(true))
    } else {
      compendiumApi
        .systems()
        .then((all) => {
          if (cancelled) return
          const mine = all.filter((system) => kindOf(system.access_level) === kind)
          const last = readLastCompendium(kind)
          const target =
            mine.find((system) => system.id === last) ?? (mine.length === 1 ? mine[0] : undefined)
          if (target) {
            void navigate(compendiumPath({ systemId: target.id, gameType: target.game_type }), {
              replace: true,
            })
          } else {
            setSystems(mine)
          }
        })
        .catch(() => !cancelled && setFailed(true))
    }
    return () => {
      cancelled = true
    }
  }, [contentType, entryId, schema, kind, navigate])

  const heading = t(bestiary ? 'bestiary.title' : 'compendium.title')
  let body
  if (failed) {
    body = (
      <p role="alert" style={{ color: 'var(--text-dim)' }}>
        {contentType ? t('compendiumShortcut.notFound') : t('compendium.loadFailed')}
      </p>
    )
  } else if (systems === null) {
    body = <Spinner size={32} />
  } else if (!systems.length) {
    body = (
      <p style={{ color: 'var(--text-dim)' }}>
        {t(bestiary ? 'compendiumShortcut.noneBestiary' : 'compendiumShortcut.none')}
      </p>
    )
  } else {
    body = (
      <>
        <p style={{ color: 'var(--text-dim)' }}>
          {t(bestiary ? 'compendiumShortcut.pickBestiary' : 'compendiumShortcut.pick')}
        </p>
        <ul role="list" className="card-list">
          {systems.map((system) => (
            <li key={system.id}>
              <Link to={compendiumPath({ systemId: system.id, gameType: system.game_type })}>
                {system.name}
              </Link>
            </li>
          ))}
        </ul>
      </>
    )
  }

  return (
    <div
      className="fade-in"
      style={{
        padding: 'clamp(20px, 4vw, 32px) clamp(16px, 4vw, 40px)',
        maxWidth: 1400,
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      <h1 style={{ fontSize: 28, marginTop: 0, marginBottom: 16 }}>{heading}</h1>
      {body}
    </div>
  )
}
