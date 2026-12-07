import { describe, it, expect } from 'vitest'
import { campaignFields, isPartyValue, partyFields, pick } from './party'

const fields = {
  house: { from_campaign: 'house_rules' },
  party_gp: { from_campaign: 'party:gp' },
  party_loot: { from_campaign: 'party_list:loot' },
  hp: {},
}

describe('party fields', () => {
  it('knows a shared value by its source', () => {
    expect(isPartyValue('party:gp')).toBe(true)
    expect(isPartyValue('party_list:loot')).toBe(false)
    expect(isPartyValue('house_rules')).toBe(false)
    expect(isPartyValue(undefined)).toBe(false)
  })

  it('lists the shared values, and everything the campaign decides', () => {
    expect(partyFields(fields)).toEqual(['party_gp'])
    expect(campaignFields(fields)).toEqual(['house', 'party_gp', 'party_loot'])
    expect(partyFields(undefined)).toEqual([])
  })

  it('picks only the names asked for that are there', () => {
    expect(pick({ a: 1, b: 2 }, ['a', 'c'])).toEqual({ a: 1 })
    expect(pick(null, ['a'])).toEqual({})
  })
})
