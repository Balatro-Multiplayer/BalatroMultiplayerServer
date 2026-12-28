// Discovery is opt-in for a player-hosted game. It never turns that game into
// a matchmade lobby, makes it spectatable, or publishes its invitation code.
import { isAlmanac } from './almanac'
import type { Lobby } from './state'

export function seatLimit(lobby: Lobby): number {
	if (!lobby.metadata.listed) return lobby.maxPlayers
	if (isAlmanac(lobby)) return 2
	return Number(lobby.metadata.player_limit) || lobby.maxPlayers
}

export function canList(lobby: Lobby): boolean {
	return !lobby.allowedIds && !lobby.rankedMode && !lobby.groupQueue && lobby.metadata.kind === 'private'
}

export function discoverable(lobby: Lobby): boolean {
	return lobby.metadata.listed === true && canList(lobby) && !lobby.closed &&
		!lobby.game.started && !lobby.game.setup?.open && lobby.players.length < seatLimit(lobby) &&
		lobby.players.some((p) => p.id === lobby.hostId && p.awaySince === null)
}

// Only bounded identifiers and discrete settings cross the discovery boundary.
// In particular: no seeds, chat, arbitrary text, player info or referee state.
// Workshop switches share the same setting_choices dictionary as ordinary rules.
function identifier(value: unknown): string {
	return typeof value === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : ''
}

export function listingSummary(lobby: Lobby) {
	const meta = lobby.metadata
	const choices: Record<string, unknown> = {}
	const source = meta.setting_choices
	if (source && typeof source === 'object' && !Array.isArray(source)) {
		for (const key of Object.keys(source).sort()) {
			if (!identifier(key) || key === 'custom_seed') continue
			const value = (source as Record<string, unknown>)[key]
			if (typeof value === 'boolean' ||
				(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9999) ||
				(key === 'deck_mode' && (value === 'select' || value === 'draft' || value === 'different')) ||
				(key === 'seed_mode' && (value === 'random' || value === 'set' || value === 'different'))) {
				choices[key] = value
			}
		}
	}
	return {
		queue_mode: identifier(meta.queue_mode),
		ruleset: identifier(meta.ruleset),
		deck: typeof meta.deck === 'string' && /^[a-zA-Z0-9_ .'-]{1,64}$/.test(meta.deck) ? meta.deck : '',
		stake: typeof meta.stake === 'string' && /^\d{1,2}$/.test(meta.stake) ? Number(meta.stake) : 1,
		setting_choices: choices,
	}
}

export function listedLobbies(matches: nkruntime.Match[], modId: string) {
	const rows = []
	for (const match of matches) {
		let label
		try {
			label = JSON.parse(match.label)
		} catch {
			continue
		}
		if (!label || label.modId !== modId || label.listed !== true || !label.open ||
			label.type !== 'private' || !label.summary || !label.revision) continue
		rows.push({
			matchId: match.matchId, revision: label.revision,
			playerCount: label.size, maxPlayers: label.max, summary: label.summary,
		})
	}
	return rows
}
