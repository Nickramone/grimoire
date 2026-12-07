import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import CompendiumShortcut from './CompendiumShortcut'
import { rememberCompendium } from '../components/compendium/lastCompendium'

const mockSystems = vi.fn()
const mockLocate = vi.fn()
vi.mock('../api', () => ({
  compendium: {
    systems: (...a: unknown[]) => mockSystems(...a),
    locate: (...a: unknown[]) => mockLocate(...a),
  },
}))

function Where() {
  const location = useLocation()
  return <p data-testid="where">{location.pathname + location.search}</p>
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/compendium" element={<CompendiumShortcut />} />
        <Route path="/compendium/:contentType/:entryId" element={<CompendiumShortcut />} />
        <Route path="/bestiary" element={<CompendiumShortcut bestiary />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )

const RULES_2014 = { id: 's14', name: 'D&D 5e-2014', game_type: 'ttrpg', access_level: '' }
const RULES_2024 = { id: 's24', name: 'D&D 5.5e-2024', game_type: 'ttrpg', access_level: '' }
const MONSTERS = { id: 'b24', name: 'Bestiary 5.5e-2024', game_type: 'ttrpg', access_level: 'gm' }

beforeEach(() => {
  mockSystems.mockReset()
  mockLocate.mockReset()
  localStorage.clear()
})

describe('CompendiumShortcut', () => {
  it('opens an older link in the system that holds the entry', async () => {
    mockLocate.mockResolvedValue({
      system_id: 's24',
      game_type: 'ttrpg',
      content_type: 'spell',
      entry_id: 'fireball',
      origin: 'ruleset:r1',
    })
    renderAt('/compendium/spell/fireball?schema=dnd-5e-2024')
    expect(await screen.findByTestId('where')).toHaveTextContent(
      '/library/system/s24/compendium/spell/fireball?origin=ruleset%3Ar1'
    )
    expect(mockLocate).toHaveBeenCalledWith('spell', 'fireball', 'dnd-5e-2024')
  })

  it('says so when no compendium the reader can see holds it', async () => {
    mockLocate.mockRejectedValue(new Error('404'))
    renderAt('/compendium/monster/goblin?schema=dnd-5e-2024-bestiary')
    expect(await screen.findByRole('alert')).toHaveTextContent(/not in any compendium/)
  })

  it('goes back to the compendium last used', async () => {
    mockSystems.mockResolvedValue([RULES_2014, RULES_2024, MONSTERS])
    rememberCompendium('s14', '')
    renderAt('/compendium')
    expect(await screen.findByTestId('where')).toHaveTextContent('/library/system/s14/compendium')
  })

  it('lets the reader choose when nothing is remembered', async () => {
    mockSystems.mockResolvedValue([RULES_2014, RULES_2024, MONSTERS])
    renderAt('/compendium')
    expect(await screen.findByRole('link', { name: 'D&D 5e-2014' })).toHaveAttribute(
      'href',
      '/library/system/s14/compendium'
    )
    expect(screen.getByRole('link', { name: 'D&D 5.5e-2024' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Bestiary/ })).not.toBeInTheDocument()
  })

  it('opens the only bestiary at once', async () => {
    mockSystems.mockResolvedValue([RULES_2014, MONSTERS])
    rememberCompendium('s14', '')
    renderAt('/bestiary')
    expect(await screen.findByTestId('where')).toHaveTextContent('/library/system/b24/compendium')
  })
})
