import { describe, expect, test } from 'bun:test'
import { cellKey, summarizeGames, winRateLean } from './beta-season-summary'
import type { BetaGameRow } from './beta-seasons'

let day = 0
const game = (
  result: BetaGameRow['result'],
  ratingAfter: number | null,
  extra: Partial<BetaGameRow> = {}
): BetaGameRow => ({
  playedAt: new Date(Date.UTC(2026, 2, 1 + day++)).toISOString(),
  result,
  ratingAfter,
  ratingChange: result === 'win' ? 15 : -20,
  deck: null,
  stake: null,
  opponent: null,
  logId: null,
  ...extra,
})

describe('summarizeGames', () => {
  test('puts games oldest first, whatever order they come in', () => {
    day = 0
    const games = [game('win', 215), game('loss', 195), game('win', 210)]
    const s = summarizeGames([...games].reverse())
    expect(s.ratings).toEqual([
      { game: 1, rating: 215 },
      { game: 2, rating: 195 },
      { game: 3, rating: 210 },
    ])
    expect(s.peak).toEqual({ game: 1, rating: 215 })
  })

  test('skips games without a rating but keeps their game number', () => {
    day = 0
    const s = summarizeGames([
      game('win', 215),
      game('win', null),
      game('loss', 200),
    ])
    expect(s.ratings).toEqual([
      { game: 1, rating: 215 },
      { game: 3, rating: 200 },
    ])
  })

  test('finds the current streak and the best win streak', () => {
    day = 0
    const results: BetaGameRow['result'][] = [
      'win',
      'win',
      'win',
      'loss',
      'win',
      'win',
      'loss',
      'loss',
      'win',
      'loss',
      'loss',
      'loss',
    ]
    const s = summarizeGames(results.map((r) => game(r, 200)))
    expect(s.streak).toEqual({ result: 'loss', length: 3 })
    expect(s.bestWinStreak).toBe(3)
  })

  test('has no streak or peak without games', () => {
    const s = summarizeGames([])
    expect(s.streak).toBeNull()
    expect(s.peak).toBeNull()
    expect(s.opponents).toHaveLength(0)
  })

  test('counts each opponent by account, or by name when not linked', () => {
    day = 0
    const bacon = { playerId: 'p-bacon', displayName: 'Bacon' }
    const s = summarizeGames([
      game('win', 215, { opponent: bacon }),
      game('loss', 195, {
        opponent: { ...bacon, displayName: 'Bacon (renamed)' },
      }),
      game('win', 210, { opponent: bacon }),
      game('loss', 190, { opponent: { playerId: null, displayName: 'Birb' } }),
    ])
    expect(s.opponents[0]).toEqual({
      playerId: 'p-bacon',
      displayName: 'Bacon',
      games: 3,
      wins: 2,
      losses: 1,
      net: 10,
    })
    expect(s.opponents[1]?.displayName).toBe('Birb')
  })

  test('builds the deck and stake grid, stakes in Balatro order', () => {
    day = 0
    const s = summarizeGames([
      game('win', 200, { deck: 'Ghost Deck', stake: 'Purple Stake' }),
      game('win', 200, { deck: 'Ghost Deck', stake: 'Purple Stake' }),
      game('loss', 200, { deck: 'Red Deck', stake: 'Gold Stake' }),
      game('win', 200, { deck: 'Ghost Deck', stake: 'White Stake' }),
      game('loss', 200, { deck: null, stake: 'Gold Stake' }),
    ])
    expect(s.decks).toEqual(['Ghost Deck', 'Red Deck'])
    expect(s.stakes).toEqual(['White Stake', 'Purple Stake', 'Gold Stake'])
    expect(s.cells[cellKey('Ghost Deck', 'Purple Stake')]).toEqual({
      games: 2,
      wins: 2,
    })
    expect(s.cells[cellKey('Red Deck', 'Gold Stake')]).toEqual({
      games: 1,
      wins: 0,
    })
  })

  test('leaves out stakes only played with decks it does not show', () => {
    day = 0
    const s = summarizeGames(
      [
        game('win', 200, { deck: 'Ghost Deck', stake: 'Purple Stake' }),
        game('win', 200, { deck: 'Ghost Deck', stake: 'White Stake' }),
        game('loss', 200, { deck: 'Red Deck', stake: 'Orange Stake' }),
      ],
      { topDecks: 1 }
    )
    expect(s.decks).toEqual(['Ghost Deck'])
    expect(s.stakes).toEqual(['White Stake', 'Purple Stake'])
  })
})

describe('winRateLean', () => {
  test('is 0 at even, -1 at no wins, 1 at all wins', () => {
    expect(winRateLean(5, 10)).toBe(0)
    expect(winRateLean(0, 4)).toBe(-1)
    expect(winRateLean(7, 7)).toBe(1)
    expect(winRateLean(0, 0)).toBe(0)
  })
})
