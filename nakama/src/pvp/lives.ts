export interface LifeState {
	lives: number
	guarded: boolean // A round loss has already cost a life this round.
}

export function newRound(state: LifeState): LifeState {
	return { lives: state.lives, guarded: false }
}

// A failed non-PvP blind can cost at most one life per round.
export function failBlind(
	state: LifeState,
	deathOnRoundLoss: boolean,
): LifeState {
	if (!deathOnRoundLoss || state.guarded || state.lives <= 0) return state
	return { lives: state.lives - 1, guarded: true }
}

// Each charged ante expiry costs a life, without using or resetting the guard.
export function expireAnteTimer(state: LifeState): LifeState {
	if (state.lives <= 0) return state
	return { lives: state.lives - 1, guarded: state.guarded }
}

// Only decideRound can turn running out of hands into a PvP loss.
export function expirePvpTimer(handsLeft: number): number {
	return Math.max(0, handsLeft - 1)
}
