// Cancelling a started game by vote: when every participant still in it agrees,
// it ends as 'cancelled', with no placements, so nobody is rated. A ranked game
// can be cancelled only until its first PvP blind resolves; any other game until
// a result is on its way. Pure, like the rest of src/actions.
import type { LobbyEventMessage, RunRecord } from '../lobby/protocol'
import { ServerOp } from '../lobby/protocol'
import type { Lobby, Step } from '../lobby/state'
import { PVP_MOD_ID } from '../standing/pvp_version'

// A vote lapses after this long, so nobody can leave one hanging for later.
export const CANCEL_VOTE_MS = 30_000
const MIN_VOTERS = 2

export function isMatchmade(lobby: Lobby): boolean {
	return !!(lobby.rankedMode || lobby.gameMode || lobby.allowedIds)
}

// Only PvP has a cutoff the server can see, so no other mod's ranked game may
// be cancelled.
export function cancelClosed(lobby: Lobby): boolean {
	if (!lobby.rankedMode) return false
	return lobby.modId !== PVP_MOD_ID || lobby.game.cancelClosed === true
}

// Participants of the started game still seated, away ones included.
function voters(lobby: Lobby): string[] {
	const started = lobby.game.started
	if (!started) return []
	return started.players
		.map((p) => p.id)
		.filter((id) => lobby.players.some((p) => p.id === id))
}

// Why the started game can't be cancelled now, or null when it can. A lone
// player never cancels: the one who left forfeited.
export function cancelRefusal(lobby: Lobby): string | null {
	const game = lobby.game
	if (!game.started) return 'not_in_game'
	if (game.contest) return 'contested'
	if (game.reportOrder.length > 0) return 'result_reported'
	if (game.resultPending) return 'result_pending'
	if (cancelClosed(lobby)) return 'cancel_closed'
	if (voters(lobby).length < MIN_VOTERS) return 'too_few_players'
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
	if (cancelRefusal(lobby) !== null) return null
	const { count, total } = cancelTally(lobby, now)
	if (count < total) return null
	const votes = lobby.game.cancelVotes || {}
	const by = voters(lobby).reduce((first, id) => (votes[id] < votes[first] ? id : first))
	return { by, at: votes[by] }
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

// The first resolved PvP blind of a ranked game closes cancelling, and tells
// everyone. Called for a relayed action the sender was allowed to send.
export function closeCancelOn(lobby: Lobby, key: string, params: unknown): Step {
	if (!lobby.rankedMode || lobby.modId !== PVP_MOD_ID) return { lobby, out: [] }
	if (!lobby.game.started || lobby.game.cancelClosed || !resolvesPvpBlind(key, params))
		return { lobby, out: [] }
	const payload: LobbyEventMessage = { type: 'cancel_closed', lobbyCode: lobby.code }
	return {
		lobby: { ...lobby, game: { ...lobby.game, cancelClosed: true } },
		out: [{ kind: 'send', op: ServerOp.EVENT, payload, to: lobby.players.map((p) => p.id) }],
	}
}
