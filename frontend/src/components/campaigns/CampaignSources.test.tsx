import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CampaignSources from './CampaignSources'

const mockGet = vi.fn()
const mockSet = vi.fn()

vi.mock('../../api', () => ({
  campaigns: {
    sources: (...args: unknown[]) => mockGet(...args),
    setSources: (...args: unknown[]) => mockSet(...args),
  },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key.split('.').pop() }),
}))

const SOURCES = (restricted: boolean, xge: boolean) => ({
  restricted,
  sheets: [
    {
      schema_id: 'dnd',
      name: 'D&D',
      groups: [
        {
          key: 'spell',
          label: 'Spells',
          content_types: ['spell'],
          sources: [
            { code: 'XPHB', count: 3, allowed: true },
            { code: 'XGE', count: 2, allowed: xge },
          ],
        },
        {
          key: 'species',
          label: 'Species',
          content_types: ['species', 'lineage'],
          sources: [{ code: 'XPHB', count: 1, allowed: true }],
        },
      ],
    },
  ],
})

beforeEach(() => {
  mockGet.mockReset()
  mockSet.mockReset()
})

describe('CampaignSources', () => {
  it('renders nothing for someone who is not the GM', async () => {
    mockGet.mockRejectedValue(new Error('403'))
    const { container } = render(<CampaignSources campaignId="c1" />)
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('lets the GM strike a book off and saves every list', async () => {
    mockGet.mockResolvedValue(SOURCES(false, true))
    mockSet.mockResolvedValue(SOURCES(true, false))
    render(<CampaignSources campaignId="c1" />)
    expect(await screen.findByText('every')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'edit' }))
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(3)
    await userEvent.click(boxes[1])
    await userEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(mockSet).toHaveBeenCalledWith('c1', { spell: ['XPHB'], species: ['XPHB'] })
    expect(await screen.findByText('restricted')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('admits every book again', async () => {
    mockGet.mockResolvedValue(SOURCES(true, false))
    mockSet.mockResolvedValue(SOURCES(false, true))
    render(<CampaignSources campaignId="c1" />)
    await userEvent.click(await screen.findByRole('button', { name: 'edit' }))
    await userEvent.click(screen.getByRole('button', { name: 'admitAll' }))
    expect(mockSet).toHaveBeenCalledWith('c1', null)
  })
})
