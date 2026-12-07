import { describe, expect, test } from 'bun:test'
import {
  LEADERBOARD_CATEGORIES,
  placesMoved,
  seasonLabel,
  shortDay,
  winRate,
} from './leaderboards'

const seasons = [
  { id: 1, name: 'Season 1' },
  { id: 2, name: 'Closed Beta' },
  { id: 3, name: null },
  { id: 4, name: '  ' },
]

describe('seasonLabel', () => {
  const cases: [name: string, seasonId: number | null, expected: string][] = [
    ['a season named after its number', 1, 'Season 1'],
    ['a season with its own name', 2, 'Closed Beta'],
    ['a season with no name', 3, 'Season 3'],
    ['a season with a blank name', 4, 'Season 4'],
    ['a season that is not in the list', 9, 'Season 9'],
    ['no season picked yet', null, 'Season …'],
  ]
  for (const [name, seasonId, expected] of cases) {
    test(name, () => {
      expect(seasonLabel(seasons, seasonId)).toBe(expected)
    })
  }

  test('falls back to the number while the seasons are still loading', () => {
    expect(seasonLabel([], 2)).toBe('Season 2')
  })
})

describe('LEADERBOARD_CATEGORIES secondary metric', () => {
  const byId = Object.fromEntries(LEADERBOARD_CATEGORIES.map((c) => [c.id, c]))

  test('PvP boards show no Best Score column', () => {
    expect(byId.pvp?.metricLabel).toBeNull()
  })

  test('Speedrun boards keep Best Time', () => {
    expect(byId.speedrun?.metricLabel).toBe('Best Time')
  })
})

describe('winRate', () => {
  test('is wins over decided games', () => {
    expect(winRate(3, 1)).toBe(0.75)
    expect(winRate(9, 0)).toBe(1)
  })

  test('is null before any decided game', () => {
    expect(winRate(0, 0)).toBeNull()
  })
})

describe('placesMoved', () => {
  test('counts places climbed as positive and places lost as negative', () => {
    expect(placesMoved(6, 93)).toBe(87)
    expect(placesMoved(9, 2)).toBe(-7)
    expect(placesMoved(1, 1)).toBe(0)
  })

  test('is null for a player who was not on the board last week', () => {
    expect(placesMoved(7, null)).toBeNull()
  })
})

describe('shortDay', () => {
  test('shows a snapshot day as day and month, whatever the local time zone', () => {
    expect(shortDay('2026-11-26')).toBe('26 Nov')
    expect(shortDay('2027-01-01')).toBe('1 Jan')
  })
})
