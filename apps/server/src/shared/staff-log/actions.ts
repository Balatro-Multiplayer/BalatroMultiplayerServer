// What the staff log knows: the closed list of staff actions, the one entry
// shape every writer fills in, and the one rule for a reason. Every ticket
// that adds a staff action adds its kind here and calls recordStaffAction.

export const STAFF_ACTIONS = [
	'warn',
	'note',
	'chat_ban',
	'queue_ban',
	'account_ban',
	'username_ban',
	'lift_ban',
	'lift_network_ban',
	'lift_warning',
	'dismiss',
	'resolve',
	'void',
	'overturn',
	'reopen',
	'appeal_deny',
	'appeal_grant',
	'match_result',
	'match_void',
	'role_grant',
	'role_remove',
	'lobby_kick',
	'lobby_close',
	'tournament_close',
	'config_change',
	'allowlist_add',
	'allowlist_remove',
	'season_start',
	'season_activate',
	'season_end',
	'mod_pin',
	'announcement',
	'custom_mod_create',
	'custom_mod_update',
	'custom_mod_delete',
	'mod_profile_create',
	'mod_profile_update',
	'mod_profile_delete',
	'mod_profile_entry_set',
	'mod_profile_entry_remove',
	'mods_sync',
	'smods_ids_backfill',
	'achievements_backfill',
	'launcher_release_import',
	'launcher_release_delete',
	'blog_create',
	'blog_update',
	'blog_publish',
	'blog_unpublish',
	'blog_delete',
	'ladder_edit',
	'preset_reasons_edit',
	'season_replay_apply',
	'season_replay_restore',
	'instant_queue_edit',
	'ranked_cocktail_edit',
] as const
export type StaffAction = (typeof STAFF_ACTIONS)[number]

export const isStaffAction = (value: unknown): value is StaffAction =>
	typeof value === 'string' && (STAFF_ACTIONS as readonly string[]).includes(value)

// The actor for actions a machine takes with the deploy token (ADR 0012): no
// player row, so the nil id, and a role no person holds.
export const DEPLOY_ROLE = 'deploy'
export const DEPLOY_ACTOR_ID = '00000000-0000-0000-0000-000000000000'

// 'instaqueue' is the privilege that edits the instant queue ranges without
// being staff.
export type LoggedRole = 'moderator' | 'admin' | 'instaqueue'

// One staff action: who did it, to whom, on which queue item, and why.
export interface StaffActionEntry {
	staff: { playerId: string; role: LoggedRole | typeof DEPLOY_ROLE }
	action: StaffAction
	reason: string
	// The player the action is about (a ban's target, a role's holder).
	targetPlayerId?: string | null
	// The service queue item it was taken on; a moderator reads entries that have one.
	itemId?: number | null
	// Extra facts, such as a ban's length or a role's name.
	detail?: unknown
}

export const MAX_REASON_LENGTH = 2000

export type ReasonCheck = { ok: true; reason: string } | { ok: false; message: string }

// A reason is a non-blank string of at most MAX_REASON_LENGTH characters.
export function parseReason(value: unknown): ReasonCheck {
	if (typeof value !== 'string' || !value.trim()) return { ok: false, message: 'reason is required' }
	const reason = value.trim()
	if (reason.length > MAX_REASON_LENGTH)
		return { ok: false, message: `reason is over ${MAX_REASON_LENGTH} characters` }
	return { ok: true, reason }
}
