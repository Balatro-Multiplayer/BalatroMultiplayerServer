import { placesMoved } from '@/lib/leaderboards'

/** How many places a player moved since last week's snapshot. */
export function PlacesMoved({
  rank,
  rankLastWeek,
}: {
  rank: number
  rankLastWeek: number | null
}) {
  const moved = placesMoved(rank, rankLastWeek)
  if (moved === null)
    return <span className='text-muted-foreground text-xs'>New</span>
  if (moved === 0) return <span className='text-muted-foreground'>–</span>
  return (
    <span
      title={`#${rankLastWeek} last week`}
      className={`whitespace-nowrap font-semibold tabular-nums ${moved > 0 ? 'text-bal-green' : 'text-bal-red'}`}
    >
      {moved > 0 ? '▲' : '▼'} {Math.abs(moved)}
    </span>
  )
}
