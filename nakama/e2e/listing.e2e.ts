import { expect, it, vi } from 'vitest'
import { BASE, TestClient, testName } from './client'
import { MOD_ID } from './window'

it('indexes a player-hosted game and rechecks the inspected listing on the socket', async () => {
	const host = new TestClient(testName('Host'))
	const guest = new TestClient(testName('Guest'))
	try {
		await host.connect()
		await guest.connect()
		const raw = await fetch(`${BASE}/v2/match`, { headers: { Authorization: `Bearer ${guest.token}` } })
		expect(raw.status).toBe(403)
		const { matchId, code } = await host.rpc('lobby_create', { modId: MOD_ID })
		await host.joinLobby(matchId)
		const listing = async () => {
			const { lobbies } = await guest.rpc('lobby_list', { modId: MOD_ID })
			return lobbies.find((l: any) => l.matchId === matchId)
		}
		expect(await listing()).toBeUndefined()
		const choices = Object.fromEntries(Array.from({ length: 34 }, (_, n) => [`effect_${n}`, true]))
		host.setMetadata(matchId, {
			kind: 'private', listed: true, player_limit: 2, queue_mode: 'pvp_nemesis',
			ruleset: 'ruleset_mp_expanded', deck: 'Red Deck', stake: '1',
			setting_choices: { ...choices, custom_seed: 'PRIVATE' },
		})
		await vi.waitFor(async () => expect(await listing()).toMatchObject({
			revision: 1, playerCount: 1, maxPlayers: 2, summary: { setting_choices: choices },
		}), { timeout: 5000 })
		const row = await listing()
		expect(row).not.toHaveProperty('code')
		expect(row.summary.setting_choices).toEqual(choices)
		host.setMetadata(matchId, { deck: 'Blue Deck' })
		await vi.waitFor(async () => expect((await listing())?.revision).toBe(2), { timeout: 5000 })
		await expect(guest.joinLobby(matchId, { listingRevision: '1' })).rejects.toThrow()
		host.setMetadata(matchId, { listed: false })
		await vi.waitFor(async () => expect(await listing()).toBeUndefined(), { timeout: 5000 })
		await expect(guest.joinLobby(matchId, { listingRevision: '2' })).rejects.toThrow()
		await expect(guest.joinLobby(matchId)).rejects.toThrow()
		host.setMetadata(matchId, { listed: true })
		await vi.waitFor(async () => expect((await listing())?.revision).toBe(3), { timeout: 5000 })
		await guest.joinLobby(matchId, { listingRevision: '3' })
		await vi.waitFor(async () => expect(await listing()).toBeUndefined(), { timeout: 5000 })
		expect(await guest.rpc('lobby_current', {})).toMatchObject({ code, matchId })
		await guest.rpc('lobby_leave', {})
		await vi.waitFor(async () => expect((await listing())?.playerCount).toBe(1), { timeout: 5000 })
		host.setMetadata(matchId, { listed: false })
		await vi.waitFor(async () => expect(await listing()).toBeUndefined(), { timeout: 5000 })
		await guest.joinLobby(matchId, { inviteCode: code })
	} finally {
		host.close()
		guest.close()
	}
})
