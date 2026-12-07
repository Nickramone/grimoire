import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CampaignGmEditsAll from './CampaignGmEditsAll'

const mockGet = vi.fn()
const mockSet = vi.fn()

vi.mock('../../api', () => ({
  campaigns: {
    gmEditsAll: (...args: unknown[]) => mockGet(...args),
    setGmEditsAll: (...args: unknown[]) => mockSet(...args),
  },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key.split('.').pop() }),
}))

beforeEach(() => {
  mockGet.mockReset()
  mockSet.mockReset()
})

describe('CampaignGmEditsAll', () => {
  it('shows a player whether the GM edits every sheet, without a switch', async () => {
    mockGet.mockResolvedValue({ on: true, editable: false })
    render(<CampaignGmEditsAll campaignId="c1" />)
    expect(await screen.findByText('houseRulesOn')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('lets the GM switch it', async () => {
    mockGet.mockResolvedValue({ on: false, editable: true })
    mockSet.mockResolvedValue({ on: true, editable: true })
    render(<CampaignGmEditsAll campaignId="c1" />)
    await userEvent.click(await screen.findByRole('checkbox'))
    expect(mockSet).toHaveBeenCalledWith('c1', true)
    expect(await screen.findByText('houseRulesOn')).toBeInTheDocument()
  })

  it('shows nothing when the setting cannot be read', async () => {
    mockGet.mockRejectedValue(new Error('403'))
    const { container } = render(<CampaignGmEditsAll campaignId="c1" />)
    await waitFor(() => expect(mockGet).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
