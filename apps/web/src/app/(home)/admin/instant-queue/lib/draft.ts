// The instant queue panel's drafts: what is typed in the number boxes, and
// what a save sends. Pure: the panel holds the state.
export interface Range {
  // The queue's ranges apply only while on; the values are kept when off.
  enabled: boolean
  floor: number | null
  ceiling: number | null
  floorMultiplier: number
  ceilingMultiplier: number
  // The floor as the rating of the Nth best player this season, worked out
  // live by Nakama; set in place of a rating floor.
  floorTopN: number | null
}

// How the upper range's floor is given: a rating, or the top N players.
export type FloorBy = 'rating' | 'top'

export interface Draft {
  enabled: boolean
  floorBy: FloorBy
  floor: string
  floorTopN: string
  ceiling: string
  floorMultiplier: string
  ceilingMultiplier: string
}

export interface Counts {
  floor: number | null
  ceiling: number | null
  // A top N floor as the rating it is today.
  floorRating?: number | null
}

export const MAX_RATING = 10000
export const MAX_TOP_N = 1000
export const MIN_MULTIPLIER = 0.1
export const MAX_MULTIPLIER = 10

export function draftOf(range: Range): Draft {
  return {
    enabled: range.enabled,
    floorBy: range.floorTopN === null ? 'rating' : 'top',
    floor: range.floor === null ? '' : String(range.floor),
    floorTopN: range.floorTopN === null ? '' : String(range.floorTopN),
    ceiling: range.ceiling === null ? '' : String(range.ceiling),
    floorMultiplier: String(range.floorMultiplier),
    ceilingMultiplier: String(range.ceilingMultiplier),
  }
}

// A rating box: empty is no edge; otherwise a whole rating in range, else
// undefined.
export function parseEdge(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n <= MAX_RATING ? n : undefined
}

// A top N box: empty is no edge; otherwise a whole count from 1, else
// undefined.
export function parseTopN(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n >= 1 && n <= MAX_TOP_N ? n : undefined
}

// The upper range's edge as typed: a rating floor or a top N, only the one
// picked.
function floorOf(
  draft: Draft
): { floor: number | null; floorTopN: number | null } | { error: string } {
  if (draft.floorBy === 'top') {
    const floorTopN = parseTopN(draft.floorTopN)
    if (floorTopN === undefined)
      return { error: `Top N must be a whole number from 1 to ${MAX_TOP_N}.` }
    return { floor: null, floorTopN }
  }
  const floor = parseEdge(draft.floor)
  if (floor === undefined)
    return { error: `Floor must be a whole rating from 0 to ${MAX_RATING}.` }
  return { floor, floorTopN: null }
}

// Whether the upper range has an edge typed.
export function floorSet(draft: Draft): boolean {
  return (draft.floorBy === 'top' ? draft.floorTopN : draft.floor).trim() !== ''
}

export function parseMultiplier(text: string): number | undefined {
  const t = text.trim()
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined
  const n = Number(t)
  return n >= MIN_MULTIPLIER && n <= MAX_MULTIPLIER ? n : undefined
}

// The draft as a range, or the first thing wrong with it.
export function rangeOf(draft: Draft): { range: Range } | { error: string } {
  const upper = floorOf(draft)
  if ('error' in upper) return upper
  const { floor, floorTopN } = upper
  const ceiling = parseEdge(draft.ceiling)
  if (ceiling === undefined)
    return { error: `Ceiling must be a whole rating from 0 to ${MAX_RATING}.` }
  const floorMultiplier = parseMultiplier(draft.floorMultiplier)
  if (floorMultiplier === undefined)
    return {
      error: `Upper wait multiplier must be from ${MIN_MULTIPLIER} to ${MAX_MULTIPLIER}.`,
    }
  const ceilingMultiplier = parseMultiplier(draft.ceilingMultiplier)
  if (ceilingMultiplier === undefined)
    return {
      error: `Lower wait multiplier must be from ${MIN_MULTIPLIER} to ${MAX_MULTIPLIER}.`,
    }
  if (floor !== null && ceiling !== null && ceiling >= floor)
    return { error: 'The ceiling must be below the floor.' }
  return {
    range: {
      enabled: draft.enabled,
      floor,
      ceiling,
      floorMultiplier,
      ceilingMultiplier,
      floorTopN,
    },
  }
}

// How many things differ from the saved range: the switch, the edges, and a
// multiplier only while its edge is set.
export function changeCount(saved: Range, next: Range): number {
  let n = 0
  if (saved.enabled !== next.enabled) n++
  if (saved.floor !== next.floor || saved.floorTopN !== next.floorTopN) n++
  if (saved.ceiling !== next.ceiling) n++
  const upper = next.floor !== null || next.floorTopN !== null
  if (upper && saved.floorMultiplier !== next.floorMultiplier) n++
  if (
    next.ceiling !== null &&
    saved.ceilingMultiplier !== next.ceilingMultiplier
  )
    n++
  return n
}

export function playersLabel(count: number | null | undefined): string {
  if (count === null || count === undefined) return ''
  return count === 1 ? '1 player' : `${count.toLocaleString('en-US')} players`
}

// The query for the count of the edges typed, or null when there is nothing
// valid to count.
export function countQuery(
  modId: string,
  gameMode: string,
  draft: Draft
): string | null {
  const upper = floorOf(draft)
  const ceiling = parseEdge(draft.ceiling)
  if ('error' in upper || ceiling === undefined) return null
  const { floor, floorTopN } = upper
  if (floor === null && floorTopN === null && ceiling === null) return null
  const q = new URLSearchParams({ modId, gameMode })
  if (floor !== null) q.set('floor', String(floor))
  if (floorTopN !== null) q.set('floorTopN', String(floorTopN))
  if (ceiling !== null) q.set('ceiling', String(ceiling))
  return q.toString()
}
