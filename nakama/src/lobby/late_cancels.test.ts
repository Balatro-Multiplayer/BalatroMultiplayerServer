import { describe, expect, it } from 'vitest'
import { LATE_CANCEL_WINDOW_MS } from '../actions/cancel'
import { fakeLogger, fakeNk, playerCtx } from '../testing/fake_nk'
import { LATE_CANCELS_COLLECTION, readLateCancels, recordLateCancel } from './late_cancels'
import { lobbyMatchInit, lobbyMatchJoin } from './match'
import { PVP_MOD_ID } from '../standing/pvp_version'

describe('late cancels in storage', () => {
	it('count for each player for a week, then are dropped', () => {
		const nk: any = fakeNk()
		recordLateCancel(nk, ['a', 'b'], 'r1', 1000)
		recordLateCancel(nk, ['a'], 'r2', 5000)
		expect(readLateCancels(nk, 'a', 6000)).toEqual([1000, 5000])
		expect(readLateCancels(nk, 'b', 6000)).toEqual([1000])
		expect(readLateCancels(nk, 'a', 1000 + LATE_CANCEL_WINDOW_MS)).toEqual([5000])
		expect([...nk.objects.keys()].filter((k: string) => k.startsWith(`${LATE_CANCELS_COLLECTION}/a/`))).toHaveLength(1)
	})

	it('are read when a player takes a seat in a ranked lobby', () => {
		const nk: any = fakeNk()
		const at = Date.now() - 1000
		recordLateCancel(nk, ['a'], 'r1', at)
		const ctx: any = { ...playerCtx(''), matchId: 'm1' }
		const dispatcher: any = { broadcastMessage: () => {}, matchKick: () => {}, matchLabelUpdate: () => {} }
		const seat = (rankedMode: string) => {
			const { state } = lobbyMatchInit(ctx, fakeLogger, nk, {
				code: 'ABC123', modId: PVP_MOD_ID, maxPlayers: '2', creatorId: 'a', rankedMode,
			}) as any
			const presence: any = { userId: 'a', sessionId: 's', username: 'a', node: 'n' }
			return (lobbyMatchJoin(ctx, fakeLogger, nk, dispatcher, 1, state, [presence]) as any).state.lobby.lateCancels
		}
		expect(seat('pvp_ranked_standard')).toEqual({ a: [at] })
		expect(seat('')).toBeUndefined()
	})
})
