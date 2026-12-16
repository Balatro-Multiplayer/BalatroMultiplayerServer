// Which match lobbies the server closes, and which it leaves to their
// players. Pure; used by lifecycle.ts (to wake the clock) and effects.ts.
//
// A lobby whose pairing was reset by a correction (no clock), or whose
// tournament was cancelled, is closed at once, which sends both players back
// to the tournament. A decided match's lobby (or one of a finished
// tournament) is left to its players, like a matchmade lobby: they leave from
// the end screen, and the last one out closes it. Closing it under a player
// still on the end screen would end their PvP session there.
import type { Tournament } from './model'

function openLobbies(t: Tournament): { matchId: string; code: string; decided: boolean }[] {
	const out: { matchId: string; code: string; decided: boolean }[] = []
	if (!t.lobbies) return out
	for (const matchId of Object.keys(t.lobbies)) {
		const lobby = t.lobbies[matchId]
		if (lobby.status !== 'open' && lobby.status !== 'disputed') continue
		const clock = t.clock ? t.clock.matches[matchId] : undefined
		if (t.status === 'finished' || (t.status === 'running' && clock && clock.phase === 'closed')) {
			out.push({ matchId, code: lobby.code, decided: true })
		} else if (t.status !== 'running' || !clock) {
			out.push({ matchId, code: lobby.code, decided: false })
		}
	}
	return out
}

// The lobbies to close now: a correction reset the pairing, or the
// tournament was cancelled.
export function lobbiesToClose(t: Tournament): { matchId: string; code: string }[] {
	return openLobbies(t)
		.filter((l) => !l.decided)
		.map((l) => ({ matchId: l.matchId, code: l.code }))
}

// Decided matches' lobbies, left to their players: marked closed once they
// are gone (effects.ts).
export function lobbiesLeftToPlayers(t: Tournament): { matchId: string; code: string }[] {
	return openLobbies(t)
		.filter((l) => l.decided)
		.map((l) => ({ matchId: l.matchId, code: l.code }))
}
