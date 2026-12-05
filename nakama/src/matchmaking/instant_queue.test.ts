import { describe, expect, it } from 'vitest'
import {
	DEFAULT_CONFIG,
	instantRangesOf,
	mergeConfig,
	writeConfig,
} from '../config'
import { RATINGS_COLLECTION } from '../lobby/protocol'
import { fakeLogger, fakeNk, playerCtx, serverCtx } from '../testing/fake_nk'
import {
	NO_RANGE,
	rangeFor,
	rpcQueueRanges,
	stampRating,
} from './instant_queue'

const RANGE = {
	floor: 1200,
	ceiling: 400,
	floorMultiplier: 1.5,
	ceilingMultiplier: 1,
	floorTopN: null,
}
// What the mod is answered: the range without floorTopN.
const { floorTopN: _topN, ...ANSWER } = RANGE

describe('instantRangesOf', () => {
	it('keeps valid ranges and drops invalid ones', () => {
		expect(
			instantRangesOf({
				'M:standard': RANGE,
				'M:floor_only': {
					floor: 900,
					ceiling: null,
					floorMultiplier: 1,
					ceilingMultiplier: 1,
				},
				'M:empty': {
					floor: null,
					ceiling: null,
					floorMultiplier: 1,
					ceilingMultiplier: 1,
				},
				'M:crossed': {
					floor: 500,
					ceiling: 500,
					floorMultiplier: 1,
					ceilingMultiplier: 1,
				},
				'M:fraction': {
					floor: 500.5,
					ceiling: null,
					floorMultiplier: 1,
					ceilingMultiplier: 1,
				},
				'M:slow': {
					floor: 500,
					ceiling: null,
					floorMultiplier: 0,
					ceilingMultiplier: 1,
				},
				'has space': RANGE,
				'M:junk': 7,
			}),
		).toEqual({
			'M:standard': RANGE,
			'M:floor_only': {
				floor: 900,
				ceiling: null,
				floorMultiplier: 1,
				ceilingMultiplier: 1,
				floorTopN: null,
			},
		})
	})

	it('keeps a top N floor, which wins over a rating floor', () => {
		const top = (floorTopN: unknown, floor: unknown = null) => ({
			floor,
			ceiling: 400,
			floorMultiplier: 1,
			ceilingMultiplier: 1,
			floorTopN,
		})
		expect(
			instantRangesOf({
				'M:top': top(100),
				'M:both': top(100, 1500),
				'M:alone': { ...top(1), ceiling: null },
				'M:zero': top(0),
				'M:many': top(1001),
				'M:fraction': top(1.5),
				'M:text': top('100'),
			}),
		).toEqual({
			'M:top': top(100),
			'M:both': top(100),
			'M:alone': { ...top(1), ceiling: null },
		})
	})

	it('refuses a value that is not a map', () => {
		expect(instantRangesOf(undefined)).toBeNull()
		expect(instantRangesOf([RANGE])).toBeNull()
		expect(instantRangesOf('x')).toBeNull()
	})
})

describe('server config', () => {
	it('takes the ranges from the API push and keeps them across a push without them', () => {
		const pushed = mergeConfig(DEFAULT_CONFIG, {
			instantQueue: { 'M:standard': RANGE },
		})
		expect(pushed.instantQueue).toEqual({ 'M:standard': RANGE })
		expect(mergeConfig(pushed, { chatEnabled: false }).instantQueue).toEqual({
			'M:standard': RANGE,
		})
		expect(mergeConfig(pushed, { instantQueue: {} }).instantQueue).toEqual({})
		expect(mergeConfig(pushed, { instantQueue: 'bad' }).instantQueue).toEqual({
			'M:standard': RANGE,
		})
	})
})

describe('rangeFor', () => {
	it("is the queue's range, or none", () => {
		const config = mergeConfig(DEFAULT_CONFIG, {
			instantQueue: { 'M:standard': RANGE },
		})
		expect(rangeFor(config, 'M', 'standard')).toEqual(RANGE)
		expect(rangeFor(config, 'M', 'other')).toBe(NO_RANGE)
		expect(rangeFor(config, 'N', 'standard')).toBe(NO_RANGE)
	})
})

describe('queue_ranges', () => {
	const call = (nk: any, body: object, ctx = playerCtx('u1')) =>
		JSON.parse(rpcQueueRanges(ctx, fakeLogger, nk, JSON.stringify(body)))

	it('answers a player with the range of the queue', () => {
		const nk = fakeNk()
		writeConfig(
			nk as any,
			mergeConfig(DEFAULT_CONFIG, { instantQueue: { 'M:standard': RANGE } }),
		)
		expect(call(nk, { modId: 'M', mode: 'standard' })).toEqual(ANSWER)
		const { floorTopN: _none, ...noRange } = NO_RANGE
		expect(call(nk, { modId: 'M', mode: 'other' })).toEqual(noRange)
	})

	// A board of the given scores, highest first, served in pages as Nakama does.
	const withBoard = (scores: number[], board = 'M:standard:3') => {
		const nk = fakeNk()
		const asked: number[] = []
		;(nk as any).leaderboardRecordsList = (id: string, _owners: unknown, limit: number, cursor: string) => {
			if (id !== board) throw new Error('no board')
			asked.push(limit)
			const from = cursor ? Number(cursor) : 0
			const records = scores.slice(from, from + limit).map((score) => ({ score }))
			const next = from + limit < scores.length ? String(from + limit) : ''
			return { records, nextCursor: next }
		}
		writeConfig(
			nk as any,
			mergeConfig(DEFAULT_CONFIG, {
				season: 3,
				instantQueue: { 'M:standard': { ...RANGE, floor: null, floorTopN: 2 } },
			}),
		)
		return { nk, asked }
	}
	const topN = (nk: any, n: number, ceiling: number | null = 400) =>
		writeConfig(
			nk,
			mergeConfig(DEFAULT_CONFIG, {
				season: 3,
				instantQueue: { 'M:standard': { ...RANGE, floor: null, ceiling, floorTopN: n } },
			}),
		)

	it("answers a top N floor with the rating of the board's Nth player", () => {
		const { nk } = withBoard([1900, 1650, 1500, 1200])
		expect(call(nk, { modId: 'M', mode: 'standard' })).toEqual({ ...ANSWER, floor: 1650 })
		topN(nk, 3)
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBe(1500)
	})

	it('takes everyone on a board with fewer than N players', () => {
		const { nk } = withBoard([1900, 1650.7])
		topN(nk, 100)
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBe(1650)
	})

	it('reads a large N in pages of 100', () => {
		const scores = Array.from({ length: 250 }, (_, i) => 3000 - i)
		const { nk, asked } = withBoard(scores)
		topN(nk, 230)
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBe(3000 - 229)
		expect(asked).toEqual([100, 100, 30])
	})

	it('has no floor with an empty board or none at all', () => {
		const { nk } = withBoard([])
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBeNull()
		const other = withBoard([1900], 'M:other:3').nk
		expect(call(other, { modId: 'M', mode: 'standard' })).toEqual({ ...ANSWER, floor: null })
	})

	it('keeps a top N floor above the ceiling', () => {
		const { nk } = withBoard([900, 400, 300])
		topN(nk, 3)
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBe(401)
		topN(nk, 3, null)
		expect(call(nk, { modId: 'M', mode: 'standard' }).floor).toBe(300)
	})

	it('needs a player and a queue', () => {
		const nk = fakeNk()
		expect(() =>
			call(nk, { modId: 'M', mode: 'standard' }, serverCtx()),
		).toThrow()
		expect(() => call(nk, { modId: 'M' })).toThrow()
		expect(() => call(nk, { modId: 'M x', mode: 'standard' })).toThrow()
	})
})

describe('stampRating', () => {
	it("sets the ticket's rating to the stored one, and 600 for an unrated player", () => {
		const nk = fakeNk()
		writeConfig(nk as any, { ...DEFAULT_CONFIG, season: 2 })
		nk.storageWrite([
			{
				collection: RATINGS_COLLECTION,
				key: 'M:standard:2',
				userId: 'u1',
				value: {
					rating: 1534,
					wins: 3,
					losses: 1,
					gamesPlayed: 9,
					seasonBest: null,
					lastMatchAt: Date.now(),
				},
			},
		])
		const forged = { numericProperties: { rating: 3000 }, stringProperties: {} }
		stampRating(nk as any, fakeLogger, 'u1', forged, 'M', 'standard')
		expect(forged.numericProperties.rating).toBe(1534)
		const bare: { [key: string]: unknown } = {}
		stampRating(nk as any, fakeLogger, 'u2', bare, 'M', 'standard')
		expect(bare.numericProperties).toEqual({ rating: 600 })
	})

	it('logs and keeps the ticket as sent when the storage read throws', () => {
		const nk = fakeNk()
		;(nk as any).storageRead = () => {
			throw new Error('storage down')
		}
		const ticket = { numericProperties: { rating: 1300 } }
		expect(() => stampRating(nk as any, fakeLogger, 'u1', ticket, 'M', 'standard')).not.toThrow()
		expect(ticket.numericProperties.rating).toBe(1300)
	})
})
