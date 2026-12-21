// The allowlist changed (admin_config_set), so standings
// may have: every online player who reported this session hears their new
// one (STANDING_CHANGED), their lobby's snapshot follows, and a queued ticket
// whose player may no longer queue is cancelled -- a solo's by telling them
// (the JS runtime can't remove a ticket), a group's through its home lobby.
import { readConfig } from '../config'
import { queueRefusalFor, cancelSoloQueue, refusedMemberOf } from '../matchmaking/gate'
import { cancelGroupFor } from '../matchmaking/group/matched'
import { groupOf } from '../matchmaking/group/binding'
import { clearMatched, liveQueuedPlayers, liveRecordsOf, type QueuedPlayer } from '../matchmaking/queue'
import { isStandingRefusal, type QueueRefusal } from '../matchmaking/queue_refusal'
import { notify, NotifyCode } from '../notify'
import { pushToLobby } from '../player/rpc'
import { standingFor } from './current'
import { reporterIds } from './storage'
import type { ServerSettings } from '../server_kind'

const NOTIFICATIONS_STREAM = 0
const RANKED_PREFIX = 'ranked:'

function isOnline(nk: nkruntime.Nakama, userId: string): boolean {
	return nk.streamUserList({ mode: NOTIFICATIONS_STREAM, subject: userId }, true, true).length > 0
}

export function announceStandings(nk: nkruntime.Nakama, settings: ServerSettings, now: number): number {
	const config = readConfig(nk)
	let told = 0
	for (const userId of reporterIds(nk)) {
		if (!isOnline(nk, userId)) continue
		const view = standingFor(nk, settings, userId, now, config)
		notify(nk, userId, NotifyCode.STANDING_CHANGED, 'standing_changed', { ...view })
		pushToLobby(nk, userId, { standing: view.standing })
		told++
	}
	return told
}

// A refusal a queued ticket is cancelled over: the account's standing, or a
// ranked ticket whose launcher is no longer verified. (Bans and switches only
// stop new tickets.)
function cancelsQueuedTicket(refusal: QueueRefusal | null): refusal is QueueRefusal {
	return refusal !== null && (isStandingRefusal(refusal) || refusal.code === 'integrity_required')
}

// Cancels a solo's queued ticket when their refusal says so; true if it did.
function cancelSoloIfRefused(nk: nkruntime.Nakama, settings: ServerSettings, queued: QueuedPlayer, now: number): boolean {
	const { userId, record } = queued
	const ranked = record.gameMode.indexOf(RANKED_PREFIX) === 0
	const refusal = queueRefusalFor(nk, settings, userId, ranked, now)
	if (!cancelsQueuedTicket(refusal)) return false
	const mode = ranked ? record.gameMode.slice(RANKED_PREFIX.length) : record.gameMode
	cancelSoloQueue(nk, userId, record.modId, mode, refusal)
	clearMatched(nk, record.modId, record.gameMode, [userId])
	return true
}

// Cancels the queued tickets whose player's standing no longer lets them
// queue: { solos, groups } cancelled.
export function regateQueued(
	nk: nkruntime.Nakama,
	settings: ServerSettings,
	now: number,
): { solos: number; groups: number } {
	const cancelledParties: string[] = []
	let solos = 0
	for (const queued of liveQueuedPlayers(nk, null, now)) {
		const { userId, record } = queued
		const group = groupOf(nk, userId)
		if (group && group.phase === 'queued') {
			if (cancelledParties.indexOf(group.partyId) !== -1) continue
			const refusal = queueRefusalFor(nk, settings, userId, false, now)
			if (!refusal || !isStandingRefusal(refusal)) continue
			cancelGroupFor(nk, group.homeCode, group.partyId, 'member_refused', refusedMemberOf({ userId, refusal }))
			cancelledParties.push(group.partyId)
			continue
		}
		if (cancelSoloIfRefused(nk, settings, queued, now)) solos++
	}
	return { solos, groups: cancelledParties.length }
}

// One player's queued solo tickets, after their launcher verdict dropped: a
// ranked ticket of an unverified player can never be matched (the match would
// be refused and spend it), so they are told now, not left searching.
export function regateQueuedPlayer(nk: nkruntime.Nakama, settings: ServerSettings, userId: string, now: number): number {
	let cancelled = 0
	for (const record of liveRecordsOf(nk, userId)) {
		if (record.gameMode.indexOf(RANKED_PREFIX) !== 0) continue
		if (cancelSoloIfRefused(nk, settings, { userId, record }, now)) cancelled++
	}
	return cancelled
}

export function standingInputsUpdated(
	nk: nkruntime.Nakama,
	settings: ServerSettings,
	logger: nkruntime.Logger,
	now: number,
) {
	const told = announceStandings(nk, settings, now)
	const cancelled = regateQueued(nk, settings, now)
	logger.info(
		'Standing inputs changed: told %d player(s); cancelled %d solo ticket(s), %d group(s)',
		told,
		cancelled.solos,
		cancelled.groups,
	)
}
