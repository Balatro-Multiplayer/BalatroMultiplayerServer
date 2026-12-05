// The instant queue ranges a ranked queue has (set on the website, pushed in
// the server config). The mod reads its queue's range here when it queues and
// builds its own tickets from it (BalatroMultiplayerAPI api/matchmaking), so
// the range itself decides nothing on the server; the server only works out a
// top N floor (resolveRange) and stamps every ranked ticket with the player's
// real stored rating (stampRating), so a ticket can't claim a rating that puts
// it in a range.
import { type InstantRange, type ServerConfig, readConfig } from '../config'
import { INVALID_ARGUMENT, UNAUTHENTICATED, runtimeError } from '../errors'
import { boardId, loadRatings, newRating } from '../rating/apply'
import { currentSeason } from '../rating/season'
import { parsePayload } from '../rpc'

const QUEUE_NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/
const BOARD_PAGE = 100

export const NO_RANGE: InstantRange = {
	floor: null,
	ceiling: null,
	floorMultiplier: 1,
	ceilingMultiplier: 1,
	floorTopN: null,
}

// The range as the mod reads it: the edges and multipliers.
export interface QueueRange {
	floor: number | null
	ceiling: number | null
	floorMultiplier: number
	ceilingMultiplier: number
}

// The rating of the Nth player on the queue's board this season (the lowest
// one when fewer are on it), so everyone from the top down to them is in the
// range; null with no board or no one on it. Board scores are the stored
// ratings, kept only for players past their placement games.
export function topNFloor(
	nk: nkruntime.Nakama,
	logger: nkruntime.Logger,
	modId: string,
	mode: string,
	n: number,
): number | null {
	const board = boardId(modId, mode, currentSeason(nk))
	try {
		let last: number | null = null
		let left = n
		let cursor = ''
		while (left > 0) {
			const page = nk.leaderboardRecordsList(board, null, Math.min(left, BOARD_PAGE), cursor, 0)
			const records = page.records || []
			if (records.length > 0) last = records[records.length - 1].score
			left -= records.length
			if (records.length === 0 || !page.nextCursor) break
			cursor = page.nextCursor
		}
		return last === null ? null : Math.floor(last)
	} catch (e) {
		// No board until the first rated game.
		logger.debug('queue_ranges: no top %d on %s: %v', n, board, e)
		return null
	}
}

// A queue's range with a top N floor worked out, kept above the ceiling so the
// two ranges never overlap.
export function resolveRange(
	nk: nkruntime.Nakama,
	logger: nkruntime.Logger,
	modId: string,
	mode: string,
	range: InstantRange,
): QueueRange {
	let floor = range.floor
	if (range.floorTopN !== null) {
		floor = topNFloor(nk, logger, modId, mode, range.floorTopN)
		if (floor !== null && range.ceiling !== null && floor <= range.ceiling) floor = range.ceiling + 1
	}
	return {
		floor,
		ceiling: range.ceiling,
		floorMultiplier: range.floorMultiplier,
		ceilingMultiplier: range.ceilingMultiplier,
	}
}

// The queue's range, or NO_RANGE.
export function rangeFor(
	config: ServerConfig,
	modId: string,
	mode: string,
): InstantRange {
	return config.instantQueue[modId + ':' + mode] || NO_RANGE
}

// {modId, mode} -> {floor, ceiling, floorMultiplier, ceilingMultiplier}, a
// top N floor as the rating it is right now.
export function rpcQueueRanges(
	ctx: nkruntime.Context,
	logger: nkruntime.Logger,
	nk: nkruntime.Nakama,
	payload: string,
) {
	if (!ctx.userId)
		throw runtimeError(UNAUTHENTICATED, 'Queue ranges need a player session')
	const { modId, mode } = parsePayload(payload)
	if (
		typeof modId !== 'string' ||
		typeof mode !== 'string' ||
		!QUEUE_NAME_PATTERN.test(modId) ||
		!QUEUE_NAME_PATTERN.test(mode)
	)
		throw runtimeError(INVALID_ARGUMENT, 'modId and mode are required')
	return JSON.stringify(resolveRange(nk, logger, modId, mode, rangeFor(readConfig(nk), modId, mode)))
}

// A ranked ticket's own rating, replaced by the player's stored one (decayed
// as rating_get reads it): the ratings a ticket asks others for are the mod's,
// but the one it offers is the server's.
export function stampRating(
	nk: nkruntime.Nakama,
	logger: nkruntime.Logger,
	userId: string,
	add: { [key: string]: unknown },
	modId: string,
	mode: string,
): void {
	let stored: ReturnType<typeof loadRatings>['current'][string] | undefined
	try {
		stored = loadRatings(
			nk,
			modId,
			mode,
			[userId],
			Date.now(),
			currentSeason(nk),
		).current[userId]
	} catch (e) {
		// A failed read must not stop the player queueing: the ticket keeps the rating the client sent.
		logger.error('Could not stamp the rating of %s on %s %s: %v', userId, modId, mode, e)
		return
	}
	const rating = Math.round((stored || newRating()).rating)
	const numeric = (add.numericProperties || add.numeric_properties) as
		| { [key: string]: unknown }
		| undefined
	if (numeric && typeof numeric === 'object') numeric.rating = rating
	else add.numericProperties = { rating }
}
