import { sql } from 'drizzle-orm'
import {
	bigint,
	boolean,
	customType,
	date,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	real,
	serial,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from 'drizzle-orm/pg-core'

// Raw bytes (Postgres bytea), as a Node Buffer.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => 'bytea',
})

export const players = pgTable(
	'players',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		steamIdHash: text('steam_id_hash'),
		discordIdHash: text('discord_id_hash'),
		discordUsername: varchar('discord_username', { length: 64 }),
		useDiscordName: boolean('use_discord_name').notNull().default(false),
		preferredJoker: varchar('preferred_joker', { length: 64 })
			.notNull()
			.default('j_joker'),
		privileges: text('privileges').array().notNull().default(sql`'{}'::text[]`),
		steamName: varchar('steam_name', { length: 64 }).notNull(),
		chatEnabled: boolean('chat_enabled').notNull().default(false),
		chatBlocked: boolean('chat_blocked').notNull().default(false),
		tosAcceptedVersion: integer('tos_accepted_version').notNull().default(0),
		// When the player accepted that Notice version; null before the first
		// acceptance that recorded a time.
		noticeAcceptedAt: timestamp('notice_accepted_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		// Set when the player deletes their account. Deletion replaces the row by
		// one under a random anonymous id (gateways/player-anonymization.gateway.ts);
		// it keeps steamIdHash only when the player has a ban record, so the ban
		// stays enforceable and a re-sign-in with that Steam identity lands on it.
		// Null = active account.
		deletedAt: timestamp('deleted_at', { withTimezone: true }),
		// Nakama account id, set when the mirror or profile sync first sees
		// the player's Nakama account. Null for players who never played on it.
		nakamaUserId: uuid('nakama_user_id'),
	},
	(table) => [
		uniqueIndex('players_steam_id_hash_idx')
			.on(table.steamIdHash)
			.where(sql`steam_id_hash IS NOT NULL`),
		uniqueIndex('players_discord_id_hash_idx')
			.on(table.discordIdHash)
			.where(sql`discord_id_hash IS NOT NULL`),
		uniqueIndex('players_nakama_user_id_idx')
			.on(table.nakamaUserId)
			.where(sql`nakama_user_id IS NOT NULL`),
	],
)

// Unused since game sign-in moved to Nakama sessions; kept for its history.
export const refreshTokens = pgTable(
	'refresh_tokens',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id, { onDelete: 'cascade' }),
		tokenHash: text('token_hash').notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [uniqueIndex('refresh_tokens_hash_idx').on(table.tokenHash)],
)

export const gameResults = pgTable('game_results', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	modId: varchar('mod_id', { length: 128 }).notNull(),
	players: jsonb('players').notNull(),
	result: jsonb('result').notNull(),
	startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
	endedAt: timestamp('ended_at', { withTimezone: true }).notNull().defaultNow(),
})

export const chatLogs = pgTable('chat_logs', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	// UUID of the sender at send time; an anonymous id after account deletion
	// (gateways/player-anonymization.gateway.ts)
	playerId: text('player_id').notNull(),
	// Hashed Steam ID (steam_id_hash); kept after account deletion only when
	// the player has a ban record
	moderationId: text('moderation_id'),
	message: text('message').notNull(),
	flagged: boolean('flagged').notNull().default(false),
	// The earliest the line may go: sentAt + 90 days, or + 180 days for a
	// flagged line, which the sweep keeps longer while a report or ban uses it
	// (features/retention). NULL on older flagged lines: read as sentAt + 180 days.
	expiresAt: timestamp('expires_at', { withTimezone: true }),
	moderationVerdict: jsonb('moderation_verdict'),
	sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
	// The Nakama outbox entry a mirrored line came from (unique when set).
	mirrorKey: varchar('mirror_key', { length: 64 }),
	// The lobby instance (reports.lobbyId's id); codes are reused. Null for
	// lines mirrored before it was sent (migration 0053).
	lobbyId: uuid('lobby_id'),
}, (t) => [
	index('chat_logs_lobby_id_sent_idx')
		.on(t.lobbyId, t.sentAt)
		.where(sql`lobby_id IS NOT NULL`),
])

export const actionLogs = pgTable('action_logs', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	playerId: text('player_id').notNull(),
	actionType: varchar('action_type', { length: 128 }).notNull(),
	payload: jsonb('payload').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// Singleton row (id = 1) holding server-wide config values.
// NOTE: the active season is NOT stored here — it is derived from the seasons
// table (the row with ended_at IS NULL). See getCurrentSeason().
export const serverConfig = pgTable('server_config', {
	id: integer('id').primaryKey().default(1),
	// Unused: the Notice version is in code (@bmp/types notice.ts). Kept so a
	// running older API color can still read the row; drop it in a later release.
	tosVersion: integer('tos_version').notNull().default(1),
	// Runtime-toggleable feature flags, admin-editable via
	// webadmin/config.route.ts's PATCH /config/feature-flags. Previously
	// chatEnabled/rankedEnabled were env-var-only (no persistence path); see
	// migration 0036 for the rollout note on matching production env values.
	chatEnabled: boolean('chat_enabled').notNull().default(false),
	rankedEnabled: boolean('ranked_enabled').notNull().default(true),
	casualQueueEnabled: boolean('casual_queue_enabled').notNull().default(true),
	groupQueueEnabled: boolean('group_queue_enabled').notNull().default(true),
	lobbyCreationEnabled: boolean('lobby_creation_enabled')
		.notNull()
		.default(true),
	// Finished games count toward avatar achievements (Nakama). On by
	// default (migration 0058).
	achievementsEnabled: boolean('achievements_enabled')
		.notNull()
		.default(true),
	// The strike ladders' steps (features/strikes/ladder.ts). Null: the defaults.
	chatLadderSteps: jsonb('chat_ladder_steps'),
	playLadderSteps: jsonb('play_ladder_steps'),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// One row per official mod — version string and download URL.
export const modVersions = pgTable('mod_versions', {
	modId: varchar('mod_id', { length: 64 }).primaryKey(),
	displayName: varchar('display_name', { length: 64 }).notNull(),
	version: varchar('version', { length: 32 }).notNull().default('0.0.0'),
	downloadUrl: text('download_url').notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

export const flaggedMessages = pgTable('flagged_messages', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	playerId: text('player_id').notNull(),
	message: text('message').notNull(),
	matches: jsonb('matches').notNull(),
	flaggedAt: timestamp('flagged_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	// The Nakama outbox entry a mirrored message came from (unique when set).
	mirrorKey: varchar('mirror_key', { length: 64 }),
})

export const reports = pgTable('reports', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	// Unique per lobby instance — same code can be reused across different lobbies
	lobbyId: uuid('lobby_id').notNull(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	reporterId: text('reporter_id').notNull(),
	reportedId: text('reported_id').notNull(),
	// Fixed taxonomy (see ReportType/REPORT_TYPES in report.gateway.ts), validated
	// app-level only -- no DB CHECK constraint, matching playerBans.banType's
	// precedent.
	type: varchar('type', { length: 64 }).notNull(),
	// The most recent lobbyRuns row for this report's lobbyCode at submission
	// time (resolved in report.gateway.ts's submitReport()) -- nullable, since a
	// report filed before any match started on this lobby has nothing to link.
	// This is the actual "match" identifier §15.6 needs for replay/log linking;
	// lobbyId above is a distinct, ephemeral, in-memory lobby-instance id.
	runId: uuid('run_id'),
	// 'open' | 'resolved' -- moderator-settable via PATCH .../resolve. One-way.
	status: varchar('status', { length: 16 }).notNull().default('open'),
	message: text('message'),
	// Submitter-added detail from their scoped /reports/:id status page (§15.5),
	// kept distinct from `message` (the in-game submission-time note).
	additionalDetail: text('additional_detail'),
	// Set once, when the game's one-time page for this report is first opened.
	// Later opens of the plain address show only "Submitted".
	pageOpenedAt: timestamp('page_opened_at', { withTimezone: true }),
	// Set when the reporter withdrew it before staff decided.
	withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
	// Set once, when the reporter was told staff acted on the player they reported.
	reporterToldAt: timestamp('reporter_told_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
}, (t) => [
	// The service queue's subject card: reports against and by a player.
	index('reports_reported_idx').on(t.reportedId),
	index('reports_reporter_idx').on(t.reporterId),
])

// A player's Contest of a match: made in the game, or from the website after
// the match. A match has one queue item (service_queue_items, type 'contest',
// source_id = run id) and this table holds every Contest it carries, one per
// player.
export const contests = pgTable(
	'contests',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		runId: varchar('run_id', { length: 36 }).notNull(),
		// 'in_game' | 'website'
		kind: varchar('kind', { length: 16 }).notNull(),
		contesterId: uuid('contester_id')
			.notNull()
			.references(() => players.id),
		// The player contested in the game; null for a website Contest.
		againstId: uuid('against_id').references(() => players.id),
		// 'stalling' | 'rule_breaking' | 'other', set on the Contest page.
		reason: varchar('reason', { length: 16 }),
		detail: text('detail'),
		// Set once, when the Contest's one-time page is first opened.
		pageOpenedAt: timestamp('page_opened_at', { withTimezone: true }),
		// Set when the contester withdrew it before staff decided.
		withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [uniqueIndex('contests_run_contester_idx').on(t.runId, t.contesterId)],
)

// Chat messages saved when a lobby receives a report.
// Contains the buffered history at report time plus all subsequent messages.
export const reportedLobbyMessages = pgTable('reported_lobby_messages', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	lobbyId: uuid('lobby_id').notNull(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	playerId: text('player_id').notNull(),
	displayName: varchar('display_name', { length: 64 }).notNull(),
	message: text('message').notNull(),
	sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

// Pre-approved chat messages that bypass obscenity moderation.
// Stored in normalized form (lowercase, trimmed, trailing single punctuation stripped
// where applicable — pure-punctuation entries stored as-is).
// Managed via POST /admin/refresh-config after external DB updates.
export const chatAllowlist = pgTable('chat_allowlist', {
	message: varchar('message', { length: 200 }).primaryKey(),
})

export const matchmakingMatches = pgTable('matchmaking_matches', {
	matchId: varchar('match_id', { length: 36 }).primaryKey(),
	// Not unique: Nakama reuses lobby codes (migration 0047).
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	modId: varchar('mod_id', { length: 128 }).notNull(),
	gameMode: varchar('game_mode', { length: 128 }).notNull(),
	players: jsonb('players').notNull(),
	lobbyState: jsonb('lobby_state').notNull(),
	status: varchar('status', { length: 32 }).notNull().default('active'),
	// Server-stamped moment the run actually began — basis for server-measured
	// timing leaderboards (e.g. speedrun fastest time). NULL until the host starts.
	gameStartedAt: timestamp('game_started_at', { withTimezone: true }),
	// The authoritative, first-applied result (§11.6: "first report wins").
	// Persisted here (survives the in-memory match being torn down) so a LATER
	// report for the same matchId can be compared against it instead of just
	// 404ing -- a match, differing, no-op, or a matchResultConflicts row.
	resultPlacements: jsonb('result_placements'),
	resultReportedBy: text('result_reported_by'),
	resultReportedAt: timestamp('result_reported_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// A second report for an already-resolved match whose placements don't match
// the first (authoritative) report. Per §21.5: the first report's outcome
// always stands automatically -- this is purely a flag for manual moderator
// review, never itself a trigger for a rating change.
export const matchResultConflicts = pgTable('match_result_conflicts', {
	id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
	matchId: varchar('match_id', { length: 36 }).notNull(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	firstReporterId: text('first_reporter_id').notNull(),
	firstPlacements: jsonb('first_placements').notNull(),
	conflictingReporterId: text('conflicting_reporter_id').notNull(),
	conflictingPlacements: jsonb('conflicting_placements').notNull(),
	status: varchar('status', { length: 16 }).notNull().default('open'), // open | resolved
	resolutionNotes: text('resolution_notes'),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// A candidate "wrongful auto-forfeit" -- a player came back shortly after
// Nakama forfeited them out of a ranked match for being disconnected (mirrored
// in as a `forfeit` outbox entry). Purely a flag for a moderator to review
// and, if it really was wrongful, void via void-match.ts's voidMatch() --
// never an automatic rating change, since the reconnect timing alone isn't
// proof the forfeit was wrong.
export const forfeitReconciliationFlags = pgTable(
	'forfeit_reconciliation_flags',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		matchId: varchar('match_id', { length: 36 }).notNull(),
		lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
		playerId: uuid('player_id').notNull(),
		forfeitedAt: timestamp('forfeited_at', { withTimezone: true }).notNull(),
		reconnectedAt: timestamp('reconnected_at', {
			withTimezone: true,
		}).notNull(),
		status: varchar('status', { length: 16 }).notNull().default('open'), // open | voided | dismissed
		resolutionNotes: text('resolution_notes'),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
)

// Single lightweight pointer/index row per moderation item needing human
// review, across all 5 source types (see service-queue.gateway.ts). Every
// item-creation site inserts here via the shared enqueueServiceQueueItem
// helper -- this table is the ONLY thing the admin Service Queue list page
// reads (no join across the 5 source tables).
//
// status is a deliberately simplified 'open'|'resolved' vocabulary --
// collapsed from whichever richer vocabulary the source table (if any) uses
// (e.g. forfeit_reconciliation_flags.status is 'open'|'voided'|'dismissed').
// resolutionAction records which specific verb actually closed it (e.g.
// 'resolve', 'dismiss', 'void', 'ban_chat', 'ban_queue', 'ban_account').
// This table is NOT the sole source of truth for the 3 mature types
// (reports, match_result_conflicts, forfeit_reconciliation_flags): reports.status
// has a real independent reader today (the player-scoped GET /api/reports/:id
// status page) so it must stay accurate -- resolving one of those 3 types
// writes BOTH the source table's own status column (via the queue's
// setReportStatus/setMatchConflictStatus/setForfeitFlagStatus writes) and this
// row's status, in one transaction. For the 2 gap types (flagged_chat, anti_cheat)
// -- confirmed via grep to have zero other readers of any status-like
// concept -- this table alone is authoritative; no status column was added
// to flagged_messages or match_run_logs for this.
export const serviceQueueItems = pgTable(
	'service_queue_items',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		// Fixed taxonomy, app-level validated only (see SERVICE_QUEUE_ITEM_TYPES
		// in service-queue.gateway.ts) -- same no-DB-CHECK precedent as
		// reports.type/playerBans.banType. 'report' | 'flagged_chat' |
		// 'match_conflict' | 'forfeit_reconciliation' | 'anti_cheat'.
		itemType: varchar('item_type', { length: 32 }).notNull(),
		// Stringified PK of the source row: reports.id / flagged_messages.id /
		// match_result_conflicts.id / forfeit_reconciliation_flags.id (all
		// integers, stored as text) -- EXCEPT anti_cheat, where match_run_logs
		// has no single-column id (composite PK runId+playerId), so sourceId is
		// lobby_runs.id (the run's uuid) and subjectPlayerId (below) supplies the
		// other half of the composite key. No separate sourceTable column: the
		// mapping itemType -> table/query-fn is a fixed 1:1 the action/detail
		// dispatch registries already encode, so a redundant column would only
		// invite drift.
		// anti_cheat is the exception: 'runId:playerId' (migration 0054), and
		// integrity is 'playerId:YYYY-MM-DD' (one item per player per UTC day).
		sourceId: varchar('source_id', { length: 80 }).notNull(),
		// The player this item is "about", for a future cross-type "all open
		// items about this player" query. text, not uuid -- matches this
		// schema's existing precedent of playerId columns being `text` where a
		// temp/dev account must still be representable (reports.reportedId,
		// flaggedMessages.playerId, matchRunLogs.playerId are all text; only
		// forfeitReconciliationFlags.playerId is uuid). Null for match_conflict
		// -- a result conflict implicates a MATCH, not a single accused player
		// (two reporters disagree; neither is "the subject").
		subjectPlayerId: text('subject_player_id'),
		status: varchar('status', { length: 16 }).notNull().default('open'), // open | resolved
		// Higher first; set at enqueue and on every change by
		// features/service-queue/priority.ts.
		priority: integer('priority'),
		// Pre-rendered one-line list-row description, computed at insert time by
		// the type-specific caller -- this is what makes the list page joinless.
		summary: text('summary').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		resolvedAt: timestamp('resolved_at', { withTimezone: true }),
		// 'admin:<playerId>' | 'moderator:<playerId>' -- same convention as
		// playerBans.issuedBy / playerBans.liftedBy.
		resolvedBy: text('resolved_by'),
		resolutionAction: varchar('resolution_action', { length: 32 }),
		resolutionNotes: text('resolution_notes'),
		// A moderator working the item: 'moderator:<id>' | 'admin:<id>' until
		// claimedUntil (features/service-queue/claim.ts).
		claimedBy: text('claimed_by'),
		claimedUntil: timestamp('claimed_until', { withTimezone: true }),
		// What the item was raised with that scoring reads later
		// (features/service-queue/types.ts ItemContext): the lobby kind, the
		// integrity trigger.
		context: jsonb('context').notNull().default(sql`'{}'::jsonb`),
		updatedAt: timestamp('updated_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		// Defensive dedupe: the same source row should never enqueue twice.
		// Also lets enqueueServiceQueueItem be an onConflictDoNothing upsert
		// instead of needing its own pre-check.
		uniqueIndex('service_queue_items_type_source_idx').on(
			t.itemType,
			t.sourceId,
		),
		// Backs the list page's default query: filter by status/itemType, sort
		// by createdAt desc.
		index('service_queue_items_status_type_created_idx').on(
			t.status,
			t.itemType,
			t.createdAt,
		),
		index('service_queue_items_subject_player_idx')
			.on(t.subjectPlayerId)
			.where(sql`subject_player_id IS NOT NULL`),
		index('service_queue_items_status_priority_idx').on(
			t.status,
			t.priority,
			t.createdAt,
		),
	],
)

// The audit trail of a queue item: who viewed, claimed, released, acted on,
// noted or reopened it (features/service-queue/types.ts ItemEventKind).
export const serviceQueueItemEvents = pgTable(
	'service_queue_item_events',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		itemId: integer('item_id')
			.notNull()
			.references(() => serviceQueueItems.id, { onDelete: 'cascade' }),
		kind: varchar('kind', { length: 16 }).notNull(),
		// 'moderator:<id>' | 'admin:<id>' | 'system'
		actor: text('actor').notNull(),
		action: varchar('action', { length: 32 }),
		note: text('note'),
		detail: jsonb('detail'),
		at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [index('service_queue_item_events_item_idx').on(t.itemId, t.at)],
)

// A moderator's warning (the service queue's warn action): never expires,
// shown on the player's subject card, and sent to them as NotifyCode.WARNED.
export const playerWarnings = pgTable(
	'player_warnings',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		itemId: integer('item_id').references(() => serviceQueueItems.id, {
			onDelete: 'set null',
		}),
		message: text('message').notNull(),
		issuedBy: text('issued_by').notNull(),
		issuedAt: timestamp('issued_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		// Set when staff lift the warning (a granted appeal); a lifted warning no longer counts as a strike.
		liftedAt: timestamp('lifted_at', { withTimezone: true }),
		liftedBy: text('lifted_by'),
	},
	(t) => [index('player_warnings_player_idx').on(t.playerId)],
)

// A player's appeal of one punishment, or of the network ban that blocks them.
// Each one is also a service queue item (itemType 'appeal', sourceId = this id).
// A punishment is a player_bans or player_warnings row, told apart by id alone.
export const appeals = pgTable(
	'appeals',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		// 'punishment' | 'network_ban'
		targetKind: varchar('target_kind', { length: 16 }).notNull(),
		punishmentId: uuid('punishment_id'),
		// The network bans that covered the player's address when they appealed.
		networkBanIds: jsonb('network_ban_ids').notNull().default(sql`'[]'::jsonb`),
		message: text('message').notNull(),
		// 'open' | 'denied' | 'granted'
		status: varchar('status', { length: 16 }).notNull().default('open'),
		decisionReason: text('decision_reason'),
		// 'lifted' | 'shortened' on a granted appeal
		outcome: varchar('outcome', { length: 16 }),
		decidedBy: text('decided_by'),
		decidedAt: timestamp('decided_at', { withTimezone: true }),
		// When Nakama confirmed the player's decision Notification.
		notifiedAt: timestamp('notified_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [
		index('appeals_player_idx').on(t.playerId, t.createdAt),
		index('appeals_punishment_idx').on(t.punishmentId),
	],
)

// A staff note on a player (the player page). Staff read it; the player never does.
export const playerNotes = pgTable(
	'player_notes',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		authorId: uuid('author_id').notNull(),
		note: text('note').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [index('player_notes_player_idx').on(t.playerId, t.createdAt)],
)

// Unused since the move to Nakama (which holds disconnect grace itself); kept
// so the old rows survive. Was a disconnected player's 2-minute countdown
// before auto-forfeit, durable across a bmp-api restart. No FK on playerId, same
// precedent as forfeitReconciliationFlags above.
export const gracePeriods = pgTable('grace_periods', {
	id: uuid('id').primaryKey().defaultRandom(),
	playerId: uuid('player_id').notNull(),
	lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
	displayName: text('display_name').notNull(),
	disconnectedAt: timestamp('disconnected_at', {
		withTimezone: true,
	}).notNull(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// The instant queue ranges (features/instant-queue/ranges.ts): per ranked
// queue, the floor and ceiling of the ratings that queue among each other at
// once, with how long each waits before its range opens up. A row with both
// edges empty is no range.
export const instantQueueRanges = pgTable(
	'instant_queue_ranges',
	{
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		// The ranges apply only while on; the values are kept when off.
		enabled: boolean('enabled').notNull().default(false),
		floor: integer('floor'),
		ceiling: integer('ceiling'),
		floorMultiplier: real('floor_multiplier').notNull().default(1),
		ceilingMultiplier: real('ceiling_multiplier').notNull().default(1),
		updatedAt: timestamp('updated_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [primaryKey({ columns: [t.modId, t.gameMode] })],
)
// The Cocktail deck Ranked plays: a name and one to three deck keys, or
// random (three decks rolled for every Cocktail tile of a game's Draft, or one
// roll for every tile with sameEveryTile; decks is then empty). A single row
// (id 1); no row means the mod falls back to its built-in recipe.
export const rankedCocktail = pgTable('ranked_cocktail', {
	id: integer('id').primaryKey().default(1),
	name: varchar('name', { length: 64 }).notNull(),
	decks: jsonb('decks').$type<string[]>().notNull(),
	random: boolean('random').notNull().default(false),
	sameEveryTile: boolean('same_every_tile').notNull().default(false),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

export const matchmakingRatings = pgTable(
	'matchmaking_ratings',
	{
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		season: integer('season').notNull(),
		rating: integer('rating').notNull().default(600),
		wins: integer('wins').notNull().default(0),
		losses: integer('losses').notNull().default(0),
		gamesPlayed: integer('games_played').notNull().default(0),
		// Secondary per-season personal best, ranked alongside (not instead of) rating.
		// Meaning is mod-defined (see metrics.config.ts): score for PvP (higher better),
		// duration in ms for speedrun (lower better). NULL until the player sets one.
		seasonBest: bigint('season_best', { mode: 'number' }),
		// A score board (PvP) also keeps the season best as score text, with the
		// sort key: array length, then the array from the top entry down. A row
		// compare on (len, rev) gives the OmegaNum order. NULL on a time board.
		seasonBestLen: smallint('season_best_len'),
		seasonBestRev: doublePrecision('season_best_rev').array(),
		seasonBestText: text('season_best_text'),
		bestMatchId: varchar('best_match_id', { length: 36 }),
		bestAt: timestamp('best_at', { withTimezone: true }),
		lastMatchAt: timestamp('last_match_at', { withTimezone: true }),
		decayAppliedAt: timestamp('decay_applied_at', { withTimezone: true }),
		updatedAt: timestamp('updated_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.modId, t.gameMode, t.season] }),
		index('mmr_rating_idx').on(t.modId, t.gameMode, t.season, t.rating),
	],
)

// No longer written (the website ranks straight off matchmaking_ratings);
// kept for its history.
export const leaderboardCache = pgTable(
	'leaderboard_cache',
	{
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		season: integer('season').notNull(),
		rank: integer('rank').notNull(),
		playerId: uuid('player_id').notNull(),
		displayName: varchar('display_name', { length: 64 }).notNull(),
		rating: integer('rating').notNull(),
		wins: integer('wins').notNull(),
		losses: integer('losses').notNull(),
		gamesPlayed: integer('games_played').notNull(),
		// Cached copy of the player's secondary season best for display alongside rank.
		seasonBest: bigint('season_best', { mode: 'number' }),
		updatedAt: timestamp('updated_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.modId, t.gameMode, t.season, t.rank] }),
		index('lb_player_idx').on(t.modId, t.gameMode, t.season, t.playerId),
	],
)

// Each player's place on each board, once a day, for the Leaderboards page's
// "Last week" column (features/stats/rank-snapshot.job.ts). Kept 30 days.
export const leaderboardRankSnapshots = pgTable(
	'leaderboard_rank_snapshots',
	{
		season: integer('season').notNull(),
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		takenOn: date('taken_on').notNull(),
		playerId: uuid('player_id').notNull(),
		rank: integer('rank').notNull(),
	},
	(t) => [
		primaryKey({
			columns: [t.season, t.modId, t.gameMode, t.takenOn, t.playerId],
		}),
	],
)

export const seasons = pgTable('seasons', {
	id: serial('id').primaryKey(),
	name: varchar('name', { length: 64 }).notNull(),
	startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
	endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
	endedAt: timestamp('ended_at', { withTimezone: true }),
	// When Nakama confirmed it told the ranked players how the season ended.
	endNotifiedAt: timestamp('end_notified_at', { withTimezone: true }),
})

// Beta Seasons: the ranked seasons of the Discord queue era, before Nakama.
// They are read-only history, kept apart from `seasons` because rollover and
// Nakama's carry-over read that table's serial ids as one sequence. Players
// are known only by `discord_id_hash`, the same value as
// `players.discord_id_hash`, so a legacy row links to an account when the
// hashes match (scripts/import-beta-seasons.ts writes these tables).
export const betaSeasons = pgTable('beta_seasons', {
	number: integer('number').primaryKey(),
	name: varchar('name', { length: 64 }).notNull(),
	startedAt: timestamp('started_at', { withTimezone: true }),
	endedAt: timestamp('ended_at', { withTimezone: true }),
})

// One player's final place on one Beta Season board.
export const betaSeasonStandings = pgTable(
	'beta_season_standings',
	{
		season: integer('season').notNull(),
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		discordIdHash: text('discord_id_hash').notNull(),
		// The player's name in the queue bot at the time, shown while no
		// account has that Discord account linked.
		name: varchar('name', { length: 128 }).notNull(),
		rank: integer('rank').notNull(),
		rating: doublePrecision('rating').notNull(),
		peakRating: doublePrecision('peak_rating'),
		wins: integer('wins').notNull(),
		losses: integer('losses').notNull(),
		gamesPlayed: integer('games_played').notNull(),
	},
	(t) => [
		primaryKey({
			columns: [t.season, t.modId, t.gameMode, t.discordIdHash],
		}),
		index('beta_standings_board_rank_idx').on(
			t.season,
			t.modId,
			t.gameMode,
			t.rank,
		),
		index('beta_standings_player_idx').on(t.discordIdHash),
	],
)

// One player's side of one Beta Season ranked game.
export const betaSeasonGames = pgTable(
	'beta_season_games',
	{
		season: integer('season').notNull(),
		modId: varchar('mod_id', { length: 128 }).notNull(),
		gameMode: varchar('game_mode', { length: 128 }).notNull(),
		// The source system's game id, unique within a season.
		matchKey: varchar('match_key', { length: 64 }).notNull(),
		discordIdHash: text('discord_id_hash').notNull(),
		playedAt: timestamp('played_at', { withTimezone: true }).notNull(),
		opponentIdHash: text('opponent_id_hash'),
		opponentName: varchar('opponent_name', { length: 128 }),
		result: varchar('result', { length: 8 }).notNull(),
		ratingAfter: doublePrecision('rating_after'),
		ratingChange: doublePrecision('rating_change'),
		deck: varchar('deck', { length: 64 }),
		stake: varchar('stake', { length: 64 }),
	},
	(t) => [
		primaryKey({ columns: [t.season, t.matchKey, t.discordIdHash] }),
		index('beta_games_player_idx').on(
			t.discordIdHash,
			t.season,
			t.gameMode,
			t.playedAt,
		),
	],
)

// Games from the legacy website's uploaded logs, converted to the replay
// event format. The uploader is keyed by the salted Discord id hash, so a game
// shows on the live account that has the same Discord account linked. Kept
// apart from match_run_logs: these never expire and are not anti-cheat input.
export const legacyGameLogs = pgTable(
	'legacy_game_logs',
	{
		id: integer('id').primaryKey(),
		discordIdHash: text('discord_id_hash'),
		ownerName: varchar('owner_name', { length: 128 }),
		opponentName: varchar('opponent_name', { length: 128 }),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		endedAt: timestamp('ended_at', { withTimezone: true }),
		// False when the log's time zone was a guess.
		timeExact: boolean('time_exact').notNull(),
		result: varchar('result', { length: 8 }),
		deck: varchar('deck', { length: 64 }),
		stake: varchar('stake', { length: 64 }),
		seed: varchar('seed', { length: 32 }),
		betaSeason: integer('beta_season'),
		betaMatchKey: varchar('beta_match_key', { length: 64 }),
		ownerEvents: text('owner_events').notNull(),
		opponentEvents: text('opponent_events'),
		sharedAt: timestamp('shared_at', { withTimezone: true }),
	},
	(t) => [
		index('legacy_game_logs_owner_idx').on(t.discordIdHash, t.startedAt),
		index('legacy_game_logs_beta_idx').on(
			t.discordIdHash,
			t.betaSeason,
			t.betaMatchKey,
		),
	],
)

// What the owner's season replay overwrote, kept so the old board can come back
// (features/ratings/season-replay-apply.service.ts).
export const seasonReplayBackups = pgTable('season_replay_backups', {
	id: uuid('id').primaryKey().defaultRandom(),
	season: integer('season').notNull(),
	createdBy: text('created_by').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	data: jsonb('data').notNull(),
})

// Launcher release hosting -- the new-launcher repo (github.com/Balatro-Multiplayer/new-launcher)
// is private for anti-cheat reasons, so end users can't be pointed at its
// GitHub Releases page directly (no auth, and the repo itself must stay
// hidden). Its CI still builds and uploads every platform binary to a real
// (private) GitHub Release though, so this table stores a *reference* to
// that release's assets (see features/launcher-releases/launcher-github-releases.service.ts
// for the authenticated GitHub calls that resolve/proxy them) rather than
// hosting the bytes itself -- an earlier version of this table stored a
// local disk path per asset and required uploading every binary through
// this server's own admin UI, which hit Cloudflare's request-size cap when
// uploading multiple platforms together. Serves update-checks/downloads via
// the public GET /api/launcher/latest + /api/launcher/download/:version/:platform
// endpoints, unchanged by this switch. Replaces the old modReleases/modBranches
// ("mod_release"/"mod_branches") tables, which pointed at external GitHub-asset
// URLs directly (no per-asset id/hash tracking) -- dropped in the same
// migration that originally added these.
export const launcherPlatformEnum = pgEnum('launcher_platform', [
	'windows',
	'mac',
	'linux',
])
export type LauncherPlatform = (typeof launcherPlatformEnum.enumValues)[number]

// "Latest" is derived (highest id/createdAt), not an explicit flag -- there's
// no release-channel concept here (see launcherReleaseAssets below), just one
// linear version history.
export const launcherReleases = pgTable('launcher_release', {
	id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
	version: varchar('version', { length: 64 }).notNull().unique(),
	// The GitHub release tag this row was resolved from (e.g. "v0.2.0",
	// version above has the leading "v" stripped) -- needed to re-resolve
	// this release's assets later (the admin UI's "re-sync" action) without
	// the admin having to remember/retype which tag it came from.
	githubReleaseTag: varchar('github_release_tag', { length: 128 }).notNull(),
	notes: text('notes'),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow()
		.$onUpdate(() => new Date()),
})

// One row per (release, platform) -- a GitHub release can be missing a
// platform (e.g. the Mac build failed that run), so this is a child table
// rather than three nullable column groups on launcherReleases, same as
// before. githubAssetId is GitHub's own numeric release-asset id, used to
// resolve a download via GET /repos/{owner}/{repo}/releases/assets/{id}
// (see launcher-github-releases.service.ts) -- no bytes live in this
// database or on this server's disk. sha256 comes from GitHub's own asset
// digest field and still lets a launcher verify its download before
// self-replacing, unchanged from before.
export const launcherReleaseAssets = pgTable(
	'launcher_release_asset',
	{
		id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
		releaseId: integer('release_id')
			.notNull()
			.references(() => launcherReleases.id, { onDelete: 'cascade' }),
		platform: launcherPlatformEnum('platform').notNull(),
		githubAssetId: integer('github_asset_id').notNull(),
		originalFilename: text('original_filename').notNull(),
		fileSize: integer('file_size').notNull(),
		sha256: varchar('sha256', { length: 64 }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		uniqueIndex('launcher_release_asset_release_platform_idx').on(
			t.releaseId,
			t.platform,
		),
	],
)

export const blogPostKindEnum = pgEnum('blog_post_kind', [
	'patch_notes',
	'news',
])
export type BlogPostKind = (typeof blogPostKindEnum.enumValues)[number]

export const blogPostStatusEnum = pgEnum('blog_post_status', [
	'draft',
	'published',
])
export type BlogPostStatus = (typeof blogPostStatusEnum.enumValues)[number]

// Patch notes / news posts, authored via the admin Blog page (Tiptap editor
// in apps/web, HTML sanitized server-side in features/webadmin/blog.route.ts
// before it ever reaches this table) and pulled by the launcher's
// GET /api/blog/latest (features/blog/blog.route.ts). "Latest per category"
// is derived (highest publishedAt among status='published' rows for that
// kind), not an explicit flag -- same "latest = most recent" precedent as
// launcherReleases above.
//
// status/publishedAt is a deliberate two-column draft/publish model rather
// than a single nullable timestamp: publishing always bumps publishedAt to
// now (so an unpublish-then-republish can become "latest" again), while
// unpublishing only flips status back to 'draft' and leaves publishedAt
// alone, so the admin UI can still show when a post was last live even
// while it's pulled back to draft.
export const blogPosts = pgTable('blog_post', {
	id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
	kind: blogPostKindEnum('kind').notNull(),
	title: varchar('title', { length: 200 }).notNull(),
	// Sanitized HTML only -- see blog.route.ts's allowlist, chosen to match
	// exactly what the launcher's QLabel rich-text engine can render.
	bodyHtml: text('body_html').notNull(),
	status: blogPostStatusEnum('status').notNull().default('draft'),
	publishedAt: timestamp('published_at', { withTimezone: true }),
	// Not a FK -- same pattern as actionLogs.playerId, so a deleted/altered
	// player row never blocks or cascade-deletes a historical post.
	authorPlayerId: text('author_player_id').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow()
		.$onUpdate(() => new Date()),
})

// Three-tier moderation bans. One row per ban; a player may hold several active
// bans of different types simultaneously. A ban is ACTIVE while
// liftedAt IS NULL AND (expiresAt IS NULL OR expiresAt > now()).
//   chat    — cannot send chat messages; can still play and queue
//   queue   — cannot join matchmaking; private lobbies unaffected
//   account — denied Nakama sign-in (game client); website login still works
export const playerBans = pgTable(
	'player_bans',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		// Intentionally NOT onDelete: 'cascade' — players are soft-deleted, never
		// hard-deleted, specifically so ban history survives account deletion
		// (defense in depth: any future code path that did hard-delete a players
		// row would fail loudly here instead of silently wiping ban records).
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		banType: text('ban_type').notNull(), // 'chat' | 'queue' | 'account'
		// null = permanent, or a timed ban whose clock has not started (then
		// durationMs is set). Nakama starts the clock when the player is first
		// told and the mirror stores the end here.
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		// The length of a timed chat, queue or account ban; null for a permanent one.
		durationMs: bigint('duration_ms', { mode: 'number' }),
		issuedBy: text('issued_by').notNull(), // moderator display name or 'system'
		issuedAt: timestamp('issued_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		reason: text('reason').notNull().default(''),
		liftedAt: timestamp('lifted_at', { withTimezone: true }), // set when lifted early
		liftedBy: text('lifted_by'),
		// When Nakama confirmed the player's "ban ended" Notification.
		endNotifiedAt: timestamp('end_notified_at', { withTimezone: true }),
	},
	(t) => [index('player_bans_player_idx').on(t.playerId)],
)

// A durable, self-service mute: muterId suppresses mutedId's chat messages on
// their own client (never enforced server-side -- see mute.gateway.ts). Unlike
// player_bans, cascading on delete is correct here: a mute has no forensic/
// moderation value once either account is gone.
export const playerMutes = pgTable(
	'player_mutes',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		muterId: uuid('muter_id')
			.notNull()
			.references(() => players.id, { onDelete: 'cascade' }),
		mutedId: uuid('muted_id')
			.notNull()
			.references(() => players.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		uniqueIndex('player_mutes_pair_idx').on(t.muterId, t.mutedId),
		index('player_mutes_muter_idx').on(t.muterId),
	],
)

// One row per game run, any lobby type (matchmaking/private/practice). This is
// the anchor `matchRunLogs` hangs off of, since `matchmakingMatches` only
// exists for ranked/casual queue games and practice/private runs need an
// anchor too. Created the moment the server observes the first log event for
// a lobby (see features/replay-log), finalized when the run ends one way or
// another (result reported, host stops the game, or the lobby is abandoned).
export const lobbyRuns = pgTable(
	'lobby_runs',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		lobbyCode: varchar('lobby_code', { length: 6 }).notNull(),
		modId: varchar('mod_id', { length: 128 }).notNull(),
		lobbyType: varchar('lobby_type', { length: 16 }).notNull(), // 'public' | 'private'
		matchmakingMatchId: varchar('matchmaking_match_id', { length: 36 }),
		status: varchar('status', { length: 16 }).notNull().default('active'), // active | completed | abandoned | terminated
		startedAt: timestamp('started_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		finalizedAt: timestamp('finalized_at', { withTimezone: true }),
		// Each player's joins, leaves and rejoins with the log counts the server held at
		// the end (RunConnections in features/nakama/mirror.service.ts). Null for a
		// run mirrored before Nakama kept them.
		connections: jsonb('connections'),
	},
	(t) => [index('lobby_runs_lobby_code_idx').on(t.lobbyCode)],
)

// One row per (run, player) -- the compact replay/anti-cheat artifact itself.
// `compressedEvents` is the gzip+base64 block over the whole finalized carbon
// stream (manifest + events + END + CHK), per lib/replay_log.lua's Phase 2
// design: block-level compression, not per-event. `carbonHash` is the CHK
// value the client itself computed and broadcast (verbatim, not recomputed
// here) -- Phase 8's evaluateAntiCheat is what actually re-derives and
// compares it, recording the outcome in `flagReason`.
export const matchRunLogs = pgTable(
	'match_run_logs',
	{
		runId: uuid('run_id')
			.notNull()
			.references(() => lobbyRuns.id, { onDelete: 'cascade' }),
		playerId: text('player_id').notNull(),
		compressedEvents: text('compressed_events').notNull(),
		carbonHash: text('carbon_hash'),
		eventCount: integer('event_count').notNull().default(0),
		status: varchar('status', { length: 16 }).notNull().default('partial'), // partial | complete
		// null | 'hash_mismatch' | 'elapsed_time_gate' | 'unverified_log' -- set
		// by Phase 8's evaluateAntiCheat at ranked result resolution.
		flagReason: varchar('flag_reason', { length: 32 }),
		finalizedAt: timestamp('finalized_at', { withTimezone: true }),
		// The earliest the log may go: the run's end + 180 days. The sweep keeps
		// it longer while a report or ban uses the run (features/retention).
		// NULL on older flagged or disputed logs: read as finalizedAt + 180 days.
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		// When this player shared their own side of the match, or NULL. Only the
		// share route writes it: the mirror upsert leaves it alone, and sharing
		// never changes how long the row lives.
		sharedAt: timestamp('shared_at', { withTimezone: true }),
	},
	(t) => [primaryKey({ columns: [t.runId, t.playerId] })],
)

// One row per mod known to the platform -- populated by the hourly
// Thunderstore-only sync (features/mods/mods-sync.service.ts,
// thunderstore-mod-index.service.ts). This is the launcher-facing catalog
// (GET /api/mods, /api/mods/:id) -- distinct from launcherReleases/
// launcherReleaseAssets above, which is the unrelated launcher binary/update
// channel (a different piece of software from the mods this table tracks).
// See drizzle/0041_mod_registry_thunderstore_only.sql for how rows from the
// older GitHub-sourced index were carried over.
export const modRegistry = pgTable('mod_registry', {
	// The public, stable id every client keys on. Rows carried over from the
	// GitHub-index era keep their legacy id (e.g. "MultiplayerAPI", "smods")
	// once claimed by a Thunderstore package -- the launcher hardcodes some of
	// them and names install folders after them. Rows first seen on
	// Thunderstore get its full_name ("Owner-ModName") as their id.
	id: varchar('id', { length: 128 }).primaryKey(),
	// The sync key: Thunderstore's full_name for the package this row tracks.
	// Null for a custom row (isCustom), which no package ever tracks, and for
	// a carried-over row no package has claimed yet, which the next
	// successful sync prunes.
	thunderstoreFullName: varchar('thunderstore_full_name', {
		length: 128,
	}).unique(),
	// Written on insert only, never by a later sync -- the launcher derives a
	// mod's install folder from it, so a rename would strand the old folder.
	title: varchar('title', { length: 128 }).notNull(),
	author: varchar('author', { length: 128 }).notNull(),
	categories: text('categories').array().notNull().default(sql`'{}'::text[]`),
	// Admin-created mod with no Thunderstore package (thunderstoreFullName is
	// null). The one kind of row an admin may create, edit and delete: sync
	// never claims, overwrites or prunes it, and a Thunderstore row's fields
	// stay read-only (only ranked pin / featured / hidden are editable).
	// Its download URL is classified by mod-source-classifier.ts into
	// branch / release / custom, which decides how a ranked pin is fetched.
	isCustom: boolean('is_custom').notNull().default(false),
	// Custom mods only: hourly GitHub check that bumps latestVersion when the
	// source repo moves (custom-mod-version-check.service.ts), and whether a
	// specific-release-tag URL follows that tag's newest asset.
	automaticVersionCheck: boolean('automatic_version_check')
		.notNull()
		.default(false),
	fixedReleaseTagUpdates: boolean('fixed_release_tag_updates')
		.notNull()
		.default(false),
	// Custom mods only: alternative search terms (e.g. "wimf").
	searchTerms: text('search_terms')
		.array()
		.notNull()
		.default(sql`'{}'::text[]`),
	requiresSteamodded: boolean('requires_steamodded').notNull().default(true),
	// Talisman has no Thunderstore package to depend on, so sync can only
	// ever prove this true -- it ORs into the stored value, never clears it.
	requiresTalisman: boolean('requires_talisman').notNull().default(false),
	repoUrl: text('repo_url'),
	thumbnailUrl: text('thumbnail_url'),
	description: text('description'),
	packageUrl: text('package_url'),
	donationLink: text('donation_link'),
	latestVersion: varchar('latest_version', { length: 64 }),
	latestDownloadUrl: text('latest_download_url'),
	// Admin-owned, not synced from Thunderstore -- Thunderstore carries no
	// ranked-eligibility concept of its own. The sole source of ranked
	// eligibility: null means this mod is not ranked-allowed; a set value
	// means it's ranked-allowed and pinned to exactly that version -- there
	// is no "any version is fine" state. Set via PUT /api/webadmin/mods/:modId
	// (see mods.gateway.ts's setRankedVersion), which hashes that exact
	// version's real downloaded/extracted content at pin time and stores the
	// result alongside it below. Any version of the merged list can be pinned
	// (Thunderstore or GitHub). Nothing but an admin ever changes or clears a
	// pin -- the sync only flags a pin whose download disappeared (see
	// rankedDownloadStatus).
	rankedVersion: varchar('ranked_version', { length: 64 }),
	rankedVersionSha256: varchar('ranked_version_sha256', { length: 64 }),
	// SHA-256 of each injector file (winmm.dll, version.dll, liblovely.dylib) the
	// pin's files contain, keyed by file name. Lovely is deployed as one file
	// next to the game rather than as a hashed Mods folder, so the folder hash
	// above can't vouch for what ends up there; this lets the launcher check the
	// deployed file itself against a value from outside the player's machine.
	// Null: not read yet (the API boot fills it). {}: the pin has no such file.
	rankedFileHashes: jsonb('ranked_file_hashes').$type<Record<string, string>>(),
	// The SMODS mod ids the pin's files declare (mod-smods-ids.ts), read when
	// an admin pins and overridable by one; what a client reports this mod
	// as. A pinned mod's ids are allowed in matchmaking (queueAllowedModIds).
	// Empty for an unpinned mod, or a pin no id could be read from.
	smodsIds: text('smods_ids').array().notNull().default(sql`'{}'::text[]`),
	// The pin version smodsIds was last read from (or set by an admin for).
	// Null, or a version other than rankedVersion, means the ids still need
	// reading: the API boot fills them (smods-ids-backfill.service.ts). A pin
	// whose files declare no id (Steamodded, Lovely) keeps empty smodsIds but
	// a matching version here, so it is read once, not at every boot.
	smodsIdsReadVersion: varchar('smods_ids_read_version', { length: 64 }),
	// The pin's permanent download: resolved once when an admin pins
	// (a Thunderstore version URL, a GitHub release asset on a fixed tag, or a
	// codeload tag/commit archive), hashed with rankedSource's layout, and
	// never re-resolved -- it changes only when an admin re-pins. Null only
	// for a pin carried over from before this column existed, which the next
	// sync resolves and hashes.
	rankedDownloadUrl: text('ranked_download_url'),
	// Layout the pin was hashed with: 'thunderstore' (as shipped) or 'github'
	// (canonical flatten) -- see mod-version-hash.ts's ModLayout.
	rankedSource: varchar('ranked_source', { length: 16 }),
	// Set by the sync's pin health check: 'ok' while rankedDownloadUrl still
	// downloads, 'unavailable' once it doesn't. The sync never clears or
	// changes a pin itself; admins see this flag and re-pin.
	rankedDownloadStatus: varchar('ranked_download_status', { length: 16 }),
	rankedCheckedAt: timestamp('ranked_checked_at', { withTimezone: true }),
	// Thunderstore mods only (custom mods always track GitHub): also list the
	// repo's GitHub releases/tags as versions. A GitHub tag that is the same
	// release as a Thunderstore version becomes an alias of it instead.
	trackGithub: boolean('track_github').notNull().default(false),
	// Admin-owned, never synced. featured highlights a mod in the launcher;
	// hidden drops it from the public catalog entirely.
	featured: boolean('featured').notNull().default(false),
	hidden: boolean('hidden').notNull().default(false),
	sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// A mod's merged version list: its active Thunderstore versions (replaced on
// each sync) plus its GitHub versions (releases/tags, admin-pinned commits,
// and a custom mod's detected versions). No per-version hash -- only the
// ranked pin is ever hashed (see modRegistry.rankedVersionSha256).
export const modRegistryVersions = pgTable(
	'mod_registry_versions',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		modId: varchar('mod_id', { length: 128 })
			.notNull()
			.references(() => modRegistry.id, { onDelete: 'cascade' }),
		version: varchar('version', { length: 64 }).notNull(),
		downloadUrl: text('download_url'),
		releasedAt: timestamp('released_at', { withTimezone: true }),
		// 'thunderstore' (a Thunderstore package version, deployed as shipped)
		// or 'github' (a release/tag/commit or an admin raw URL, flattened).
		// Also decides the archive layout -- see mod-version-hash.ts.
		source: varchar('source', { length: 16 }).notNull().default('thunderstore'),
		// Other names this version answers to: "v1.2.0" for "1.2.0",
		// Steamodded's "1.0.0-beta-1814a" for "1.1814.0", and any GitHub tag
		// folded into a Thunderstore version. See mod-version-aliases.ts.
		aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
		// GitHub only: the tag name, or the full commit SHA for a commit version.
		ref: text('ref'),
		// Thunderstore dependency strings, "Owner-Name-Version".
		dependencies: text('dependencies')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
	},
	(t) => [
		uniqueIndex('mod_registry_versions_mod_version_idx').on(t.modId, t.version),
	],
)

// The states of a proxy pin's switch to Thunderstore (see modPinProxySwitches).
export const PIN_PROXY_SWITCH_STATES = [
	'pending',
	'switched',
	'superseded',
	'gave_up',
] as const
export type PinProxySwitchState = (typeof PIN_PROXY_SWITCH_STATES)[number]

// A ranked pin served through the Server's own proxy of the zip the release
// workflow posted, because the version waits for Thunderstore's approval. The job in
// features/mods/pin-proxy-switch.job.ts reads these rows: it checks Thunderstore
// for the version and then moves the pin there. Stored so a restart loses
// nothing. One row per mod and version; a repeat pin of the same version
// restarts it.
export const modPinProxySwitches = pgTable(
	'mod_pin_proxy_switches',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		modId: varchar('mod_id', { length: 128 })
			.notNull()
			.references(() => modRegistry.id, { onDelete: 'cascade' }),
		version: varchar('version', { length: 64 }).notNull(),
		// The file name the proxy URL ends with.
		assetName: varchar('asset_name', { length: 255 }).notNull(),
		// The pin's download URL on the Server's public base URL.
		proxyUrl: text('proxy_url').notNull(),
		// The zip the release workflow posted, served by the proxy route. Cleared
		// once the pin no longer uses the proxy URL (switched, superseded); kept
		// when the switch gave up, because the pin still points at the proxy.
		zipBytes: bytea('zip_bytes'),
		// SHA-256 (hex) of the raw zip: the proxy route's ETag.
		zipSha256: varchar('zip_sha256', { length: 64 }),
		// The pin's hash while it was served by the proxy, to compare with the
		// Thunderstore hash at the switch.
		proxyHash: varchar('proxy_hash', { length: 64 }).notNull(),
		state: varchar('state', { length: 16 }).notNull().default('pending'),
		startedAt: timestamp('started_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
		nextCheckAt: timestamp('next_check_at', { withTimezone: true }).notNull(),
		lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
		attempts: integer('attempts').notNull().default(0),
		finishedAt: timestamp('finished_at', { withTimezone: true }),
		// A short plain-language remark on the last step.
		note: text('note'),
	},
	(t) => [
		uniqueIndex('mod_pin_proxy_switches_mod_version_idx').on(
			t.modId,
			t.version,
		),
		index('mod_pin_proxy_switches_due_idx').on(t.state, t.nextCheckAt),
	],
)

// Named mod presets the launcher offers (GET /api/mods/profiles). Admins edit
// them on /admin/ranked-mods (PUT/POST/DELETE /api/webadmin/mods/profiles).
export const modProfiles = pgTable('mod_profiles', {
	id: uuid('id').primaryKey().defaultRandom(),
	name: varchar('name', { length: 128 }).notNull(),
	slug: varchar('slug', { length: 128 }).notNull().unique(),
	description: text('description'),
	createdBy: uuid('created_by').references(() => players.id),
	createdAt: timestamp('created_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})

// How a profile entry pins a mod's version: an exact string (pairs with
// pinnedVersion), always the newest, or always modRegistry.rankedVersion.
export const modProfileVersionModeEnum = pgEnum('mod_profile_version_mode', [
	'exact',
	'latest',
	'latestRanked',
])
export type ModProfileVersionMode =
	(typeof modProfileVersionModeEnum.enumValues)[number]

export const modProfileEntries = pgTable(
	'mod_profile_entries',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		profileId: uuid('profile_id')
			.notNull()
			.references(() => modProfiles.id, { onDelete: 'cascade' }),
		// Deliberately no foreign key to modRegistry: a mod pruned by sync
		// must not silently delete profile data along with it.
		modId: varchar('mod_id', { length: 128 }).notNull(),
		versionMode: modProfileVersionModeEnum('version_mode')
			.notNull()
			.default('latest'),
		// Only meaningful when versionMode is 'exact' -- ignored otherwise.
		pinnedVersion: varchar('pinned_version', { length: 64 }),
		allowed: boolean('allowed').notNull().default(true),
	},
	(t) => [
		uniqueIndex('mod_profile_entries_profile_mod_idx').on(t.profileId, t.modId),
	],
)

// One row per launcher-integrity challenge that wasn't cleanly answered
// (wrong response, timed out, or -- login challenges only -- explicitly
// refused). Mirrors match_run_logs.flagReason's flag-for-moderator-review
// shape: this table is an audit trail, not itself a ban -- account-level
// action against a repeat offender stays a manual moderator call.
export const launcherIntegrityEvents = pgTable(
	'launcher_integrity_events',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		kind: varchar('kind', { length: 16 }).notNull(), // 'login' | 'periodic'
		reason: varchar('reason', { length: 16 }).notNull(), // 'wrong_response' | 'timeout' | 'refused'
		occurredAt: timestamp('occurred_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index('launcher_integrity_events_player_idx').on(t.playerId)],
)

// The staff log: one row per staff action with who, when, whom and the reason
// (shared/staff-log/actions.ts). Rows from before the log hold an empty reason.
export const staffLog = pgTable(
	'staff_log',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		staffPlayerId: uuid('staff_player_id').notNull(),
		staffRole: varchar('staff_role', { length: 16 }).notNull(),
		action: varchar('action', { length: 32 }).notNull(),
		targetPlayerId: uuid('target_player_id'),
		// The queue item the action was taken on. No foreign key: the log outlives the item.
		itemId: integer('item_id'),
		reason: text('reason').notNull(),
		detail: jsonb('detail'),
		at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [
		index('staff_log_at_idx').on(t.at),
		index('staff_log_staff_idx').on(t.staffPlayerId, t.at),
		index('staff_log_target_idx').on(t.targetPlayerId, t.at),
	],
)

// One training label for one flagged chat message, saved when staff decide
// the flagged chat item that holds it. No player id: it is training data.
export const chatReviewLabels = pgTable(
	'chat_review_labels',
	{
		id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
		// The queue item that was decided and the flagged message in it; one label
		// for each pair, so a reopened and decided item replaces its labels.
		itemId: integer('item_id').notNull(),
		flaggedMessageId: integer('flagged_message_id').notNull(),
		message: text('message').notNull(),
		// The lines said before the message in its lobby, oldest first.
		context: jsonb('context').notNull().default(sql`'[]'::jsonb`),
		// The guard's score and the moderation band; null when the guard did not judge it.
		score: doublePrecision('score'),
		band: varchar('band', { length: 64 }),
		// 'not_harmful' | 'harmful_no_action' | 'harmful' (features/service-queue/flagged-chat.ts).
		label: varchar('label', { length: 32 }).notNull(),
		decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [uniqueIndex('chat_review_labels_item_message_idx').on(t.itemId, t.flaggedMessageId)],
)

// One punishment counted on a strike ladder (features/strikes/ladder.ts). The
// strike counts for 3 months from issuedAt, and stops counting at once when its
// punishment is lifted (a warning is lifted only by a granted appeal). It keeps the recommended step and,
// when staff picked another, the reason they gave.
export const playerStrikes = pgTable(
	'player_strikes',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		playerId: uuid('player_id')
			.notNull()
			.references(() => players.id),
		ladder: varchar('ladder', { length: 8 }).notNull(),
		banId: uuid('ban_id').references(() => playerBans.id),
		warningId: uuid('warning_id').references(() => playerWarnings.id),
		recommendedStep: varchar('recommended_step', { length: 16 }).notNull(),
		appliedStep: varchar('applied_step', { length: 16 }).notNull(),
		deviationReason: text('deviation_reason'),
		issuedAt: timestamp('issued_at', { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [index('player_strikes_player_idx').on(t.playerId, t.ladder)],
)

// The preset reasons of one queue item type: an ordered list of short notes
// (features/service-queue/preset-reasons.ts). Seeded by migration 0067.
export const presetReasons = pgTable('preset_reasons', {
	itemType: varchar('item_type', { length: 32 }).primaryKey(),
	reasons: jsonb('reasons').notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true })
		.notNull()
		.defaultNow(),
})
