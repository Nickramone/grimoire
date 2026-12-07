import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import ContentEntryDetail from './ContentEntryDetail'

const typeDefinition = {
  fields: {
    name: { type: 'text', label: 'Name' },
    prerequisite: { type: 'text', label: 'Prerequisite' },
    prereq_level: { type: 'number', label: 'Prerequisite Level' },
    ability_options: { type: 'text', label: 'Ability Options', visible_if: 'false' },
    finesse: { type: 'checkbox', label: 'Finesse' },
    light: { type: 'checkbox', label: 'Light' },
  },
}

describe('ContentEntryDetail', () => {
  it('shows a field that has a value', () => {
    render(
      <ContentEntryDetail
        entry={{ data: { name: 'Alert', prerequisite: 'Level 4+' } }}
        typeDefinition={typeDefinition}
      />
    )
    expect(screen.getByText('Prerequisite')).toBeInTheDocument()
  })

  it('leaves out an empty field instead of showing a dash', () => {
    render(
      <ContentEntryDetail
        entry={{ data: { name: 'Alert', prerequisite: 'Level 4+', prereq_level: '' } }}
        typeDefinition={typeDefinition}
      />
    )
    expect(screen.queryByText('Prerequisite Level')).toBeNull()
  })

  it('leaves out a field the schema marks visible_if "false", even with a value', () => {
    render(
      <ContentEntryDetail
        entry={{ data: { name: 'Alert', ability_options: 'Str' } }}
        typeDefinition={typeDefinition}
      />
    )
    expect(screen.queryByText('Ability Options')).toBeNull()
  })

  it('leaves out an unticked checkbox and keeps a ticked one', () => {
    render(
      <ContentEntryDetail
        entry={{ data: { name: 'Dagger', finesse: true, light: false } }}
        typeDefinition={typeDefinition}
      />
    )
    expect(screen.getByText('Finesse')).toBeInTheDocument()
    expect(screen.queryByText('Light')).toBeNull()
  })

  it('keeps the line breaks of plain text, and leaves Markdown to make its own', () => {
    render(
      <ContentEntryDetail
        entry={{ data: { plain: 'One\n\nTwo', attacks: '- **Claw**\n- Bite' } }}
        typeDefinition={{
          fields: {
            plain: { type: 'textarea', label: 'Plain' },
            attacks: { type: 'textarea', label: 'Attacks', format: 'markdown' },
          },
        }}
      />
    )
    // The fork draws a text area through EntryMarkdown, not a .gc-field: the
    // cell is the ancestor that spans the row.
    const cell = (label: string) => {
      let el: HTMLElement | null = screen.getByText(label)
      while (el && !el.style.gridColumn) el = el.parentElement
      return el!
    }
    expect(cell('Plain').style.whiteSpace).toBe('pre-wrap')
    expect(cell('Attacks').style.whiteSpace).toBe('')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })
})
