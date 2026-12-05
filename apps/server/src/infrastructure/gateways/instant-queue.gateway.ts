import { BOARD_NAMES, type BoardMods, boardName } from '@bmp/types'
import { and, asc, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm'
import {
	type InstantRange,
	activeRanges,
	defaultRange,
	rangeKey,
} from '../../features/instant-queue/ranges.js'
import { PLACEMENT_GAMES } from '../../features/ratings/elo.js'
import type { DbExecutor } from '../db/executor.js'
import { db } from '../db/index.js'
import {
	instantQueueRanges,
	matchmakingRatings,
	seasons,
} from '../db/schema.js'

// The season Nakama rates into: the active one, else the latest.
async function ratingSeason(exec: DbExecutor): Promise<number | undefined> {
	const [active] = await exec
		.select({ id: seasons.id })
		.from(seasons)
		.where(isNull(seasons.endedAt))
		.limit(1)
	if (active) return active.id
	const [latest] = await exec
		.select({ id: seasons.id })
		.from(seasons)
		.orderBy(desc(seasons.id))
		.limit(1)
	return latest?.id
}

function rangeOf(row: {
	enabled: boolean
	floor: number | null
	ceiling: number | null
	floorMultiplier: number
	ceilingMultiplier: number
	floorTopN: number | null
}): InstantRange {
	return {
		enabled: row.enabled,
		floor: row.floor,
		ceiling: row.ceiling,
		floorMultiplier: row.floorMultiplier,
		ceilingMultiplier: row.ceilingMultiplier,
		floorTopN: row.floorTopN,
	}
}

// Every range Nakama and the mod act on (on, with an edge), keyed as Nakama's
// config keys them: the saved ones, and each ranked board's default.
export async function loadInstantRanges(
	exec: DbExecutor = db,
): Promise<Record<string, InstantRange>> {
	const rows = await exec.select().from(instantQueueRanges)
	return activeRanges(
		rows.map((row) => ({
			modId: row.modId,
			gameMode: row.gameMode,
			range: rangeOf(row),
		})),
	)
}

export interface InstantQueueRow {
	modId: string
	gameMode: string
	// "PvP Expanded"; the raw key for a queue with no display name.
	label: string
	range: InstantRange
	// Players rated in the queue this season.
	rated: number
}

// The queues staff can set a range on: every ranked board, and any other queue
// with a rating this season or a row, with its range. Boards first, in the
// order the Leaderboards page lists them.
const labelOf = (modId: string, gameMode: string): string =>
	boardName(modId, gameMode) ?? `${modId} ${gameMode}`

export async function listInstantQueues(
	exec: DbExecutor = db,
): Promise<InstantQueueRow[]> {
	const season = await ratingSeason(exec)
	const rated =
		season === undefined
			? []
			: await exec
					.select({
						modId: matchmakingRatings.modId,
						gameMode: matchmakingRatings.gameMode,
						n: sql<number>`count(*)::int`,
					})
					.from(matchmakingRatings)
					.where(eq(matchmakingRatings.season, season))
					.groupBy(matchmakingRatings.modId, matchmakingRatings.gameMode)
					.orderBy(
						asc(matchmakingRatings.modId),
						asc(matchmakingRatings.gameMode),
					)
	const stored = await exec.select().from(instantQueueRanges)
	const rows = new Map<string, InstantQueueRow>()
	const row = (modId: string, gameMode: string): InstantQueueRow => {
		const key = rangeKey(modId, gameMode)
		let r = rows.get(key)
		if (!r) {
			r = {
				modId,
				gameMode,
				label: labelOf(modId, gameMode),
				range: defaultRange(modId, gameMode),
				rated: 0,
			}
			rows.set(key, r)
		}
		return r
	}
	for (const [modId, mod] of Object.entries(BOARD_NAMES as BoardMods))
		for (const gameMode of Object.keys(mod.modes)) row(modId, gameMode)
	for (const r of rated) row(r.modId, r.gameMode).rated = r.n
	for (const s of stored) row(s.modId, s.gameMode).range = rangeOf(s)
	return [...rows.values()]
}

export interface RangeCounts {
	// Players rated at or above the floor / at or below the ceiling this
	// season; null for an edge that is not set.
	floor: number | null
	ceiling: number | null
	// A top N floor as the rating it is today; null for a rating floor or none.
	floorRating: number | null
}

export interface RangeEdges {
	floor: number | null
	ceiling: number | null
	floorTopN: number | null
}

// How many players each edge takes in, from this season's stored ratings (the
// decay a player's rating takes while idle is not applied). A top N floor is
// first turned into a rating the way Nakama does it (matchmaking/
// instant_queue.ts topNFloor): the Nth highest of the players past their
// placement games (the leaderboard), the lowest of them when fewer, kept
// above the ceiling.
export async function countInRange(
	modId: string,
	gameMode: string,
	edges: RangeEdges,
	exec: DbExecutor = db,
): Promise<RangeCounts> {
	const season = await ratingSeason(exec)
	const queue = (s: number) =>
		and(
			eq(matchmakingRatings.modId, modId),
			eq(matchmakingRatings.gameMode, gameMode),
			eq(matchmakingRatings.season, s),
		)
	const count = async (edge: ReturnType<typeof gte>): Promise<number> => {
		if (season === undefined) return 0
		const [row] = await exec
			.select({ n: sql<number>`count(*)::int` })
			.from(matchmakingRatings)
			.where(and(queue(season), edge))
		return row?.n ?? 0
	}
	const topNRating = async (n: number): Promise<number | null> => {
		if (season === undefined) return null
		const top = await exec
			.select({ rating: matchmakingRatings.rating })
			.from(matchmakingRatings)
			.where(
				and(
					queue(season),
					gte(matchmakingRatings.gamesPlayed, PLACEMENT_GAMES),
				),
			)
			.orderBy(desc(matchmakingRatings.rating))
			.limit(n)
		const last = top.at(-1)
		if (!last) return null
		return edges.ceiling !== null && last.rating <= edges.ceiling
			? edges.ceiling + 1
			: last.rating
	}
	const floorRating =
		edges.floorTopN === null ? null : await topNRating(edges.floorTopN)
	const floor = edges.floorTopN === null ? edges.floor : floorRating
	return {
		floor:
			floor === null
				? null
				: await count(gte(matchmakingRatings.rating, floor)),
		ceiling:
			edges.ceiling === null
				? null
				: await count(lte(matchmakingRatings.rating, edges.ceiling)),
		floorRating,
	}
}

export async function setInstantRange(
	exec: DbExecutor,
	modId: string,
	gameMode: string,
	range: InstantRange,
): Promise<void> {
	await exec
		.insert(instantQueueRanges)
		.values({ modId, gameMode, ...range })
		.onConflictDoUpdate({
			target: [instantQueueRanges.modId, instantQueueRanges.gameMode],
			set: { ...range, updatedAt: new Date() },
		})
}

export async function getInstantRange(
	modId: string,
	gameMode: string,
	exec: DbExecutor = db,
): Promise<InstantRange> {
	const [row] = await exec
		.select()
		.from(instantQueueRanges)
		.where(
			and(
				eq(instantQueueRanges.modId, modId),
				eq(instantQueueRanges.gameMode, gameMode),
			),
		)
		.limit(1)
	return row ? rangeOf(row) : defaultRange(modId, gameMode)
}
