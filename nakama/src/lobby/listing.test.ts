import { describe, expect, it, vi } from 'vitest'
import { fakeLogger, fakeNk, playerCtx } from '../testing/fake_nk'
import { lobbyMatchJoin, type LobbyMatchState } from './match'
import { rpcLobbyList } from './rpc'
import { discoverable, seatLimit } from './listing'
import { join, joinRejection, labelOf, leave, newLobby, setMetadata, snapshotFor } from './state'

const modId = 'MultiplayerPvP'
const info = { displayName: 'Host', preferredJoker: null, mods: null }
const initial = newLobby({ code: 'ABC123', creatorId: 'a', modId, maxPlayers: 16, now: 0, graceMs: 120000 })
const base = join(initial, 'a', 's', info).lobby
const format = { kind: 'private', queue_mode: 'pvp_nemesis', ruleset: 'ruleset_mp_expanded', listed: true, player_limit: 2 }
const listed = setMetadata(base, 'a', format).lobby

describe('listed games', () => {
	it('requires the host of a player-created game; listing is not matchmaking, spectating or a readiness reset', () => {
		expect(discoverable(base)).toBe(false)
		expect(setMetadata(base, 'guest', format).lobby).toBe(base)
		for (const lobby of [{ ...base, allowedIds: ['a'] }, { ...base, rankedMode: 'ranked' }, { ...base, groupQueue: {} as any }]) {
			expect(setMetadata(lobby, 'a', format).lobby).toBe(lobby)
		}
		for (const kind of ['party', 'practice', 'casual', 'ranked']) {
			expect(setMetadata(base, 'a', { ...format, kind }).lobby).toBe(base)
		}
		expect(listed.game).toBe(base.game)
		expect(snapshotFor(listed, 'a')).toMatchObject({
			type: 'private', readyRevision: 0, serverFeatures: { lobby_listing: 1 },
		})
		expect(JSON.parse(labelOf(listed))).toMatchObject({ listed: true, spectatable: false, max: 2 })
	})

	it('projects discrete Workshop settings, not seeds, invite code or unrelated metadata', () => {
		const switches = Object.fromEntries(Array.from({ length: 34 }, (_, n) => [`effect_${n}`, true]))
		const lobby = setMetadata(listed, 'a', {
			setting_choices: { ...switches, timer: false, starting_lives: 7, seed_mode: 'set', custom_seed: 'PRIVATE', text: 'FOO' },
			_mp_pending_seed: 'PRIVATE', checkpoint: { private: true },
		}).lobby
		const nk = fakeNk({ matchList: () => [
			{ matchId: 'm', label: labelOf(lobby) }, { label: 'bad' }, { label: labelOf(base) },
			{ label: labelOf({ ...listed, modId: 'other' }) },
		] }) as any
		const result = rpcLobbyList(playerCtx('x'), fakeLogger, nk, JSON.stringify({ modId }))
		expect(result).not.toMatch(/PRIVATE|FOO|ABC123|checkpoint|Host/)
		const rows = JSON.parse(result).lobbies
		expect(rows).toHaveLength(1)
		expect(rows[0].summary.setting_choices).toEqual({ ...switches, timer: false, starting_lives: 7, seed_mode: 'set' })
		expect(() => rpcLobbyList(playerCtx(''), fakeLogger, nk, '{}')).toThrow()
		expect(() => rpcLobbyList(playerCtx('x'), fakeLogger, nk, '{}')).toThrow()
	})

	it('honours code joins and rejoin without letting an old browser entry bypass unlisting', () => {
		const access = { listingRevision: '1' }
		expect(joinRejection(listed, 'b', modId, access)).toBeNull()
		const changed = setMetadata(listed, 'a', { deck: 'Blue Deck' }).lobby
		expect(joinRejection(changed, 'b', modId, access)).toMatch(/changed/)
		expect(setMetadata(changed, 'a', { verified_lobby: true }).lobby.listingRevision).toBe(2)
		const off = setMetadata(listed, 'a', { listed: false }).lobby
		expect(seatLimit(off)).toBe(16)
		expect(joinRejection(off, 'b', modId, access)).toMatch(/changed/)
		expect(joinRejection(off, 'b', modId)).toMatch(/invitation/)
		expect(joinRejection(off, 'b', modId, { inviteCode: off.code })).toBeNull()
		expect(joinRejection(off, 'a', modId, access)).toBeNull()
		expect(joinRejection({ ...listed, kickedIds: ['b'] }, 'b', modId, access)).toMatch(/kicked/)
		expect(joinRejection(setMetadata(off, 'a', format).lobby, 'b', modId, access)).toMatch(/changed/)
	})

	it('hides full, away, drafting, started and closed games; restores open seats on host transfer', () => {
		const full = join(listed, 'b', 's2', info).lobby
		expect(discoverable(full)).toBe(false)
		expect(joinRejection(full, 'c', modId, { inviteCode: full.code })).toMatch(/full/)
		const promoted = leave(full, 'a').lobby
		expect(discoverable(promoted)).toBe(true)
		expect(promoted.hostId).toBe('b')
		expect(discoverable({ ...listed, players: [{ ...listed.players[0], awaySince: 1 }] })).toBe(false)
		expect(discoverable({ ...listed, game: { ...listed.game, setup: { open: {} as any, results: {} } } })).toBe(false)
		expect(discoverable({ ...listed, game: { ...listed.game, started: {} as any } })).toBe(false)
		expect(discoverable({ ...listed, closed: true })).toBe(false)
	})

	it('rejects invalid limits and locks Almanac to two', () => {
		for (const player_limit of [1, 17, 3.5, '2']) {
			expect(setMetadata(base, 'a', { ...format, player_limit }).lobby).toBe(base)
		}
		const almanac = setMetadata(listed, 'a', { ruleset: 'ruleset_mp_almanac', player_limit: 16 }).lobby
		expect(seatLimit(almanac)).toBe(2)
		expect(almanac.metadata.player_limit).toBe(2)
		const three = join(join(base, 'b', 's2', info).lobby, 'c', 's3', info).lobby
		expect(setMetadata(three, 'a', format).lobby).toBe(three)
	})

	it('seats only one of two simultaneous arrivals for the last seat', () => {
		const pending = { info, listingRevision: '1' }
		const state: LobbyMatchState = {
			lobby: listed, label: labelOf(listed), presences: {}, pendingInfo: { b: pending, c: pending },
		}
		const dispatcher = { broadcastMessage: vi.fn(), matchLabelUpdate: vi.fn(), matchKick: vi.fn() }
		const arrivals = ['b', 'c'].map((userId) => ({ userId, sessionId: userId, username: userId, node: 'n' }))
		const result = lobbyMatchJoin(playerCtx('a'), fakeLogger, fakeNk() as any, dispatcher as any, 1, state, arrivals)!
		expect(result.state.lobby.players.map((p) => p.id)).toEqual(['a', 'b'])
		expect(dispatcher.matchKick).toHaveBeenCalledWith([arrivals[1]])
		expect(result.state.pendingInfo).toEqual({})
	})
})
