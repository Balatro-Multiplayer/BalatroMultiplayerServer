'use client'

import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  XAxis,
  YAxis,
} from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'
import { apiFetch } from '@/lib/api'
import {
  cellKey,
  type SeasonSummary as Summary,
  summarizeGames,
  winRateLean,
} from '@/lib/beta-season-summary'
import {
  BETA_SEASONS_PATH,
  type BetaGameRow,
  type BetaGamesResponse,
  type BetaPlayerStanding,
} from '@/lib/beta-seasons'
import { BetaPlayerName, BetaRating, BetaRatingChange } from './board-table'

// The most games the games route serves in one page.
const PAGE_SIZE = 100

async function fetchAllGames(
  playerId: string,
  s: BetaPlayerStanding
): Promise<BetaGameRow[]> {
  const base = `${BETA_SEASONS_PATH}/players/${playerId}/games?season=${s.season}&modId=${encodeURIComponent(s.modId)}&gameMode=${encodeURIComponent(s.gameMode)}&pageSize=${PAGE_SIZE}`
  const first = await apiFetch<BetaGamesResponse>(`${base}&page=1`)
  const rest = await Promise.all(
    Array.from({ length: first.totalPages - 1 }, (_, i) =>
      apiFetch<BetaGamesResponse>(`${base}&page=${i + 2}`)
    )
  )
  return [first, ...rest].flatMap((p) => p.games)
}

const chartConfig = {
  rating: { label: 'Rating', color: 'var(--color-bal-gold)' },
} satisfies ChartConfig

const RESULT_ONE = { win: 'win', loss: 'loss', tie: 'tie' } as const
const RESULT_MANY = { win: 'wins', loss: 'losses', tie: 'ties' } as const

/** Rating over the season, streaks, opponents and decks for one Beta Season board. */
export function SeasonSummary({
  playerId,
  standing,
}: {
  playerId: string
  standing: BetaPlayerStanding
}) {
  const { data: games, isLoading } = useQuery({
    queryKey: [
      'beta-games-all',
      playerId,
      standing.season,
      standing.modId,
      standing.gameMode,
    ],
    queryFn: () => fetchAllGames(playerId, standing),
    staleTime: 10 * 60 * 1000,
  })

  if (isLoading)
    return (
      <Card>
        <CardContent>
          <p className='text-muted-foreground text-sm'>Loading summary…</p>
        </CardContent>
      </Card>
    )
  if (!games || games.length < 2) return null
  const s = summarizeGames(games)
  const season = standing.season

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base'>Season summary</CardTitle>
      </CardHeader>
      <CardContent className='space-y-6 font-readable'>
        <dl className='grid grid-cols-2 gap-4 text-sm sm:grid-cols-3'>
          <Fact label='Peak'>
            {s.peak ? (
              <>
                <BetaRating season={season} rating={s.peak.rating} />
                <span className='text-muted-foreground text-xs'>
                  {' '}
                  · game {s.peak.game}
                </span>
              </>
            ) : (
              '-'
            )}
          </Fact>
          <Fact label='Best win streak'>{s.bestWinStreak}</Fact>
          <Fact label='Current streak'>
            {s.streak
              ? `${s.streak.length} ${(s.streak.length === 1 ? RESULT_ONE : RESULT_MANY)[s.streak.result]}`
              : '-'}
          </Fact>
        </dl>

        {s.ratings.length >= 2 && (
          <div className='space-y-2'>
            <h3 className='font-semibold text-sm'>Rating over the season</h3>
            <ChartContainer
              config={chartConfig}
              className='aspect-auto h-56 w-full'
            >
              <AreaChart
                data={s.ratings}
                margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey='game'
                  tickLine={false}
                  axisLine={false}
                  minTickGap={32}
                />
                <YAxis
                  width={44}
                  tickLine={false}
                  axisLine={false}
                  domain={['auto', 'auto']}
                  allowDecimals={false}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, p) =>
                        `Game ${p?.[0]?.payload?.game ?? ''}`
                      }
                    />
                  }
                />
                <Area
                  dataKey='rating'
                  type='linear'
                  stroke='var(--color-rating)'
                  fill='var(--color-rating)'
                  fillOpacity={0.15}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                {s.peak && (
                  <ReferenceDot
                    x={s.peak.game}
                    y={s.peak.rating}
                    r={4}
                    fill='var(--color-rating)'
                    stroke='var(--color-background)'
                  />
                )}
              </AreaChart>
            </ChartContainer>
          </div>
        )}

        <div className='grid gap-6 lg:grid-cols-2'>
          <Opponents summary={s} season={season} />
          <DeckStakeGrid summary={s} />
        </div>
      </CardContent>
    </Card>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='space-y-1'>
      <dt className='text-muted-foreground text-xs'>{label}</dt>
      <dd className='font-semibold'>{children}</dd>
    </div>
  )
}

function Opponents({ summary, season }: { summary: Summary; season: number }) {
  if (summary.opponents.length === 0) return null
  return (
    <div className='min-w-0 space-y-2'>
      <h3 className='font-semibold text-sm'>Most played opponents</h3>
      <div className='overflow-x-auto'>
        <table className='w-full text-sm'>
          <thead>
            <tr className='text-left text-muted-foreground text-xs'>
              <th className='py-1 font-medium'>Opponent</th>
              <th className='py-1 text-right font-medium'>Games</th>
              <th className='py-1 text-right font-medium'>W–L</th>
              <th className='hidden py-1 text-right font-medium sm:table-cell'>
                Net rating
              </th>
            </tr>
          </thead>
          <tbody className='divide-y divide-border'>
            {summary.opponents.map((o) => (
              <tr key={o.playerId ?? `name:${o.displayName}`}>
                <td className='py-2'>
                  <BetaPlayerName player={o} />
                </td>
                <td className='py-2 text-right text-muted-foreground'>
                  {o.games}
                </td>
                <td className='py-2 text-right'>
                  <span className='text-bal-green'>{o.wins}</span>–
                  <span className='text-bal-red'>{o.losses}</span>
                </td>
                <td className='hidden py-2 text-right sm:table-cell'>
                  <BetaRatingChange season={season} change={o.net} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function DeckStakeGrid({ summary }: { summary: Summary }) {
  const { decks, stakes, cells } = summary
  if (decks.length === 0) return null
  return (
    <div className='min-w-0 space-y-2'>
      <h3 className='font-semibold text-sm'>Win rate by deck and stake</h3>
      <div className='overflow-x-auto'>
        <div
          className='grid min-w-max gap-1 text-xs'
          style={{
            gridTemplateColumns: `minmax(4.5rem, auto) repeat(${stakes.length}, minmax(3rem, 1fr))`,
          }}
        >
          <span />
          {stakes.map((stake) => (
            <span key={stake} className='text-center text-muted-foreground'>
              {stake.replace(/ Stake$/, '')}
            </span>
          ))}
          {decks.map((deck) => (
            <DeckRow key={deck} deck={deck} stakes={stakes} cells={cells} />
          ))}
        </div>
      </div>
      <p className='text-muted-foreground text-xs'>
        Blue below 50%, grey around even, red above. Dashed: fewer than 3 games.
      </p>
    </div>
  )
}

function DeckRow({
  deck,
  stakes,
  cells,
}: {
  deck: string
  stakes: string[]
  cells: Summary['cells']
}) {
  return (
    <>
      <span className='self-center pr-2 font-semibold'>
        {deck.replace(/ Deck$/, '')}
      </span>
      {stakes.map((stake) => {
        const cell = cells[cellKey(deck, stake)]
        if (!cell) return <span key={stake} />
        const lean = winRateLean(cell.wins, cell.games)
        const few = cell.games < 3
        const tint = lean < 0 ? 'var(--color-bal-blue)' : 'var(--color-bal-red)'
        return (
          <span
            key={stake}
            title={`${cell.wins}–${cell.games - cell.wins} on ${stake}`}
            className={`flex h-11 flex-col items-center justify-center rounded ${few ? 'border border-border border-dashed text-muted-foreground' : ''}`}
            style={
              few
                ? undefined
                : {
                    background: `color-mix(in oklab, ${tint} ${Math.round(Math.abs(lean) * 75)}%, var(--color-muted))`,
                  }
            }
          >
            <span className='font-semibold'>
              {Math.round((cell.wins / cell.games) * 100)}%
            </span>
            <span className='opacity-70'>
              {cell.wins}–{cell.games - cell.wins}
            </span>
          </span>
        )
      })}
    </>
  )
}
