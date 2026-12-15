import { describe, expect, it } from 'vitest'
import { EXPANDED, type Ladder } from './ladders.js'
import {
	leaderboardRoleFor,
	planRoleChanges,
	ratingRoleFor,
	rolesForLadder,
} from './rank-logic.js'

const seasons = { current: 3, previous: 2 }
// The rating and leaderboard rules alone, without the played role.
const RATED: Ladder = { ...EXPANDED, playedRole: undefined }
const settled = (rating: number, rank: number | null = null) => ({
	current: { gamesPlayed: 40, rating, rank },
	previous: null,
})

describe('ratingRoleFor', () => {
	it.each([
		[100, 'stone'],
		[499, 'stone'],
		[500, 'steel'],
		[699, 'steel'],
		[700, 'gold'],
		[899, 'gold'],
		[900, 'lucky'],
		[1099, 'lucky'],
		[1100, 'glass'],
		[2000, 'glass'],
	])('%i -> %s', (rating, role) => {
		expect(ratingRoleFor(rating, EXPANDED.ratingRoles)).toBe(role)
	})

	it('is null below every cutoff', () => {
		expect(ratingRoleFor(10, [{ role: 'steel', min: 500 }])).toBeNull()
	})
})

describe('leaderboardRoleFor', () => {
	it.each([
		[1, 'negative'],
		[2, 'polychrome'],
		[3, 'polychrome'],
		[4, 'holographic'],
		[10, 'holographic'],
		[11, 'foil'],
		[50, 'foil'],
		[51, null],
		[null, null],
	])('#%s -> %s', (rank, role) => {
		expect(leaderboardRoleFor(rank, EXPANDED.leaderboardRoles)).toBe(role)
	})
})

describe('rolesForLadder', () => {
	it('gives an unlinked member nothing', () => {
		expect(rolesForLadder(RATED, undefined, seasons)).toEqual([])
	})

	it('gives #1 one rating role and only Negative', () => {
		expect(rolesForLadder(RATED, settled(1400, 1), seasons)).toEqual([
			'glass',
			'negative',
		])
	})

	it('gives a rating role alone outside the top 50', () => {
		expect(rolesForLadder(RATED, settled(760, 300), seasons)).toEqual(['gold'])
	})

	it('waits for 5 games this season', () => {
		const four = {
			current: { gamesPlayed: 4, rating: 800, rank: null },
			previous: null,
		}
		const five = {
			current: { gamesPlayed: 5, rating: 800, rank: null },
			previous: null,
		}
		expect(rolesForLadder(RATED, four, seasons)).toEqual([])
		expect(rolesForLadder(RATED, five, seasons)).toEqual(['gold'])
	})

	it("keeps last season's rating role until 5 games this season", () => {
		const standing = {
			current: { gamesPlayed: 2, rating: 600, rank: 5 },
			previous: { gamesPlayed: 30, rating: 950 },
		}
		// No leaderboard role from the fallback: those follow the current board.
		expect(rolesForLadder(RATED, standing, seasons)).toEqual(['lucky'])
		expect(
			rolesForLadder(
				RATED,
				{ current: null, previous: standing.previous },
				seasons,
			),
		).toEqual(['lucky'])
	})

	it("reads last season's rating on last season's cutoffs", () => {
		const ladder: Ladder = {
			...RATED,
			ratingRolesBySeason: {
				2: [
					{ role: 'stone', min: 0 },
					{ role: 'glass', min: 920 },
				],
			},
		}
		const standing = {
			current: null,
			previous: { gamesPlayed: 30, rating: 950 },
		}
		expect(rolesForLadder(ladder, standing, seasons)).toEqual(['glass'])
	})

	it('gives nothing without 5 games last season or this one', () => {
		const standing = {
			current: { gamesPlayed: 1, rating: 700, rank: null },
			previous: { gamesPlayed: 4, rating: 900 },
		}
		expect(rolesForLadder(RATED, standing, seasons)).toEqual([])
	})

	it('gives nothing from previous data in the first season', () => {
		const standing = {
			current: null,
			previous: { gamesPlayed: 30, rating: 900 },
		}
		expect(
			rolesForLadder(RATED, standing, { current: 1, previous: null }),
		).toEqual([])
	})
})

describe('Ranked Gamer (the played role)', () => {
	const started = new Date('2026-12-01T00:00:00Z')
	const withStart = { current: 3, previous: 2, currentStartedAt: started }
	const day = (n: number) => new Date(started.getTime() + n * 86_400_000)
	const lastSeasonOnly = {
		current: null,
		previous: { gamesPlayed: 1, rating: 600 },
	}

	it('comes with one game this season, before placement', () => {
		const one = {
			current: { gamesPlayed: 1, rating: 600, rank: null },
			previous: null,
		}
		expect(rolesForLadder(EXPANDED, one, withStart, day(30))).toEqual([
			'ranked_gamer',
		])
	})

	it('comes on top of the rating and leaderboard roles', () => {
		expect(
			rolesForLadder(EXPANDED, settled(1400, 1), withStart, day(30)),
		).toEqual(['glass', 'negative', 'ranked_gamer'])
	})

	it('needs a game: a linked member with none gets nothing', () => {
		const none = {
			current: { gamesPlayed: 0, rating: 600, rank: null },
			previous: { gamesPlayed: 0, rating: 600 },
		}
		expect(rolesForLadder(EXPANDED, none, withStart, day(1))).toEqual([])
	})

	it('counts last season while this season is under 7 days old', () => {
		expect(rolesForLadder(EXPANDED, lastSeasonOnly, withStart, day(0))).toEqual(
			['ranked_gamer'],
		)
		expect(
			rolesForLadder(EXPANDED, lastSeasonOnly, withStart, day(6.99)),
		).toEqual(['ranked_gamer'])
	})

	it('drops last season at 7 days', () => {
		expect(rolesForLadder(EXPANDED, lastSeasonOnly, withStart, day(7))).toEqual(
			[],
		)
	})

	it('gives no grace when the season start is unknown or there was no last season', () => {
		expect(rolesForLadder(EXPANDED, lastSeasonOnly, seasons, day(1))).toEqual(
			[],
		)
		expect(
			rolesForLadder(
				EXPANDED,
				lastSeasonOnly,
				{ current: 1, previous: null, currentStartedAt: started },
				day(1),
			),
		).toEqual([])
	})

	it('never goes to an unlinked member', () => {
		expect(rolesForLadder(EXPANDED, undefined, withStart, day(1))).toEqual([])
	})
})

describe('planRoleChanges', () => {
	const managed = new Set(['gold', 'steel', 'foil'])

	it('adds and removes managed roles only', () => {
		expect(
			planRoleChanges(['steel', 'mod', 'booster'], ['gold', 'foil'], managed),
		).toEqual({
			add: ['gold', 'foil'],
			remove: ['steel'],
		})
	})

	it('strips every managed role from an unlinked member and nothing else', () => {
		expect(planRoleChanges(['gold', 'foil', 'mod'], [], managed)).toEqual({
			add: [],
			remove: ['gold', 'foil'],
		})
	})

	it('never adds a role outside the managed set', () => {
		expect(planRoleChanges([], ['mod'], managed)).toEqual({
			add: [],
			remove: [],
		})
	})

	it('changes nothing when roles already match', () => {
		expect(planRoleChanges(['gold', 'mod'], ['gold'], managed)).toEqual({
			add: [],
			remove: [],
		})
	})
})
