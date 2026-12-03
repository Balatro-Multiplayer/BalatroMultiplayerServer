import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
	type LeaderboardRow,
	countLeaderboard,
	lastWeekSnapshotOn,
	leaderboardPage,
} from '../../infrastructure/gateways/stats.gateway.js'
import { createStatsTestApp } from './stats-app.js'

vi.mock('../../infrastructure/gateways/stats.gateway.js', () => ({
	countLeaderboard: vi.fn(),
	leaderboardPage: vi.fn(),
	lastWeekSnapshotOn: vi.fn(),
}))

const row = (rank: number, rankLastWeek: number | null): LeaderboardRow => ({
	rank,
	playerId: `p${rank}`,
	displayName: `Player ${rank}`,
	rating: 1500 - rank,
	wins: 30,
	losses: 10,
	gamesPlayed: 40,
	seasonBest: null,
	seasonBestText: null,
	rankLastWeek,
})

const board =
	'/api/stats/leaderboard?modId=MultiplayerPvP&gameMode=ranked&season=2'

beforeEach(() => {
	vi.mocked(countLeaderboard).mockResolvedValue(2)
	vi.mocked(leaderboardPage).mockResolvedValue([row(1, 3), row(2, null)])
	vi.mocked(lastWeekSnapshotOn).mockResolvedValue('2026-11-26')
})

describe('GET /api/stats/leaderboard', () => {
	it("answers each player's rank in last week's snapshot, and the snapshot's day", async () => {
		const { app } = createStatsTestApp()

		const res = await request(app).get(board)

		expect(res.status).toBe(200)
		expect(res.body.lastWeekOn).toBe('2026-11-26')
		expect(
			res.body.entries.map(
				(e: { rankLastWeek: number | null }) => e.rankLastWeek,
			),
		).toEqual([3, null])
		expect(vi.mocked(leaderboardPage).mock.calls[0][3]).toBe('2026-11-26')
	})

	it('answers no snapshot day when the board has none a week old', async () => {
		vi.mocked(lastWeekSnapshotOn).mockResolvedValue(null)
		const { app } = createStatsTestApp()

		const res = await request(app).get(board)

		expect(res.body.lastWeekOn).toBeNull()
		expect(vi.mocked(leaderboardPage).mock.calls[0][3]).toBeNull()
	})

	it('passes a minimum game count to the count and the page', async () => {
		const { app } = createStatsTestApp()

		await request(app).get(`${board}&minGames=50`)

		expect(vi.mocked(countLeaderboard).mock.calls[0][0].minGames).toBe(50)
		expect(vi.mocked(leaderboardPage).mock.calls[0][0].minGames).toBe(50)
	})

	it.each(['abc', '-5', ''])(
		'reads minGames=%s as no minimum',
		async (value) => {
			const { app } = createStatsTestApp()

			await request(app).get(`${board}&minGames=${value}`)

			expect(vi.mocked(countLeaderboard).mock.calls[0][0].minGames).toBe(0)
		},
	)
})
