// The instant queue ranges: per ranked queue (mod and game mode), the rating
// at or above which (floor) and at or below which (ceiling) a player queues
// among everyone in that range at once, plus how long such a player waits
// before the range opens up (multiplier of the time the normal window would
// need to reach the range's edge). The floor can instead be set as the top N
// players of the queue's leaderboard: Nakama then works out the rating of the
// Nth player each time someone queues. Pure: the route and the gateway use it.

import { BOARD_NAMES, type BoardMods, boardName } from '@bmp/types'

export interface InstantRange {
	// The queue's ranges apply only while on; the values are kept when off.
	enabled: boolean
	// null: no range on that side.
	floor: number | null
	ceiling: number | null
	floorMultiplier: number
	ceilingMultiplier: number
	// The floor as the top N players of the leaderboard (floor is then null);
	// null: the floor is a rating, or not set.
	floorTopN: number | null
}

export const MAX_RANGE_RATING = 10000
// Nakama's own bound (nakama/src/config.ts MAX_TOP_N).
export const MAX_TOP_N = 1000
export const MIN_MULTIPLIER = 0.1
export const MAX_MULTIPLIER = 10

export const EMPTY_RANGE: InstantRange = {
	enabled: false,
	floor: null,
	ceiling: null,
	floorMultiplier: 1,
	ceilingMultiplier: 1,
	floorTopN: null,
}

// Until staff save a range for it, a ranked board's queue lets its top 100
// queue among each other at once. Any other queue has no range.
export const DEFAULT_TOP_N = 100

export function defaultRange(modId: string, gameMode: string): InstantRange {
	return boardName(modId, gameMode) === undefined
		? { ...EMPTY_RANGE }
		: { ...EMPTY_RANGE, enabled: true, floorTopN: DEFAULT_TOP_N }
}

const NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/

export const isQueueName = (value: unknown): value is string =>
	typeof value === 'string' && NAME_PATTERN.test(value)

// The key Nakama's config holds a queue's range under.
export const rangeKey = (modId: string, gameMode: string): string =>
	`${modId}:${gameMode}`

export const isSet = (range: InstantRange): boolean =>
	range.floor !== null || range.ceiling !== null || range.floorTopN !== null

// A range that Nakama and the mod act on: on, with an edge.
export const isActive = (range: InstantRange): boolean =>
	range.enabled && isSet(range)

// Every range Nakama and the mod act on, keyed as Nakama's config keys them:
// each ranked board's default, replaced by the saved range where staff saved
// one (a saved range that is off turns the default off too).
export function activeRanges(
	saved: { modId: string; gameMode: string; range: InstantRange }[],
): Record<string, InstantRange> {
	const all: Record<string, InstantRange> = {}
	for (const [modId, mod] of Object.entries(BOARD_NAMES as BoardMods))
		for (const gameMode of Object.keys(mod.modes))
			all[rangeKey(modId, gameMode)] = defaultRange(modId, gameMode)
	for (const s of saved) all[rangeKey(s.modId, s.gameMode)] = s.range
	const out: Record<string, InstantRange> = {}
	for (const [key, range] of Object.entries(all))
		if (isActive(range)) out[key] = range
	return out
}

function parseEdge(
	value: unknown,
	name: string,
): { ok: true; value: number | null } | { ok: false; message: string } {
	if (value === null || value === undefined) return { ok: true, value: null }
	if (
		typeof value !== 'number' ||
		!Number.isInteger(value) ||
		value < 0 ||
		value > MAX_RANGE_RATING
	)
		return {
			ok: false,
			message: `${name} must be a whole rating from 0 to ${MAX_RANGE_RATING}, or empty`,
		}
	return { ok: true, value }
}

function parseTopN(
	value: unknown,
): { ok: true; value: number | null } | { ok: false; message: string } {
	if (value === null || value === undefined) return { ok: true, value: null }
	if (
		typeof value !== 'number' ||
		!Number.isInteger(value) ||
		value < 1 ||
		value > MAX_TOP_N
	)
		return {
			ok: false,
			message: `floorTopN must be a whole number from 1 to ${MAX_TOP_N}, or empty`,
		}
	return { ok: true, value }
}

function parseMultiplier(
	value: unknown,
	name: string,
): { ok: true; value: number } | { ok: false; message: string } {
	if (value === null || value === undefined) return { ok: true, value: 1 }
	if (
		typeof value !== 'number' ||
		!Number.isFinite(value) ||
		value < MIN_MULTIPLIER ||
		value > MAX_MULTIPLIER
	)
		return {
			ok: false,
			message: `${name} must be from ${MIN_MULTIPLIER} to ${MAX_MULTIPLIER}`,
		}
	return { ok: true, value: Math.round(value * 100) / 100 }
}

export type RangeCheck =
	| { ok: true; range: InstantRange }
	| { ok: false; message: string }

// A request body as a range: whole-number edges (or null), a floor as a
// rating or a top N but not both, multipliers, and a ceiling that sits below
// a rating floor.
export function parseRange(body: unknown): RangeCheck {
	if (typeof body !== 'object' || body === null || Array.isArray(body))
		return { ok: false, message: 'Body must be an object' }
	const b = body as Record<string, unknown>
	const floor = parseEdge(b.floor, 'floor')
	if (!floor.ok) return floor
	const ceiling = parseEdge(b.ceiling, 'ceiling')
	if (!ceiling.ok) return ceiling
	const floorTopN = parseTopN(b.floorTopN)
	if (!floorTopN.ok) return floorTopN
	if (floor.value !== null && floorTopN.value !== null)
		return {
			ok: false,
			message: 'Set the floor as a rating or as a top N, not both',
		}
	const floorMultiplier = parseMultiplier(b.floorMultiplier, 'floorMultiplier')
	if (!floorMultiplier.ok) return floorMultiplier
	const ceilingMultiplier = parseMultiplier(
		b.ceilingMultiplier,
		'ceilingMultiplier',
	)
	if (!ceilingMultiplier.ok) return ceilingMultiplier
	if (b.enabled !== undefined && typeof b.enabled !== 'boolean')
		return { ok: false, message: 'enabled must be true or false' }
	if (
		floor.value !== null &&
		ceiling.value !== null &&
		ceiling.value >= floor.value
	)
		return { ok: false, message: 'The ceiling must be below the floor' }
	return {
		ok: true,
		range: {
			enabled: b.enabled === true,
			floor: floor.value,
			ceiling: ceiling.value,
			floorMultiplier: floorMultiplier.value,
			ceilingMultiplier: ceilingMultiplier.value,
			floorTopN: floorTopN.value,
		},
	}
}
