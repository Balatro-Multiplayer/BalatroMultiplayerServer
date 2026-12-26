import { DISCORD_ID_PATTERN } from '@bmp/types'
import { type Ladder, type PlayedRole, managedRoleNames } from './ladders.js'

// Every Discord-side value comes from the environment. A missing or malformed
// required one disables the bot (main.ts logs one line, then idles until
// restarted).

export interface BotConfig {
	token: string
	clientId: string
	guildId: string
	/** Role name (as in ladders.ts) -> Discord role id. */
	roleIds: Record<string, string>
	/** This role and those above it may use the saved messages (prompts.ts). */
	helperRoleId: string | null
	apiUrl: string
	apiKey: string
	syncIntervalMs: number
	/** How often to check for finished matches; 0 = off. */
	matchPollMs: number
	dryRun: boolean
}

export type ConfigResult =
	| { ok: true; config: BotConfig }
	| { ok: false; problems: string[] }

export const MAX_SYNC_MINUTES = 24 * 60
/** Slower than this and the sweep alone would be about as quick. */
export const MAX_POLL_SECONDS = 60 * 60

export function roleEnvName(role: string): string {
	return `DISCORD_ROLE_${role.toUpperCase()}`
}

export function loadConfig(
	env: NodeJS.ProcessEnv,
	ladders: Ladder[],
	playedRole: PlayedRole | null,
): ConfigResult {
	const missing: string[] = []
	const invalid: string[] = []
	const read = (key: string, snowflake = false): string => {
		const value = env[key]?.trim() ?? ''
		if (!value) missing.push(key)
		else if (snowflake && !DISCORD_ID_PATTERN.test(value)) invalid.push(key)
		return value
	}

	const token = read('DISCORD_BOT_TOKEN')
	const clientId = read('DISCORD_BOT_CLIENT_ID', true)
	const guildId = read('DISCORD_GUILD_ID', true)
	const apiKey = read('DISCORD_BOT_API_KEY')
	const roleIds: Record<string, string> = {}
	for (const role of managedRoleNames(ladders, playedRole))
		roleIds[role] = read(roleEnvName(role), true)

	const seen = new Map<string, string>()
	for (const [role, id] of Object.entries(roleIds)) {
		if (!id) continue
		const other = seen.get(id)
		if (other)
			invalid.push(`${roleEnvName(role)} (same role as ${roleEnvName(other)})`)
		seen.set(id, role)
	}

	const helperRoleId = env.DISCORD_HELPER_ROLE_ID?.trim() || null
	if (helperRoleId && !DISCORD_ID_PATTERN.test(helperRoleId))
		invalid.push('DISCORD_HELPER_ROLE_ID')

	// At most a day: setInterval can't wait longer than about 24.8 days and
	// fires at once instead, so a huge value would sweep nonstop.
	const minutes = Number(env.SYNC_INTERVAL_MINUTES?.trim() || '10')
	if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_SYNC_MINUTES)
		invalid.push('SYNC_INTERVAL_MINUTES')
	const pollSeconds = Number(env.MATCH_POLL_SECONDS?.trim() || '30')
	if (
		!Number.isFinite(pollSeconds) ||
		(pollSeconds !== 0 && (pollSeconds < 5 || pollSeconds > MAX_POLL_SECONDS))
	)
		invalid.push('MATCH_POLL_SECONDS')

	// On unless set to false: the first real sweep strips roles from many
	// members, so it has to be previewed first.
	const dryRunRaw = (env.DRY_RUN ?? '').trim().toLowerCase()
	const dryRun = !(dryRunRaw === 'false' || dryRunRaw === '0')

	const problems = [
		...(missing.length ? [`missing ${missing.join(', ')}`] : []),
		...(invalid.length ? [`invalid ${invalid.join(', ')}`] : []),
	]
	if (problems.length) return { ok: false, problems }

	return {
		ok: true,
		config: {
			token,
			clientId,
			guildId,
			roleIds,
			helperRoleId,
			apiUrl: (env.BMP_API_URL?.trim() || 'http://api:8788').replace(
				/\/+$/,
				'',
			),
			apiKey,
			syncIntervalMs: minutes * 60_000,
			matchPollMs: pollSeconds * 1000,
			dryRun,
		},
	}
}
