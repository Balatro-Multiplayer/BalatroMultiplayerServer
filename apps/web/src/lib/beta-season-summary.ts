// A summary of one Beta Season board's games, worked out on the page from the
// games the API already serves: rating over time, streaks, opponents, decks.
import type { BetaGameRow, BetaPlayerRef } from './beta-seasons'

type Result = BetaGameRow['result']

export interface OpponentRecord extends BetaPlayerRef {
  games: number
  wins: number
  losses: number
  /** Rating won or lost against them, on the season's own scale. */
  net: number
}

export interface DeckStakeCell {
  games: number
  wins: number
}

export interface SeasonSummary {
  /** Rating after each game, oldest first. Games without a rating are skipped. */
  ratings: { game: number; rating: number }[]
  peak: { game: number; rating: number } | null
  streak: { result: Result; length: number } | null
  bestWinStreak: number
  opponents: OpponentRecord[]
  decks: string[]
  stakes: string[]
  /** Keyed by cellKey(deck, stake). */
  cells: Record<string, DeckStakeCell>
}

// Balatro's stakes, lowest first. Any other stake goes after them.
const STAKE_ORDER = [
  'White Stake',
  'Red Stake',
  'Green Stake',
  'Black Stake',
  'Blue Stake',
  'Purple Stake',
  'Orange Stake',
  'Gold Stake',
]

export const cellKey = (deck: string, stake: string) => `${deck}|${stake}`

export function summarizeGames(
  games: BetaGameRow[],
  { topOpponents = 5, topDecks = 6 } = {}
): SeasonSummary {
  const sorted = [...games].sort(
    (a, b) => Date.parse(a.playedAt) - Date.parse(b.playedAt)
  )

  const ratings: SeasonSummary['ratings'] = []
  sorted.forEach((g, i) => {
    if (g.ratingAfter != null)
      ratings.push({ game: i + 1, rating: g.ratingAfter })
  })
  const peak = ratings.reduce<SeasonSummary['peak']>(
    (best, p) => (best == null || p.rating > best.rating ? p : best),
    null
  )

  let streak: SeasonSummary['streak'] = null
  for (const { result } of [...sorted].reverse()) {
    if (streak == null) streak = { result, length: 1 }
    else if (result === streak.result) streak.length++
    else break
  }
  let bestWinStreak = 0
  let run = 0
  for (const g of sorted) {
    run = g.result === 'win' ? run + 1 : 0
    bestWinStreak = Math.max(bestWinStreak, run)
  }

  const byOpponent = new Map<string, OpponentRecord>()
  for (const g of sorted) {
    if (!g.opponent) continue
    const key = g.opponent.playerId ?? `name:${g.opponent.displayName}`
    const rec = byOpponent.get(key) ?? {
      ...g.opponent,
      games: 0,
      wins: 0,
      losses: 0,
      net: 0,
    }
    rec.games++
    if (g.result === 'win') rec.wins++
    if (g.result === 'loss') rec.losses++
    rec.net += g.ratingChange ?? 0
    byOpponent.set(key, rec)
  }
  const opponents = [...byOpponent.values()]
    .sort((a, b) => b.games - a.games || b.wins - a.wins)
    .slice(0, topOpponents)
    .map((o) => ({ ...o, net: Math.round(o.net * 10) / 10 }))

  const cells: Record<string, DeckStakeCell> = {}
  const deckGames = new Map<string, number>()
  for (const g of sorted) {
    if (!g.deck || !g.stake) continue
    const key = cellKey(g.deck, g.stake)
    const cell = cells[key] ?? { games: 0, wins: 0 }
    cells[key] = cell
    cell.games++
    if (g.result === 'win') cell.wins++
    deckGames.set(g.deck, (deckGames.get(g.deck) ?? 0) + 1)
  }
  const decks = [...deckGames.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topDecks)
    .map(([deck]) => deck)
  const rankOf = (s: string) => {
    const i = STAKE_ORDER.indexOf(s)
    return i === -1 ? STAKE_ORDER.length : i
  }
  // Only the stakes the shown decks were played on, so no column is empty.
  const stakeSet = new Set(
    sorted
      .filter((g) => g.stake && g.deck && decks.includes(g.deck))
      .map((g) => g.stake as string)
  )
  const stakes = [...stakeSet].sort(
    (a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b)
  )

  return {
    ratings,
    peak,
    streak,
    bestWinStreak,
    opponents,
    decks,
    stakes,
    cells,
  }
}

/**
 * A win rate as a signed distance from even: -1 at 0%, 0 at 50%, 1 at 100%.
 * The deck and stake grid colours by it: blue below even, red above.
 */
export function winRateLean(wins: number, games: number): number {
  if (games === 0) return 0
  return Math.max(-1, Math.min(1, (wins / games - 0.5) / 0.5))
}
