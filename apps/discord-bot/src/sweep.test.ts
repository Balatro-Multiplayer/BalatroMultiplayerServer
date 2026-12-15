import { describe, expect, it, vi } from 'vitest'
import { EXPANDED, RANKED_GAMER } from './ladders.js'
import type { MemberStanding } from './rank-logic.js'
import type { FetchStandings } from './standings-client.js'
import {
	type GuildMemberInfo,
	type GuildPort,
	runSweep,
	syncSome,
} from './sweep.js'

const roleIds: Record<string, string> = {
	stone: 'r-stone',
	steel: 'r-steel',
	gold: 'r-gold',
	lucky: 'r-lucky',
	glass: 'r-glass',
	negative: 'r-negative',
	polychrome: 'r-polychrome',
	holographic: 'r-holographic',
	foil: 'r-foil',
}

function fakeGuild(members: GuildMemberInfo[]) {
	const calls: string[] = []
	const guild: GuildPort = {
		listMembers: async () => members,
		cachedMembers: () => members,
		addRole: vi.fn(async (m: string, r: string) => {
			calls.push(`+${m}:${r}`)
		}),
		removeRole: vi.fn(async (m: string, r: string) => {
			calls.push(`-${m}:${r}`)
		}),
	}
	return { guild, calls }
}

// Like the API: player ids are `p-<discord id>`, and the top list (only when
// asked for) puts each ranked player at their place (others fill the gaps).
function standingsOf(players: Record<string, MemberStanding>): FetchStandings {
	return async (req) => {
		const top: string[] = []
		for (const [id, s] of Object.entries(players))
			if (s.current?.rank != null) top[s.current.rank - 1] = `p-${id}`
		return {
			season: 3,
			previousSeason: 2,
			players: Object.fromEntries(
				Object.entries(players)
					.filter(([id]) => req.discordIds.includes(id))
					.map(([id, { current, previous }]) => [
						id,
						{
							playerId: `p-${id}`,
							current: current && {
								gamesPlayed: current.gamesPlayed,
								rating: current.rating,
							},
							previous,
						},
					]),
			),
			top:
				req.topN > 0
					? Array.from(top, (p, i) => p ?? `p-someone-${i + 1}`)
					: [],
		}
	}
}

const settled = (
	rating: number,
	rank: number | null = null,
): MemberStanding => ({
	current: { gamesPlayed: 40, rating, rank },
	previous: null,
})

const base = {
	ladders: [EXPANDED],
	roleIds,
	sleep: async () => {},
	log: () => {},
}

describe('runSweep', () => {
	it('promotes, strips the unlinked and leaves other roles alone', async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: ['r-steel', 'mod'] },
			{ id: 'bob', name: 'bob', roleIds: ['r-gold', 'r-foil', 'booster'] },
			{ id: 'cara', name: 'cara', roleIds: ['r-gold'] },
		])
		const summary = await runSweep({
			...base,
			guild,
			dryRun: false,
			fetchStandings: standingsOf({
				alice: settled(760, 20),
				cara: settled(760),
			}),
		})
		// Members in a batch run side by side; each member's removes come first.
		expect(calls.filter((c) => c.includes('alice'))).toEqual([
			'-alice:r-steel',
			'+alice:r-gold',
			'+alice:r-foil',
		])
		expect(calls.filter((c) => c.includes('bob'))).toEqual([
			'-bob:r-gold',
			'-bob:r-foil',
		])
		expect(calls).toHaveLength(5)
		expect(summary).toMatchObject({
			membersChecked: 3,
			linked: 2,
			membersChanged: 2,
			rolesAdded: 2,
			rolesRemoved: 3,
			errors: 0,
		})
	})

	it('changes nothing in a dry run but logs and counts the plan', async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: ['r-steel'] },
		])
		const lines: string[] = []
		const summary = await runSweep({
			...base,
			guild,
			dryRun: true,
			log: (l) => lines.push(l),
			fetchStandings: standingsOf({ alice: settled(760) }),
		})
		expect(calls).toEqual([])
		expect(lines).toEqual([
			'[discord-bot] [dry-run] alice (alice): +Gold -Steel',
		])
		expect(summary).toMatchObject({
			dryRun: true,
			membersChanged: 1,
			rolesAdded: 1,
			rolesRemoved: 1,
		})
	})

	it('gives Ranked Gamer for ranked games on any board, last season counting for 7 days', async () => {
		const members = [
			{ id: 'new', name: 'new', roleIds: [] },
			{ id: 'other', name: 'other', roleIds: [] },
			{ id: 'old', name: 'old', roleIds: ['r-ranked_gamer'] },
			{ id: 'none', name: 'none', roleIds: ['r-ranked_gamer'] },
		]
		const fetchStandings: FetchStandings = async () => ({
			season: 3,
			previousSeason: 2,
			seasonStartedAt: '2026-12-01T00:00:00.000Z',
			players: {
				// One Expanded game this season, not placed yet.
				new: {
					playerId: 'p-new',
					current: { gamesPlayed: 1, rating: 600 },
					previous: null,
					rankedGames: { current: 1, previous: 0 },
				},
				// No Expanded row at all: plays only other ranked boards.
				other: {
					playerId: 'p-other',
					current: null,
					previous: null,
					rankedGames: { current: 4, previous: 0 },
				},
				// Played ranked last season only.
				old: {
					playerId: 'p-old',
					current: null,
					previous: null,
					rankedGames: { current: 0, previous: 3 },
				},
				// Linked, but never played ranked.
				none: {
					playerId: 'p-none',
					current: null,
					previous: null,
					rankedGames: { current: 0, previous: 0 },
				},
			},
			top: [],
		})
		const sweep = async (now: string) => {
			const { guild, calls } = fakeGuild(members)
			await runSweep({
				...base,
				playedRole: RANKED_GAMER,
				roleIds: { ...roleIds, ranked_gamer: 'r-ranked_gamer' },
				guild,
				dryRun: false,
				fetchStandings,
				now: () => new Date(now),
			})
			return calls.sort()
		}
		// Day 3: last season still counts.
		expect(await sweep('2026-12-04T00:00:00Z')).toEqual([
			'+new:r-ranked_gamer',
			'+other:r-ranked_gamer',
			'-none:r-ranked_gamer',
		])
		// Day 8: it no longer does.
		expect(await sweep('2026-12-09T00:00:00Z')).toEqual([
			'+new:r-ranked_gamer',
			'+other:r-ranked_gamer',
			'-none:r-ranked_gamer',
			'-old:r-ranked_gamer',
		])
	})

	it("falls back to the ladder's own games with an API that sends no ranked totals", async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: [] },
		])
		await runSweep({
			...base,
			playedRole: RANKED_GAMER,
			roleIds: { ...roleIds, ranked_gamer: 'r-ranked_gamer' },
			guild,
			dryRun: false,
			fetchStandings: standingsOf({
				alice: {
					current: { gamesPlayed: 2, rating: 600, rank: null },
					previous: null,
				},
			}),
		})
		expect(calls).toEqual(['+alice:r-ranked_gamer'])
	})

	it('gives no Ranked Gamer without the playedRole option', async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: [] },
		])
		await runSweep({
			...base,
			roleIds: { ...roleIds, ranked_gamer: 'r-ranked_gamer' },
			guild,
			dryRun: false,
			fetchStandings: standingsOf({
				alice: {
					current: { gamesPlayed: 2, rating: 600, rank: null },
					previous: null,
				},
			}),
		})
		expect(calls).toEqual([])
	})

	it('changes nothing when the standings request fails', async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: ['r-gold'] },
		])
		const fetchStandings: FetchStandings = async () => {
			throw new Error('HTTP 503')
		}
		await expect(
			runSweep({ ...base, guild, dryRun: false, fetchStandings }),
		).rejects.toThrow('HTTP 503')
		expect(calls).toEqual([])
	})

	it('aborts if the season changes between requests', async () => {
		const members = Array.from({ length: 1001 }, (_, i) => ({
			id: `m${i}`,
			name: `m${i}`,
			roleIds: ['r-gold'],
		}))
		const { guild, calls } = fakeGuild(members)
		let season = 3
		const fetchStandings: FetchStandings = async () => ({
			season: season++,
			previousSeason: 2,
			players: {},
			top: [],
		})
		await expect(
			runSweep({ ...base, guild, dryRun: false, fetchStandings }),
		).rejects.toThrow('season changed')
		expect(calls).toEqual([])
	})

	it('asks for at most 1000 ids per request and the top 50 once', async () => {
		const members = Array.from({ length: 2500 }, (_, i) => ({
			id: `m${i}`,
			name: `m${i}`,
			roleIds: [],
		}))
		const { guild } = fakeGuild(members)
		const fetchStandings = vi.fn(standingsOf({}))
		await runSweep({ ...base, guild, dryRun: true, fetchStandings })
		expect(fetchStandings.mock.calls.map(([r]) => r.discordIds.length)).toEqual(
			[1000, 1000, 500],
		)
		expect(fetchStandings.mock.calls[0][0]).toMatchObject({
			modId: 'MultiplayerPvP',
			gameMode: 'ranked:pvp_ranked_expanded',
			topN: 50,
		})
		expect(fetchStandings.mock.calls.map(([r]) => r.topN)).toEqual([50, 0, 0])
	})

	it("ranks every member from the first request's top list", async () => {
		// m1000 is in the second request. A match between the requests moved
		// them to #1, but the first request's list still has m0 there.
		const members = Array.from({ length: 1001 }, (_, i) => ({
			id: `m${i}`,
			name: `m${i}`,
			roleIds: [] as string[],
		}))
		const { guild, calls } = fakeGuild(members)
		const fetchStandings: FetchStandings = async (req) => {
			const first = req.discordIds.includes('m0')
			const id = first ? 'm0' : 'm1000'
			return {
				season: 3,
				previousSeason: 2,
				players: {
					[id]: {
						playerId: `p-${id}`,
						current: { gamesPlayed: 40, rating: 1300 },
						previous: null,
					},
				},
				top: first ? ['p-m0', 'p-m1000'] : [],
			}
		}
		await runSweep({ ...base, guild, dryRun: false, fetchStandings })
		expect(calls.filter((c) => c.endsWith('r-negative'))).toEqual([
			'+m0:r-negative',
		])
		expect(calls).toContain('+m1000:r-polychrome')
	})

	it('changes 5 members at a time with a pause between batches', async () => {
		const members = Array.from({ length: 12 }, (_, i) => ({
			id: `m${i}`,
			name: `m${i}`,
			roleIds: ['r-gold'],
		}))
		const { guild } = fakeGuild(members)
		const sleep = vi.fn(async () => {})
		await runSweep({
			...base,
			guild,
			dryRun: false,
			sleep,
			fetchStandings: standingsOf({}),
		})
		expect(sleep.mock.calls).toEqual([[2000], [2000]])
	})

	it('skips members who left and counts other errors', async () => {
		const { guild } = fakeGuild([
			{ id: 'gone', name: 'gone', roleIds: ['r-gold'] },
			{ id: 'stuck', name: 'stuck', roleIds: ['r-gold'] },
			{ id: 'fine', name: 'fine', roleIds: ['r-gold'] },
		])
		guild.removeRole = async (member) => {
			if (member === 'gone')
				throw Object.assign(new Error('Unknown Member'), { code: 10007 })
			if (member === 'stuck')
				throw Object.assign(new Error('Missing Permissions'), { code: 50013 })
		}
		const summary = await runSweep({
			...base,
			guild,
			dryRun: false,
			fetchStandings: standingsOf({}),
		})
		expect(summary).toMatchObject({
			errors: 1,
			failedMemberIds: ['stuck'],
			membersChanged: 1,
			rolesRemoved: 1,
		})
	})

	it('records which player each linked member is', async () => {
		const { guild } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: [] },
			{ id: 'bob', name: 'bob', roleIds: [] },
		])
		const links = new Map([['gone', 'p-gone']])
		await runSweep({
			...base,
			guild,
			dryRun: true,
			links,
			fetchStandings: standingsOf({ alice: settled(700) }),
		})
		expect(links).toEqual(new Map([['alice', 'p-alice']]))
	})

	it('keeps the last links when the standings read fails', async () => {
		const { guild } = fakeGuild([{ id: 'alice', name: 'alice', roleIds: [] }])
		const links = new Map([['alice', 'p-alice']])
		await expect(
			runSweep({
				...base,
				guild,
				dryRun: true,
				links,
				fetchStandings: async () => {
					throw new Error('HTTP 503')
				},
			}),
		).rejects.toThrow('HTTP 503')
		expect(links).toEqual(new Map([['alice', 'p-alice']]))
	})
})

describe('syncSome', () => {
	it('checks only the members asked for, from the cache', async () => {
		const { guild, calls } = fakeGuild([
			{ id: 'alice', name: 'alice', roleIds: ['r-steel'] },
			{ id: 'bob', name: 'bob', roleIds: ['r-gold'] },
		])
		const fetchStandings = vi.fn(standingsOf({ alice: settled(760) }))
		const links = new Map([
			['alice', 'p-alice'],
			['bob', 'p-bob'],
		])
		const summary = await syncSome(
			{ ...base, guild, dryRun: false, fetchStandings, links },
			['alice', 'not-cached'],
		)
		expect(calls).toEqual(['-alice:r-steel', '+alice:r-gold'])
		expect(fetchStandings.mock.calls[0][0].discordIds).toEqual(['alice'])
		expect(summary.membersChecked).toBe(1)
		// Bob wasn't checked, so his link stays.
		expect(links.get('bob')).toBe('p-bob')
	})
})
