import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { campaigns } from '../../api'

/**
 * Whether the campaign's GM edits every character sheet at the table
 * (Nickramone fork).
 *
 * Everyone at the table sees it, so a player knows why their sheet's "Let the
 * GM edit" box is ticked and greyed; the GM switches it here. Off, each player
 * decides for their own sheet, as upstream.
 */
export default function CampaignGmEditsAll({ campaignId }: { campaignId: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ on: boolean; editable: boolean } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    campaigns
      .gmEditsAll(campaignId)
      .then((result) => {
        if (live) setState(result)
      })
      .catch(() => {
        if (live) setState(null)
      })
    return () => {
      live = false
    }
  }, [campaignId])

  if (!state) return null

  const label = t('campaignDetail.overview.gmEditsAll')
  const value = state.on
    ? t('campaignDetail.overview.houseRulesOn')
    : t('campaignDetail.overview.houseRulesOff')

  if (!state.editable) {
    return (
      <span title={t('campaignDetail.overview.gmEditsAllHelp')}>
        {label}: <span style={{ color: 'var(--text-dim)' }}>{value}</span>
      </span>
    )
  }

  const toggle = async () => {
    setSaving(true)
    try {
      setState(await campaigns.setGmEditsAll(campaignId, !state.on))
    } finally {
      setSaving(false)
    }
  }

  return (
    <label
      title={t('campaignDetail.overview.gmEditsAllHelp')}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
    >
      {label}:
      <input type="checkbox" checked={state.on} disabled={saving} onChange={() => void toggle()} />
      <span style={{ color: 'var(--text-dim)' }}>{value}</span>
    </label>
  )
}
