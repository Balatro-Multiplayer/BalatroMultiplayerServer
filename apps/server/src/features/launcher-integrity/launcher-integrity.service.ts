import { randomUUID } from 'node:crypto'
import type { ILauncherIntegrityRepository } from '../../contracts/ILauncherIntegrityRepository.js'
import { env } from '../../env.js'
import type {
	ChallengeKind,
	ChallengeStrategy,
	LauncherIntegrityFailureReason,
} from '../../shared/types/index.js'
import { integritySessions } from '../../state/launcher-integrity.js'
import type {
	IntegrityChallenge,
	IntegritySession,
} from '../../state/launcher-integrity.js'
import {
	CHALLENGE_TIMEOUT_MS,
	LOGIN_CHALLENGE_TIMEOUT_MS,
	MAX_CONSECUTIVE_TIMEOUTS,
	MAX_OFFLINE_MS,
	MAX_RECOVERY_ATTEMPTS,
	OFFLINE_RETRY_MS,
	PERIODIC_MAX_MS,
	PERIODIC_MIN_MS,
	RANKED_READINESS_CHALLENGE_TIMEOUT_MS,
} from './launcher-integrity.config.js'

// The service's verdict on a player, each time it changes: passed a
// challenge, failed one, or (permanent) dev auto-verified with no
// re-challenges to come.
export interface IntegrityVerdict {
	verified: boolean
	permanent: boolean
	reason?: LauncherIntegrityFailureReason
	message?: string
}

// Sends a player one 'challenge' message: issued, verified or failed.
// Resolves CHALLENGE_OFFLINE when the player has no open socket to receive it.
export const CHALLENGE_OFFLINE = 'offline'
export type ChallengeOffline = typeof CHALLENGE_OFFLINE
export type ChallengeSender = (
	playerId: string,
	payload: Record<string, unknown>,
) => Promise<void | ChallengeOffline>

interface LauncherIntegrityServiceDeps {
	sendChallenge: ChallengeSender
	repository: ILauncherIntegrityRepository
	// Told every verdict (best effort, errors are logged): Nakama keeps its
	// own copy to gate its ranked queue on - see features/nakama/integrity.ts.
	onVerdict?: (playerId: string, verdict: IntegrityVerdict) => Promise<void>
}

const FAILED_MESSAGE =
	"Anti-cheat check failed. You'll need to pass it to queue for Ranked."

const TIMEOUT_MESSAGE =
	"We couldn't verify your BET launcher in time, so you were removed from the Ranked queue. Make sure BET is still running, then queue again."

export type LauncherIntegrityService = ReturnType<
	typeof createLauncherIntegrityService
>

// 'verification_timeout' is the launcher never answering in time -- not a
// verdict that anything is out of date, so it must not read as one.
export type RankedReadinessFailureReason =
	| 'launcher_outdated'
	| 'mods_outdated'
	| 'verification_timeout'
type RankedReadinessFailureHandler = (
	playerId: string,
	reason: RankedReadinessFailureReason,
) => void

// Defensive runtime extraction, not a cast -- `response` is untrusted
// network input. See
// RANKED_READINESS_SPEC.md for the wire contract this expects (the base
// signature already having verified only proves the response came from a
// launcher holding the shared secret, not that these two fields are even
// present/well-typed).
function extractReadinessVerdict(
	response: unknown,
): { launcherCurrent: boolean; modsCurrent: boolean } | null {
	if (!response || typeof response !== 'object') return null
	const { launcherCurrent, modsCurrent } = response as {
		launcherCurrent?: unknown
		modsCurrent?: unknown
	}
	if (typeof launcherCurrent !== 'boolean' || typeof modsCurrent !== 'boolean')
		return null
	return { launcherCurrent, modsCurrent }
}

// Server side of the launcher-integrity challenge/response system: the server
// challenges the launcher (relayed through the open-source game client --
// see BalatroMultiplayerAPI's challenge relay -- since the client can't just
// answer for itself) at login and at random intervals during the connection.
//
// Any challenge failure -- wrong answer, timeout, or an explicit refusal,
// whether it's the very first (login) challenge or a later periodic one --
// clears launcherVerified and tells the player why over the same channel (a
// 'challenge'/type='failed' message the mod surfaces as a real in-game
// notice - see BalatroMultiplayerAPI's networking/connection.lua and
// ui/anticheat_failed_overlay.lua), but does NOT disconnect them (see
// failIntegrity below). A cctl-launched or otherwise non-BET client can
// never answer this challenge, and by design that only costs it Ranked
// eligibility (the verdict gates Nakama's Ranked queue hook) -- Casual play, private lobbies, and everything
// else stay fully usable while unverified.
//
// The real verify()/issue() cryptography never lives in this repo -- see
// ChallengeStrategy in packages/types. Until registerPrivate supplies one
// (packages/internal, overlaid from the private bet-launcher-integrity-private
// repo at VPS deploy time only), this whole subsystem stays inert: no
// challenges are ever issued and the ranked-queue guard is skipped entirely.
// That's deliberate -- a missing private package disables the security
// feature, not ranked play.
export function createLauncherIntegrityService(
	deps: LauncherIntegrityServiceDeps,
) {
	const { sendChallenge, repository, onVerdict } = deps
	let strategy: ChallengeStrategy | null = null
	let rankedReadinessFailureHandler: RankedReadinessFailureHandler | null = null

	function setChallengeStrategy(s: ChallengeStrategy): void {
		strategy = s
	}

	async function reportVerdict(
		playerId: string,
		verdict: IntegrityVerdict,
	): Promise<void> {
		if (!onVerdict) return
		await onVerdict(playerId, verdict).catch((err) => {
			console.error('[launcher-integrity] Failed to report verdict:', err)
		})
	}

	function isEnabled(): boolean {
		return strategy !== null
	}

	// nakama/integrity.ts registers exactly one handler here, which cancels
	// the player's Nakama queue ticket. Fired only on a ranked_readiness
	// failure/refusal/timeout/stale-verdict; a successful current+current
	// verdict needs no action at all (the player just stays queued).
	function onRankedReadinessFailed(
		handler: RankedReadinessFailureHandler,
	): void {
		rankedReadinessFailureHandler = handler
	}

	// Called right after a Ranked queue join (Nakama's queue hook, through
	// /internal/nakama/integrity/ranked-readiness) - fire-and-forget from that call site,
	// the eventual outcome arrives asynchronously through
	// handleChallengeResponse/handleMissedChallenge below, same as every
	// other challenge kind.
	async function issueRankedReadinessChallenge(
		playerId: string,
	): Promise<void> {
		await issueChallenge(playerId, 'ranked_readiness')
	}

	function getOrCreateSession(playerId: string): IntegritySession {
		let session = integritySessions.get(playerId)
		if (!session) {
			session = { playerId, launcherVerified: false }
			integritySessions.set(playerId, session)
		}
		return session
	}

	function isLauncherVerified(playerId: string): boolean {
		return integritySessions.get(playerId)?.launcherVerified ?? false
	}

	function clearSession(playerId: string): void {
		const session = integritySessions.get(playerId)
		if (!session) return
		if (session.activeChallenge)
			clearTimeout(session.activeChallenge.timeoutTimer)
		if (session.readinessChallenge)
			clearTimeout(session.readinessChallenge.timeoutTimer)
		if (session.nextChallengeTimer) clearTimeout(session.nextChallengeTimer)
		integritySessions.delete(playerId)
	}

	function clearAll(): void {
		for (const playerId of [...integritySessions.keys()]) clearSession(playerId)
	}

	function randomJitterMs(): number {
		return (
			PERIODIC_MIN_MS +
			Math.floor(Math.random() * (PERIODIC_MAX_MS - PERIODIC_MIN_MS))
		)
	}

	async function issueChallenge(
		playerId: string,
		kind: ChallengeKind,
	): Promise<void> {
		if (!strategy) return
		const session = getOrCreateSession(playerId)
		// Readiness and session renewal have independent deadlines and verdicts.
		const slot =
			kind === 'ranked_readiness' ? 'readinessChallenge' : 'activeChallenge'
		if (session[slot]) return

		const issuance = await strategy.issue(playerId, kind)
		if (integritySessions.get(playerId) !== session || session[slot]) return
		const challengeId = randomUUID()

		// login and ranked_readiness get a longer allowance than periodic --
		// see LOGIN_CHALLENGE_TIMEOUT_MS's and
		// RANKED_READINESS_CHALLENGE_TIMEOUT_MS's comments for why.
		const timeoutMs =
			kind === 'login'
				? LOGIN_CHALLENGE_TIMEOUT_MS
				: kind === 'ranked_readiness'
					? RANKED_READINESS_CHALLENGE_TIMEOUT_MS
					: CHALLENGE_TIMEOUT_MS
		const timeoutTimer = setTimeout(() => {
			void handleMissedChallenge(playerId, challengeId, 'timeout')
		}, timeoutMs)
		timeoutTimer.unref()

		session[slot] = { challengeId, kind, issuance, timeoutTimer }

		const sent = await sendChallenge(playerId, {
			type: 'issued',
			challengeId,
			kind,
			nonce: issuance.nonce,
			algorithm: issuance.algorithm,
			expiresAt: issuance.expiresAt,
		})
		if (session[slot]?.challengeId !== challengeId) return
		if (sent === CHALLENGE_OFFLINE)
			await handleMissedChallenge(playerId, challengeId, 'offline')
		else if (kind !== 'ranked_readiness') session.offlineSince = undefined
	}

	// Only the first answer, timeout or delivery failure can resolve an ID.
	function takeChallenge(
		session: IntegritySession,
		id: string,
	): IntegrityChallenge | undefined {
		const slot =
			session.readinessChallenge?.challengeId === id
				? 'readinessChallenge'
				: 'activeChallenge'
		const challenge = session[slot]
		if (challenge?.challengeId !== id) return
		clearTimeout(challenge.timeoutTimer)
		session[slot] = undefined
		return challenge
	}

	// Nakama session start (/internal/nakama/integrity/session-start) -- issues the login
	// challenge. A fresh session always starts a fresh integrity
	// session: any leftover state from a prior connection (e.g. a stale timer
	// from a session that never cleanly disconnected) is invalid now.
	async function handleClientConnected(playerId: string): Promise<void> {
		if (!strategy) return
		clearSession(playerId)

		// See env.ts's doc comment: a dev-only bypass so a non-BET client (e.g.
		// ClaudeControl-driven testing) can be Ranked-eligible without ever
		// answering a real challenge. No challenge is issued at all -- not even
		// a periodic one later -- since the client has no way to answer either.
		if (env.DEV_AUTO_VERIFY_LAUNCHER) {
			const session = getOrCreateSession(playerId)
			session.launcherVerified = true
			await reportVerdict(playerId, { verified: true, permanent: true })
			return
		}

		await issueChallenge(playerId, 'login')
	}

	function scheduleChallenge(
		session: IntegritySession,
		kind: 'login' | 'periodic',
		delayMs: number,
	): void {
		if (integritySessions.get(session.playerId) !== session) return
		clearTimeout(session.nextChallengeTimer)
		const timer = setTimeout(() => {
			void issueChallenge(session.playerId, kind)
		}, delayMs)
		timer.unref()
		session.nextChallengeTimer = timer
	}

	// Revocation costs Ranked eligibility, not the player's connection.
	async function failIntegrity(
		session: IntegritySession,
		kind: ChallengeKind,
		reason: LauncherIntegrityFailureReason,
	): Promise<void> {
		const { playerId } = session
		session.launcherVerified = false
		clearTimeout(session.nextChallengeTimer)
		await repository.insertEvent(playerId, kind, reason).catch((err) => {
			console.error(
				'[launcher-integrity] Failed to record integrity event:',
				err,
			)
		})

		if (integritySessions.get(playerId) !== session) return
		const message = reason === 'timeout' ? TIMEOUT_MESSAGE : FAILED_MESSAGE

		await sendChallenge(playerId, {
			type: 'failed',
			reason,
			message: message,
		}).catch(() => {})
		if (integritySessions.get(playerId) !== session) return
		await reportVerdict(playerId, {
			verified: false,
			permanent: false,
			reason,
			message: message,
		})
	}

	function scheduleRecovery(
		session: IntegritySession,
		kind: 'login' | 'periodic',
	): void {
		const remaining = session.recoveryAttemptsLeft ?? MAX_RECOVERY_ATTEMPTS
		if (remaining === 0) return
		session.recoveryAttemptsLeft = remaining - 1
		scheduleChallenge(session, kind, OFFLINE_RETRY_MS)
	}

	async function handleMissedChallenge(
		playerId: string,
		challengeId: string,
		reason: 'timeout' | 'offline',
	): Promise<void> {
		const session = integritySessions.get(playerId)
		if (!session) return
		const active = takeChallenge(session, challengeId)
		if (!active) return
		const { kind } = active

		if (kind === 'ranked_readiness') {
			rankedReadinessFailureHandler?.(playerId, 'verification_timeout')
			return
		}

		// Already revoked: retry quietly, without another audit event or popup.
		if (session.recoveryAttemptsLeft !== undefined) {
			scheduleRecovery(session, kind)
			return
		}

		if (reason === 'offline') {
			const now = Date.now()
			session.offlineSince ??= now
			if (
				!session.launcherVerified ||
				now - session.offlineSince > MAX_OFFLINE_MS
			)
				clearSession(playerId)
			else scheduleChallenge(session, kind, OFFLINE_RETRY_MS)
			return
		}

		// One missed answer is not final: a lost answer or a stalled client
		// request is far likelier than a launcher that is gone. Issue a fresh
		// challenge (new nonce) and only fail on the second miss in a row. A
		// verified player stays verified meanwhile.
		const strikes = (session.consecutiveTimeouts ?? 0) + 1
		session.consecutiveTimeouts = strikes
		if (strikes < MAX_CONSECUTIVE_TIMEOUTS) {
			console.warn(
				`[launcher-integrity] ${kind} challenge timed out for player ${playerId} (${strikes}/${MAX_CONSECUTIVE_TIMEOUTS}), re-issuing`,
			)
			await issueChallenge(playerId, kind)
			return
		}

		session.consecutiveTimeouts = 0
		// Revocation cancels the queue itself. Its pending check must not
		// cancel a later ticket or send a second timeout.
		if (session.readinessChallenge)
			takeChallenge(session, session.readinessChallenge.challengeId)
		await failIntegrity(session, kind, 'timeout')
		if (integritySessions.get(playerId) !== session) return
		// The player may be waiting in a Ranked queue that the failed verdict
		// alone would not remove: cancel it so the client leaves and says why.
		rankedReadinessFailureHandler?.(playerId, 'verification_timeout')
		scheduleRecovery(session, kind)
	}

	// The player's answer, relayed by /internal/nakama/integrity/answer.
	async function handleChallengeResponse(
		playerId: string,
		payload: { challengeId?: unknown; response?: unknown; refused?: unknown },
	): Promise<void> {
		if (!strategy) return
		const session = integritySessions.get(playerId)
		if (!session || typeof payload.challengeId !== 'string') return
		const active = takeChallenge(session, payload.challengeId)
		if (!active) return

		if (active.kind === 'ranked_readiness') {
			await handleRankedReadinessResponse(session, active, payload)
			return
		}

		session.consecutiveTimeouts = 0
		session.recoveryAttemptsLeft = undefined

		if (payload.refused === true) {
			await failIntegrity(session, active.kind, 'refused')
			return
		}

		const ok = await strategy.verify(
			playerId,
			active.issuance,
			payload.response,
		)
		if (integritySessions.get(playerId) !== session) return
		if (!ok) {
			await failIntegrity(session, active.kind, 'wrong_response')
			return
		}

		session.launcherVerified = true

		// Tells the mod it actually passed, not just that it answered - see
		// MPAPI's networking/connection.lua and anticheat/launcher_channel.lua.
		// Without this, nothing client-side ever learns the *server's* verdict
		// on a challenge response, which is exactly what a Ranked queue-button
		// gate needs (a client-only "did BET answer" check can't tell a wrong
		// answer from a right one). Best-effort like the 'failed' publish
		// below - a lost notification just means the client's gate stays
		// closed until the next periodic challenge succeeds, not a security
		// hole (Nakama's ranked queue hook is the actual enforcement point
		// either way).
		await sendChallenge(playerId, {
			type: 'verified',
			challengeId: active.challengeId,
			kind: active.kind,
		}).catch(() => {})
		if (integritySessions.get(playerId) !== session) return
		await reportVerdict(playerId, { verified: true, permanent: false })

		scheduleChallenge(session, 'periodic', randomJitterMs())
	}

	// Split out of handleChallengeResponse (branched there before this kind
	// ever reaches the login/periodic-specific logic below it) since its
	// outcome handling is entirely different: no launcherVerified mutation
	// (see the ranked_readiness branch of handleMissedChallenge above for
	// why), no 'verified'/'failed' publish on the challenge topic. A refusal,
	// a failed base signature verification, or an unusable response shape all
	// conservatively map to 'launcher_outdated' - the broader,
	// always-correct-to-suggest fix
	// ("update BET") rather than guessing which specific thing actually
	// went wrong when there's no real verdict to read.
	async function handleRankedReadinessResponse(
		session: IntegritySession,
		active: IntegrityChallenge,
		payload: { response?: unknown; refused?: unknown },
	): Promise<void> {
		const { playerId } = session
		if (payload.refused === true) {
			console.warn(
				`[launcher-integrity] ranked_readiness refused for player ${playerId}`,
			)
			rankedReadinessFailureHandler?.(playerId, 'launcher_outdated')
			return
		}

		const ok = strategy
			? await strategy.verify(playerId, active.issuance, payload.response)
			: false
		if (integritySessions.get(playerId) !== session) return
		if (!ok) {
			console.warn(
				`[launcher-integrity] ranked_readiness verification failed for player ${playerId}`,
			)
			rankedReadinessFailureHandler?.(playerId, 'launcher_outdated')
			return
		}

		const verdict = extractReadinessVerdict(payload.response)
		if (!verdict) {
			console.warn(
				`[launcher-integrity] ranked_readiness verified but response shape was unusable for player ${playerId}`,
			)
			rankedReadinessFailureHandler?.(playerId, 'launcher_outdated')
			return
		}

		if (!verdict.launcherCurrent) {
			rankedReadinessFailureHandler?.(playerId, 'launcher_outdated')
			return
		}
		if (!verdict.modsCurrent) {
			rankedReadinessFailureHandler?.(playerId, 'mods_outdated')
			return
		}
		// Both current - nothing to do, the player just stays queued.
	}

	return {
		setChallengeStrategy,
		isEnabled,
		isLauncherVerified,
		issueRankedReadinessChallenge,
		onRankedReadinessFailed,
		handleClientConnected,
		handleChallengeResponse,
		clearSession,
		clearAll,
	}
}
