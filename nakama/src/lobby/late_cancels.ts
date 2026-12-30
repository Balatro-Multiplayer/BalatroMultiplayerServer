// Each player's late cancels (actions/cancel.ts): one object per cancelled
// ranked game, read when the player takes a seat, dropped once it stops counting.
import { LATE_CANCEL_WINDOW_MS } from '../actions/cancel'

export const LATE_CANCELS_COLLECTION = 'late_cancels'

export function recordLateCancel(nk: nkruntime.Nakama, userIds: string[], runId: string, at: number) {
	nk.storageWrite(
		userIds.map((userId) => ({
			collection: LATE_CANCELS_COLLECTION,
			key: runId,
			userId,
			value: { at },
			permissionRead: 0 as const,
			permissionWrite: 0 as const,
		})),
	)
}

// When userId's late cancels that still count were made.
export function readLateCancels(nk: nkruntime.Nakama, userId: string, now: number): number[] {
	const objects = nk.storageList(userId, LATE_CANCELS_COLLECTION, 100, '').objects || []
	const atOf = (o: nkruntime.StorageObject) => (o.value as { at: number }).at
	const old = objects.filter((o) => now - atOf(o) >= LATE_CANCEL_WINDOW_MS)
	if (old.length > 0)
		nk.storageDelete(old.map((o) => ({ collection: LATE_CANCELS_COLLECTION, key: o.key, userId })))
	return objects.filter((o) => old.indexOf(o) === -1).map(atOf)
}
