import { describe, expect, it } from 'vitest'
import {
	DEFAULT_TOP_N,
	EMPTY_RANGE,
	activeRanges,
	defaultRange,
	parseRange,
	rangeKey,
} from './ranges.js'

describe('parseRange', () => {
	it('takes empty edges and a default multiplier of 1', () => {
		expect(parseRange({})).toEqual({
			ok: true,
			range: {
				enabled: false,
				floor: null,
				ceiling: null,
				floorMultiplier: 1,
				ceilingMultiplier: 1,
				floorTopN: null,
			},
		})
	})

	it('takes a floor, a ceiling and multipliers', () => {
		expect(
			parseRange({
				enabled: true,
				floor: 1200,
				ceiling: 400,
				floorMultiplier: 1.5,
				ceilingMultiplier: 0.5,
			}),
		).toEqual({
			ok: true,
			range: {
				enabled: true,
				floor: 1200,
				ceiling: 400,
				floorMultiplier: 1.5,
				ceilingMultiplier: 0.5,
				floorTopN: null,
			},
		})
	})

	it('takes a top N floor in place of a rating floor', () => {
		const parsed = parseRange({ floorTopN: 100, ceiling: 400 })
		expect(parsed.ok && parsed.range).toMatchObject({
			floor: null,
			ceiling: 400,
			floorTopN: 100,
		})
		expect(parseRange({ floorTopN: null }).ok).toBe(true)
		expect(parseRange({ floor: 1200, floorTopN: 100 }).ok).toBe(false)
		for (const floorTopN of [0, 1001, 1.5, '100'])
			expect(parseRange({ floorTopN }).ok).toBe(false)
	})

	it('refuses an edge that is not a whole rating in range', () => {
		for (const floor of [1200.5, -1, 10001, '1200', Number.NaN])
			expect(parseRange({ floor }).ok).toBe(false)
		expect(parseRange({ ceiling: 'x' }).ok).toBe(false)
	})

	it('refuses a ceiling at or above the floor', () => {
		expect(parseRange({ floor: 800, ceiling: 800 }).ok).toBe(false)
		expect(parseRange({ floor: 800, ceiling: 900 }).ok).toBe(false)
		expect(parseRange({ floor: 801, ceiling: 800 }).ok).toBe(true)
	})

	it('refuses a multiplier out of range', () => {
		expect(parseRange({ floorMultiplier: 0 }).ok).toBe(false)
		expect(parseRange({ ceilingMultiplier: 11 }).ok).toBe(false)
		expect(parseRange({ floorMultiplier: '2' }).ok).toBe(false)
	})

	it('refuses an enabled that is not true or false', () => {
		expect(parseRange({ enabled: 'yes' }).ok).toBe(false)
	})

	it('refuses a body that is not an object', () => {
		expect(parseRange(null).ok).toBe(false)
		expect(parseRange([]).ok).toBe(false)
	})
})

describe('rangeKey', () => {
	it('joins mod and mode', () => {
		expect(rangeKey('MultiplayerPvP', 'standard')).toBe(
			'MultiplayerPvP:standard',
		)
	})
})

describe('defaultRange', () => {
	it('lets the top 100 of a ranked board queue among each other at once', () => {
		expect(defaultRange('MultiplayerPvP', 'pvp_ranked_expanded')).toEqual({
			...EMPTY_RANGE,
			enabled: true,
			floorTopN: DEFAULT_TOP_N,
		})
		expect(DEFAULT_TOP_N).toBe(100)
	})

	it('gives no range to a queue that is not a ranked board', () => {
		expect(defaultRange('M', 'standard')).toEqual(EMPTY_RANGE)
	})
})

describe('activeRanges', () => {
	it('holds every ranked board at its default when nothing is saved', () => {
		const all = activeRanges([])
		expect(Object.keys(all)).toHaveLength(7)
		expect(all['MultiplayerPvP:pvp_ranked_vanilla']?.floorTopN).toBe(100)
		expect(all['MultiplayerSPDRN:spdrn_gold_stake_single']?.enabled).toBe(true)
	})

	it('lets a saved range replace the default, or turn it off', () => {
		const rating = { ...EMPTY_RANGE, enabled: true, floor: 1200 }
		const all = activeRanges([
			{
				modId: 'MultiplayerPvP',
				gameMode: 'pvp_ranked_vanilla',
				range: rating,
			},
			{
				modId: 'MultiplayerPvP',
				gameMode: 'pvp_ranked_expanded',
				range: { ...EMPTY_RANGE, floorTopN: 100 },
			},
			{ modId: 'M', gameMode: 'standard', range: rating },
		])
		expect(all['MultiplayerPvP:pvp_ranked_vanilla']).toEqual(rating)
		expect(all['MultiplayerPvP:pvp_ranked_expanded']).toBeUndefined()
		expect(all['M:standard']).toEqual(rating)
		expect(Object.keys(all)).toHaveLength(7)
	})
})
