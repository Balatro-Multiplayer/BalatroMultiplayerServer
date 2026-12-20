// Evidence for absolute lives at the next scored blind. These older relays
// have no run ID or revision. Require the sequence sent by action_handlers.lua
// and the matching loss announcement, not just a bare fail or a host total.
import type { Lives, Players } from './evidence'
import { type LifeState, expireAnteTimer, failBlind, newRound } from './lives'

interface Seat extends LifeState {
	awaitingCharge?: boolean
	awaitingLoss?: boolean
}
export type LifeHistory = Record<string, Seat>

export function knownLives(
	history: LifeHistory | undefined,
	[a, b]: Players,
): Lives | undefined {
	if (!history) return
	// A guarded player must enter a new round before another loss can count.
	for (const seat of [history[a], history[b]]) {
		if (seat.guarded || seat.awaitingCharge || seat.awaitingLoss) return
	}
	return { [a]: history[a].lives, [b]: history[b].lives }
}

// Undefined means incomplete evidence. Never recover a lost baseline from
// a later host message. Keep just one in-flight charge per original player.
export function observeLife(
	history: LifeHistory,
	from: string,
	action:
		| 'pvp_new_round'
		| 'pvp_blind_result'
		| 'pvp_fail_round'
		| 'pvp_fail_timer'
		| 'pvp_player_lives',
	params: Record<string, unknown>,
	inPvp: boolean,
): LifeHistory | undefined {
	const seat = history[from]
	if (action === 'pvp_player_lives') {
		// During PvP a new loss is announced just before round_state.
		// It cannot confirm an earlier, unpaired non-PvP charge.
		if (!params.lost || inPvp) return history
		const id = params.player_id
		if (
			params.lost !== 1 ||
			typeof id !== 'string' ||
			!history[id]?.awaitingLoss
		)
			return
		history[id].awaitingLoss = false
		return history
	}
	if (action === 'pvp_new_round') {
		if (seat.awaitingCharge) return
		history[from] = { ...seat, ...newRound(seat) }
		return history
	}
	if (inPvp) return
	if (action === 'pvp_blind_result') {
		const { ante, blind, beaten } = params
		if (
			typeof ante !== 'number' ||
			!Number.isSafeInteger(ante) ||
			ante < 1 ||
			(blind !== 'Small' && blind !== 'Big' && blind !== 'Boss') ||
			typeof beaten !== 'boolean' ||
			seat.awaitingCharge
		)
			return
		seat.awaitingCharge = !beaten
		return history
	}

	// fail_round is guarded; a second copy cannot take another life.
	if (action === 'pvp_fail_round' && seat.guarded && !seat.awaitingCharge)
		return history
	if (!seat.awaitingCharge) return
	// Standard ranked Expanded has death_on_round_loss enabled.
	const next =
		action === 'pvp_fail_round' ? failBlind(seat, true) : expireAnteTimer(seat)
	if (next.lives === 0) return // Pending death or timer elimination, not a scored round.
	const charged = next.lives < seat.lives
	if (charged && seat.awaitingLoss) return
	history[from] = {
		lives: next.lives,
		guarded: next.guarded,
		awaitingLoss: charged || seat.awaitingLoss,
	}
	return history
}
