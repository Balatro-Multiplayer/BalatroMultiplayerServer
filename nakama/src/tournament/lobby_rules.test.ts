import { describe, expect, it } from 'vitest'
import { ServerOp } from '../lobby/protocol'
import { action } from '../lobby/relay'
import { type Lobby, type Outbound, type Step, join, newLobby, setMetadata } from '../lobby/state'
import { parseLobbyRef } from './lobby_draft'
import { draftRefusal, lockedStake, metadataRefusal, startRefusal } from './lobby_rules'
import { COCKTAIL_DECK, type LobbyRound } from './model'

const base = { gameMode: 'pvp_nemesis', ruleset: 'ruleset_mp_balanced' }
const locked: LobbyRound = { ...base, deck: { kind: 'locked', deck: 'b_red', stake: 4 } }
const lockedCocktail: LobbyRound = {
	...base,
	deck: { kind: 'locked', deck: 'b_mp_cocktail', stake: 2, cocktail: { name: 'Mix', decks: ['b_red', 'b_blue'] } },
}
const pool: LobbyRound = {
	...base,
	deck: { kind: 'draft', decks: ['b_red', 'b_blue'], stakes: [1, 3], banOrder: 'random', cocktails: [{ decks: ['b_green', 'b_black'] }] },
}
const onePool: LobbyRound = { ...base, deck: { kind: 'draft', decks: ['b_red'], stakes: [5], banOrder: 'random' } }
const open: LobbyRound = { ...base, deck: null }

describe("a tournament round's stake", () => {
	it('is the locked one, or the only tile of a pool', () => {
		expect(lockedStake(locked)).toBe(4)
		expect(lockedStake(onePool)).toBe(5)
		expect(lockedStake(pool)).toBeNull()
		expect(lockedStake(open)).toBeNull()
	})
})

describe("the host's metadata in a tournament lobby", () => {
	it("lets the round's own settings through (what PvP's apply_round sends)", () => {
		expect(metadataRefusal(locked, { ruleset: 'ruleset_mp_balanced', queue_mode: 'pvp_nemesis', stake: '4', deck: 'Red Deck', kind: 'tournament' })).toBeNull()
		expect(metadataRefusal(lockedCocktail, { stake: '2', cocktail_recipe: { name: 'Mix', decks: ['b_red', 'b_blue'] } })).toBeNull()
		// A Draft round: the queued stake is not the game's (the Draft's is).
		expect(metadataRefusal(pool, { stake: '1' })).toBeNull()
		expect(metadataRefusal(pool, { stake: '7' })).toBeNull()
		expect(metadataRefusal(pool, { deck: 'Cocktail', stake: '3', cocktail_recipe: { decks: ['b_green', 'b_black'] } })).toBeNull()
		expect(metadataRefusal(locked, { cocktail_recipe: false })).toBeNull()
		expect(metadataRefusal(open, { stake: '8', cocktail_recipe: { decks: ['b_red'] } })).toBeNull()
		// PvP's pvp_lobby_metadata always sends an empty custom; Lua may encode it as [].
		expect(metadataRefusal(locked, { custom: { options: {}, layers: [] } })).toBeNull()
		expect(metadataRefusal(locked, { custom: { options: [], layers: {} } })).toBeNull()
		expect(metadataRefusal(locked, { custom: [] })).toBeNull()
	})

	it("refuses the host's changes to the ruleset (metadata.custom)", () => {
		expect(metadataRefusal(locked, { custom: { options: { starting_lives: 9 }, layers: [] } })).not.toBeNull()
		expect(metadataRefusal(pool, { custom: { options: {}, layers: ['traps'] } })).not.toBeNull()
		expect(metadataRefusal(undefined, { custom: { layers: ['traps'] } })).not.toBeNull()
		expect(metadataRefusal(locked, { custom: 'traps' })).not.toBeNull()
	})

	it('refuses another ruleset, game mode, stake or Cocktail', () => {
		expect(metadataRefusal(locked, { ruleset: 'ruleset_mp_vanilla' })).not.toBeNull()
		expect(metadataRefusal(locked, { queue_mode: 'pvp_royale' })).not.toBeNull()
		expect(metadataRefusal(locked, { stake: '1' })).not.toBeNull()
		expect(metadataRefusal(onePool, { stake: 1 })).not.toBeNull()
		expect(metadataRefusal(locked, { cocktail_recipe: { decks: ['b_red'] } })).not.toBeNull()
		expect(metadataRefusal(lockedCocktail, { cocktail_recipe: { decks: ['b_blue', 'b_red'] } })).not.toBeNull()
		expect(metadataRefusal(pool, { cocktail_recipe: { decks: ['b_abandoned'] } })).not.toBeNull()
	})

	it('never lets the host write the round itself', () => {
		expect(metadataRefusal(open, { tournament: { deck: null } })).not.toBeNull()
		// A lobby from before the check (no round) still keeps `tournament`.
		expect(metadataRefusal(undefined, { tournament: {} })).not.toBeNull()
		expect(metadataRefusal(undefined, { ruleset: 'anything' })).toBeNull()
	})
})

describe("the host's start in a tournament lobby", () => {
	it("needs a locked round's stake and the round's game mode", () => {
		expect(startRefusal(locked, 4, { queue_mode: 'pvp_nemesis' })).toBeNull()
		expect(startRefusal(locked, 1, { queue_mode: 'pvp_nemesis' })).not.toBeNull()
		expect(startRefusal(locked, null, null)).not.toBeNull()
		expect(startRefusal(locked, 4, { queue_mode: 'pvp_royale' })).not.toBeNull()
		// A Draft decides the stake later (setup.ts finishDraft).
		expect(startRefusal(pool, 1, { queue_mode: 'pvp_nemesis' })).toBeNull()
		expect(startRefusal(undefined, 9, { queue_mode: 'x' })).toBeNull()
	})
})

// MPAPI's ban-pick sends a tile as { key: its id, art: the deck, stake }.
const tile = (art: string, stake: number, cocktail?: number) => ({ key: `${art}@${stake}`, art, stake, ...(cocktail ? { cocktail } : {}) })

describe("the host's Draft in a tournament lobby", () => {
	it("drafts from the round's pool", () => {
		// lobby_rules.ts keeps its own copy of the Cocktail's key.
		expect(COCKTAIL_DECK).toBe('b_mp_cocktail')
		expect(draftRefusal(pool, [tile('b_red', 1), tile('b_blue', 3), tile('b_mp_cocktail', 1, 1)])).toBeNull()
		expect(draftRefusal(open, [tile('b_abandoned', 8)])).toBeNull()
	})

	it('refuses tiles from outside it', () => {
		expect(draftRefusal(pool, [tile('b_red', 1), tile('b_abandoned', 1)])).not.toBeNull()
		expect(draftRefusal(pool, [tile('b_red', 2)])).not.toBeNull()
		expect(draftRefusal(pool, [{ key: 'b_red', art: 'b_red' }])).not.toBeNull()
		expect(draftRefusal(pool, [tile('b_mp_cocktail', 1, 2)])).not.toBeNull()
		expect(draftRefusal(pool, [tile('b_mp_cocktail', 1)])).not.toBeNull()
	})

	it('refuses a Draft where the round has none', () => {
		expect(draftRefusal(locked, [tile('b_red', 4)])).not.toBeNull()
		expect(draftRefusal(onePool, [tile('b_red', 5)])).not.toBeNull()
	})
})

describe('the lobby reads the round from its match parameters', () => {
	it('keeps it', () => {
		const ref = { tournamentId: 't', matchId: 'W1-1', round: pool }
		expect(parseLobbyRef(JSON.parse(JSON.stringify(ref)))).toEqual(ref)
		expect(parseLobbyRef({ tournamentId: 't', matchId: 'W1-1', round: open })).toEqual({ tournamentId: 't', matchId: 'W1-1', round: open })
		expect(parseLobbyRef({ tournamentId: 't', matchId: 'W1-1', round: { gameMode: 'x' } })).toEqual({ tournamentId: 't', matchId: 'W1-1' })
	})
})

// --- Through the lobby itself.

const info = (name: string) => ({ displayName: name, preferredJoker: null, mods: null })
type Send = Extract<Outbound, { kind: 'send' }>

function send(lobby: Lobby, from: string, key: string, params: unknown = {}): Step {
	return action(lobby, from, { cid: `${key}-${from}`, action: key, to: 'server', params }, { now: 1000, newSeed: () => 'SEED', newId: () => 'RUN1', random: () => 0 })
}
function rejection(step: Step): string | undefined {
	const r = step.out.filter((o): o is Send => o.kind === 'send' && o.op === ServerOp.ACTION_REJECTED)[0]
	return r && (r.payload as { reason: string }).reason
}

function tournamentLobby(round: LobbyRound): Lobby {
	let lobby = newLobby({
		code: 'TRN123',
		modId: 'm',
		maxPlayers: 2,
		creatorId: 'a',
		now: 0,
		graceMs: 10_000,
		tournament: { tournamentId: 't', matchId: 'W1-1', round },
		metadata: { tournament: { id: 't' } },
	})
	for (const id of ['a', 'b']) lobby = join(lobby, id, `${id}-s1`, info(id)).lobby
	return send(lobby, 'b', 'mpapi_ready', { ready: true }).lobby
}

describe('a tournament lobby', () => {
	it("starts a locked round's game on its stake only", () => {
		const lobby = tournamentLobby(locked)
		expect(rejection(send(lobby, 'a', 'mpapi_start_game', { stake: 1, options: { queue_mode: 'pvp_nemesis' } }))).toBe('tournament_settings')
		const step = send(lobby, 'a', 'mpapi_start_game', { stake: 4, options: { queue_mode: 'pvp_nemesis' } })
		expect(rejection(step)).toBeUndefined()
		expect(step.lobby.game.started?.stake).toBe(4)
	})

	it("opens a Draft from the round's pool only", () => {
		const lobby = send(tournamentLobby(pool), 'a', 'mpapi_start_game', { stake: 1, options: { queue_mode: 'pvp_nemesis' } }).lobby
		expect(rejection(send(lobby, 'a', 'mpapi_setup_draft', { id: 'draft', candidates: [tile('b_red', 1), tile('b_abandoned', 1)] }))).toBe('tournament_settings')
		const step = send(lobby, 'a', 'mpapi_setup_draft', { id: 'draft', candidates: [tile('b_red', 1), tile('b_blue', 3)] })
		expect(rejection(step)).toBeUndefined()
	})

	it("keeps the host's metadata to the round", () => {
		const lobby = tournamentLobby(locked)
		expect(setMetadata(lobby, 'a', { stake: '1' }).lobby).toBe(lobby)
		expect(setMetadata(lobby, 'a', { tournament: { id: 'other' } }).lobby).toBe(lobby)
		expect(setMetadata(lobby, 'a', { stake: '4', deck: 'Red Deck' }).lobby.metadata).toEqual({ tournament: { id: 't' }, stake: '4', deck: 'Red Deck' })
	})
})
