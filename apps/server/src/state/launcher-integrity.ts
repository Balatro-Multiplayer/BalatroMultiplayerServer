import type { ChallengeIssuance, ChallengeKind } from '../shared/types/index.js'

export interface IntegrityChallenge {
	challengeId: string
	kind: ChallengeKind
	issuance: ChallengeIssuance
	timeoutTimer: ReturnType<typeof setTimeout>
}

export interface IntegritySession {
	playerId: string
	launcherVerified: boolean
	// When the first check in the current run of missed checks found the
	// player offline; cleared when a check is delivered.
	offlineSince?: number
	// Only login/periodic answers reset these, never a queue check.
	consecutiveTimeouts?: number
	recoveryAttemptsLeft?: number
	activeChallenge?: IntegrityChallenge
	readinessChallenge?: IntegrityChallenge
	nextChallengeTimer?: ReturnType<typeof setTimeout>
}

export const integritySessions = new Map<string, IntegritySession>()
