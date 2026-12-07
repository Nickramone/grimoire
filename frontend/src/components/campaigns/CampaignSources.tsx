import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { campaigns, type Schema } from '../../api'
import CampaignSourcesDialog from './CampaignSourcesDialog'

type Sources = Schema<'CampaignSourcesOut'>

/**
 * The books the table builds from (Nickramone fork), for the GM who owns the
 * campaign: every book, or the lists they ticked, and a button to change them.
 * Nobody else is shown it: the server answers 403 and this renders nothing.
 */
export default function CampaignSources({ campaignId }: { campaignId: string }) {
  const { t } = useTranslation()
  const [sources, setSources] = useState<Sources | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let live = true
    campaigns
      .sources(campaignId)
      .then((result) => {
        if (live) setSources(result)
      })
      .catch(() => {
        if (live) setSources(null)
      })
    return () => {
      live = false
    }
  }, [campaignId])

  if (!sources) return null

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {t('campaignDetail.sources.label')}:{' '}
      <span style={{ color: 'var(--text-dim)' }}>
        {sources.restricted
          ? t('campaignDetail.sources.restricted')
          : t('campaignDetail.sources.every')}
      </span>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'var(--gold)',
          fontSize: 'inherit',
          textDecoration: 'underline',
        }}
      >
        {t('campaignDetail.sources.edit')}
      </button>
      {open ? (
        <CampaignSourcesDialog
          campaignId={campaignId}
          sources={sources}
          onSaved={setSources}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </span>
  )
}
