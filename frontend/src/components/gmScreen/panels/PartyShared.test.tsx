import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import PartyShared from './PartyShared'

describe('PartyShared', () => {
  it('shows the purse, its last edit, its history and the party items', () => {
    render(
      <PartyShared
        shared={{
          values: [
            { key: 'gp', label: 'GP', value: 30 },
            { key: 'sp', label: 'SP', value: 0 },
          ],
          edited: 'Ana, 7 Dec 2026 12:00',
          log: [{ at: '7 Dec 2026 12:00', user: 'Ana', label: 'GP', before: 10, after: 30 }],
          lists: {
            magic_items: [
              { name: 'Amulet', owner: 'Hero', attuned: true, description: 'Shiny.' },
              { name: 'Boots', owner: 'Friend', attuned: false },
            ],
          },
        }}
      />
    )
    expect(screen.getByText('Party coins')).toBeInTheDocument()
    expect(screen.getByText('30')).toBeInTheDocument()
    expect(screen.getByText('Last edit: Ana, 7 Dec 2026 12:00')).toBeInTheDocument()
    expect(screen.getByText(/Ana · GP 10 →/)).toBeInTheDocument()
    expect(screen.getByText('Party magic items')).toBeInTheDocument()
    expect(screen.getByText(/· Hero · attuned/)).toBeInTheDocument()
    expect(screen.getByText('· Friend')).toBeInTheDocument()
    expect(screen.getByText('Shiny.')).toBeInTheDocument()
  })

  it('draws nothing for a party with nothing shared', () => {
    const { container } = render(
      <PartyShared shared={{ values: [], edited: '', log: [], lists: {} }} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
