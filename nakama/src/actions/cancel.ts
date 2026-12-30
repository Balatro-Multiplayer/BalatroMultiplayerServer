// Cancelling a started game by vote: when every participant still in it agrees,
// it ends as 'cancelled', with no placements, so nobody is rated. Once a ranked
// game's first PvP blind has resolved the cancel is late, and each player has only
// a few of those a week: it is there for bugs, not for erasing each other's losses.
// Pure, like the rest of src/actions.
import type { LobbyEventMessage, RunRecord } from '../lobby/protocol'
import { ServerOp } from '../lobby/protocol'
import type { Lobby, Outbound, Step } from '../lobby/state'
import { DAY_MS } from '../shared/time'
import { PVP_MOD_ID } from '../standing/pvp_version'

// A vote lapses after this long, so nobody can leave one hanging for later.
export const CANCEL_VOTE_MS = 30_000
// Late cancels each player may be part of in any LATE_CANCEL_WINDOW_MS.
export const MAX_LATE_CANCELS = 2
export const LATE_CANCEL_WINDOW_MS = 7 * DAY_MS
const MIN_VOTERS = 2

export function isMatchmade(lobby: Lobby): boolean {
	return !!(lobby.rankedMode || lobby.gameMode || lobby.allowedIds)
}

// Only PvP shows the server when a game is under way, so another mod's ranked
// game counts as late from the start.
function isLate(lobby: Lobby): boolean {
	if (!lobby.rankedMode) return false
	return lobby.modId !== PVP_MOD_ID || lobby.game.cancelLate === true
}

// How many late cancels userId has left, or null while a cancel uses none.
export function lateCancelsLeft(lobby: Lobby, userId: string, now: number): number | null {
	if (!isLate(lobby)) return null
	const used = ((lobby.lateCancels || {})[userId] || []).filter((at) => now - at < LATE_CANCEL_WINDOW_MS)
	return Math.max(0, MAX_LATE_CANCELS - used.length)
}

export function withLateCancels(lobby: Lobby, userId: string, at: number[]): Lobby {
	return { ...lobby, lateCancels: { ...(lobby.lateCancels || {}), [userId]: at } }
}

// Participants of the started game still seated, away ones included.
function voters(lobby: Lobby): string[] {
	const started = lobby.game.started
	if (!started) return []
	return started.players
		.map((p) => p.id)
		.filter((id) => lobby.players.some((p) => p.id === id))
}

// Why userId's vote can't cancel the started game now, or null when it can. A
// lone player never cancels: the one who left forfeited.
export function cancelRefusal(lobby: Lobby, userId: string, now: number): string | null {
	const game = lobby.game
	if (!game.started) return 'not_in_game'
	if (game.contest) return 'contested'
	if (game.reportOrder.length > 0) return 'result_reported'
	if (game.resultPending) return 'result_pending'
	if (voters(lobby).length < MIN_VOTERS) return 'too_few_players'
	if (lateCancelsLeft(lobby, userId, now) === 0) return 'no_late_cancels'
	if (voters(lobby).some((id) => lateCancelsLeft(lobby, id, now) === 0)) return 'other_no_late_cancels'
	return null
}

export function hasCancelVote(lobby: Lobby, userId: string, now: number): boolean {
	const at = (lobby.game.cancelVotes || {})[userId]
	return at !== undefined && now - at < CANCEL_VOTE_MS
}

export function cancelTally(lobby: Lobby, now: number): { count: number; total: number } {
	const ids = voters(lobby)
	return { count: ids.filter((id) => hasCancelVote(lobby, id, now)).length, total: ids.length }
}

// The run's `cancelled` record once everyone agrees: who asked first, and when.
export function agreedCancel(lobby: Lobby, now: number): RunRecord['cancelled'] | null {
	const { count, total } = cancelTally(lobby, now)
	if (count === 0 || count < total) return null
	const votes = lobby.game.cancelVotes || {}
	const by = voters(lobby).reduce((first, id) => (votes[id] < votes[first] ? id : first))
	if (cancelRefusal(lobby, by, now) !== null) return null
	return { by, at: votes[by], late: isLate(lobby) }
}

// A late cancel uses up one of each player's; `lobby` is the game's last state.
export function spendLateCancels(lobby: Lobby, now: number): Step {
	const started = lobby.game.started
	if (!started || !isLate(lobby)) return { lobby, out: [] }
	const userIds = voters(lobby)
	const spent = userIds.reduce(
		(next, id) => withLateCancels(next, id, ((next.lateCancels || {})[id] || []).concat([now])),
		lobby,
	)
	return { lobby: spent, out: [{ kind: 'lateCancel', userIds, runId: started.runId, at: now }] }
}

// Whether a host's relayed action resolves a PvP blind. The PvP referee sends
// the outcome inside pvp_round_state, or bare in its older protocol
// (PvP pvp_api/referee.lua broadcast).
function resolvesPvpBlind(key: string, params: unknown): boolean {
	if (key === 'pvp_end_pvp' || key === 'pvp_win') return true
	if (key !== 'pvp_round_state' || typeof params !== 'object' || params === null) return false
	const outcome = (params as { outcome?: unknown }).outcome
	return typeof outcome === 'object' && outcome !== null
}

// The first resolved PvP blind of a ranked game makes a cancel late from then
// on; each player hears how many they have left. Called for a relayed action the
// sender was allowed to send.
export function lateCancelOn(lobby: Lobby, key: string, params: unknown, now: number): Step {
	if (!lobby.rankedMode || lobby.modId !== PVP_MOD_ID) return { lobby, out: [] }
	if (!lobby.game.started || lobby.game.cancelLate || !resolvesPvpBlind(key, params))
		return { lobby, out: [] }
	const next = { ...lobby, game: { ...lobby.game, cancelLate: true } }
	const out = next.players.map((p): Outbound => {
		const payload: LobbyEventMessage = {
			type: 'cancel_late',
			lobbyCode: next.code,
			data: { left: lateCancelsLeft(next, p.id, now) },
		}
		return { kind: 'send', op: ServerOp.EVENT, payload, to: [p.id] }
	})
	return { lobby: next, out }
}
