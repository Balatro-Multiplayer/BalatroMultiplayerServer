import {
	Client,
	Events,
	GatewayIntentBits,
	MessageFlags,
	REST,
	Routes,
} from 'discord.js'
import { SYNC_COMMAND, guildPort, rolePlacementProblems } from './discord.js'
import { loadConfig } from './env.js'
import { LADDERS, RANKED_GAMER } from './ladders.js'
import { createLiveUpdater } from './live.js'
import {
	PROMPT_COMMAND,
	type PromptStore,
	describeStaff,
	handlePromptInteraction,
	openPromptStore,
	visibleTo,
} from './prompts.js'
import {
	createChangesClient,
	createStandingsClient,
} from './standings-client.js'
import { STARTUP_RETRY_MS, closeCodeProblem, setupProblem } from './startup.js'
import {
	type SweepOptions,
	type SweepSummary,
	formatSummary,
	runSweep,
	syncSome,
} from './sweep.js'

// Registered first: as PID 1 in a container, Node ignores SIGTERM unless it
// has a handler, and `docker stop` would wait for its timeout.
let shutdown: () => Promise<unknown> = async () => {}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		void shutdown().finally(() => process.exit(0))
	})
}

let disabled = false

// For a mistake a restart can't fix (startup.ts): log it once, then do
// nothing until stopped. Compose restarts the bot whenever it exits, so
// exiting would log in to Discord again and again.
function stayDisabled(reason: string): Promise<never> {
	if (!disabled) {
		disabled = true
		console.error(
			`[discord-bot] disabled: ${reason}. Fix it, then restart the bot.`,
		)
		setInterval(() => {}, 2 ** 31 - 1) // keeps the process alive
	}
	return new Promise<never>(() => {})
}

const loaded = loadConfig(process.env, LADDERS, RANKED_GAMER)
const config = loaded.ok
	? loaded.config
	: await stayDisabled(loaded.problems.join('; '))

// docker-compose.yml keeps this folder in a volume.
const PROMPTS_FILE = 'data/prompts.json'
let prompts: PromptStore
try {
	prompts = openPromptStore(PROMPTS_FILE)
} catch (err) {
	// Not started empty: the next save would overwrite what is there.
	prompts = await stayDisabled(
		`can't read ${PROMPTS_FILE} (${(err as Error)?.message ?? err})`,
	)
}

// A slash-command reply must be sent within 15 minutes of the command.
const REPLY_WAIT_MS = 10 * 60_000

const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
})
shutdown = () => client.destroy()
const fetchStandings = createStandingsClient(config.apiUrl, config.apiKey)
const fetchChanges = createChangesClient(config.apiUrl, config.apiKey)
// Discord id -> player id, from the last sweep; the per-match updates need it.
const links = new Map<string, string>()

async function sweepOptions(): Promise<SweepOptions> {
	const guild = await client.guilds.fetch(config.guildId)
	return {
		guild: guildPort(guild),
		fetchStandings,
		ladders: LADDERS,
		playedRole: RANKED_GAMER,
		roleIds: config.roleIds,
		dryRun: config.dryRun,
		links,
	}
}

let running: Promise<SweepSummary> | null = null
let live: Promise<void> | null = null

// One sweep at a time: a call while one runs gets that sweep's result.
function sweep(trigger: string): Promise<SweepSummary> {
	if (running) return running
	running = (async () => {
		await live
		console.log(
			`[discord-bot] sweep started (${trigger})${config.dryRun ? ' [dry-run]' : ''}`,
		)
		const summary = await runSweep(await sweepOptions())
		console.log(`[discord-bot] sweep done: ${formatSummary(summary)}`)
		return summary
	})().finally(() => {
		running = null
	})
	return running
}

function scheduledSweep() {
	if (disabled) return // the client is destroyed; see stayDisabled
	sweep('scheduled').catch((err) =>
		console.error(
			`[discord-bot] sweep failed, nothing changed: ${(err as Error)?.message ?? err}`,
		),
	)
}

// A setup mistake leaves the bot disabled (stayDisabled). Anything else (a
// network blip, Discord down) exits 1 after a pause, and compose restarts it.
function afterStartupError(err: unknown): void {
	const message = (err as Error)?.message ?? String(err)
	void client.destroy()
	const problem = setupProblem(err)
	if (problem) {
		void stayDisabled(`${problem} (${message})`)
		return
	}
	if (disabled) return
	console.error(
		`[discord-bot] startup failed: ${message}. Restarting in ${STARTUP_RETRY_MS / 60_000} min.`,
	)
	setTimeout(() => process.exit(1), STARTUP_RETRY_MS)
}

// discord.js stops reconnecting after these close codes but doesn't fail
// login, so without this the bot would sit there doing nothing, silently.
client.on(Events.ShardDisconnect, (event) => {
	const problem = closeCodeProblem(event.code)
	if (!problem) return
	void client.destroy()
	void stayDisabled(`${problem} (gateway close ${event.code})`)
})

const liveUpdate = createLiveUpdater({
	fetchChanges,
	ladders: LADDERS,
	links,
	leaderboardRoleIds: new Set(
		LADDERS.flatMap((l) =>
			l.leaderboardRoles.map((r) => config.roleIds[r.role]),
		),
	),
	cachedMembers: () => {
		const guild = client.guilds.cache.get(config.guildId)
		return guild ? guildPort(guild).cachedMembers() : []
	},
	sync: async (ids) => syncSome(await sweepOptions(), ids),
})

const liveOn = !config.dryRun && config.matchPollMs > 0
// The last tick's error, logged once: a 503 between seasons would otherwise
// log a line every tick.
let liveError: string | null = null

// Skipped while a sweep runs: the sweep covers it, and the next tick still
// sees the same matches (the cursor only moves after a successful tick).
function liveTick() {
	if (disabled) return // the client is destroyed; see stayDisabled
	if (running || live) return
	live = liveUpdate()
		.then((s) => {
			if (liveError) console.log('[discord-bot] match updates work again')
			liveError = null
			if (s && (s.membersChanged > 0 || s.errors > 0))
				console.log(`[discord-bot] after matches: ${formatSummary(s)}`)
		})
		.catch((err) => {
			const message = (err as Error)?.message ?? String(err)
			if (message !== liveError)
				console.error(
					`[discord-bot] match update failed, nothing changed (retrying quietly): ${message}`,
				)
			liveError = message
		})
		.finally(() => {
			live = null
		})
}

client.once(Events.ClientReady, async (ready) => {
	try {
		const guild = await client.guilds.fetch(config.guildId)
		await guild.roles.fetch()
		await guild.members.fetchMe()
		for (const problem of rolePlacementProblems(guild, config.roleIds))
			console.warn(`[discord-bot] can't manage a role: ${problem}`)

		// POST creates or updates one command and leaves any others alone (the
		// prompts' own commands, prompts.ts).
		const rest = new REST().setToken(config.token)
		PROMPT_COMMAND.setDefaultMemberPermissions(
			visibleTo(guild, config.helperRoleId),
		)
		for (const command of [SYNC_COMMAND, PROMPT_COMMAND])
			await rest.post(
				Routes.applicationGuildCommands(config.clientId, config.guildId),
				{ body: command.toJSON() },
			)

		console.log(
			`[discord-bot] ready as ${ready.user.username} in ${guild.name}; sweeping every ${config.syncIntervalMs / 60_000} min${config.dryRun ? ' [dry-run]' : ''}`,
		)
		console.log(`[discord-bot] ${describeStaff(guild, config.helperRoleId)}`)
	} catch (err) {
		afterStartupError(err)
		return
	}
	// The first tick only takes a cursor. Taking it before the first sweep
	// (which waits for it) means matches played during that sweep, which can
	// run for minutes, are picked up by the first real tick.
	if (liveOn) liveTick()
	scheduledSweep()
	setInterval(scheduledSweep, config.syncIntervalMs)
	// A dry run shows its whole plan in each sweep; per-match ticks would
	// only repeat parts of it.
	if (config.dryRun)
		console.log('[discord-bot] per-match updates are off in dry run')
	else if (liveOn) setInterval(liveTick, config.matchPollMs)
})

client.on(Events.InteractionCreate, async (interaction) => {
	if (
		!interaction.isChatInputCommand() ||
		interaction.commandName !== SYNC_COMMAND.name
	)
		return
	if (interaction.guildId !== config.guildId) return
	try {
		await interaction.deferReply({ flags: MessageFlags.Ephemeral })
		const joined = running !== null
		const result = await Promise.race([
			sweep(`/sync-ranks by ${interaction.user.username}`),
			new Promise<null>((resolve) =>
				setTimeout(() => resolve(null), REPLY_WAIT_MS).unref(),
			),
		])
		const lead = joined
			? 'A sweep was already running; here is its result. '
			: ''
		await interaction.editReply(
			result
				? lead + formatSummary(result)
				: 'Still running (many roles to change). The summary will be in the bot logs.',
		)
	} catch (err) {
		console.error(
			`[discord-bot] /sync-ranks failed: ${(err as Error)?.message ?? err}`,
		)
		await interaction
			.editReply(
				`Sweep failed before changing anything: ${(err as Error)?.message ?? err}`,
			)
			.catch(() => {})
	}
})

client.on(Events.InteractionCreate, async (interaction) => {
	if (interaction.guildId !== config.guildId) return
	try {
		await handlePromptInteraction(interaction, prompts, config.helperRoleId)
	} catch (err) {
		const message = (err as Error)?.message ?? String(err)
		console.error(`[discord-bot] prompt command failed: ${message}`)
		if (!interaction.isRepliable()) return
		const content = `That failed: ${message}`
		await (interaction.deferred
			? interaction.editReply(content)
			: interaction.reply({ content, flags: MessageFlags.Ephemeral })
		).catch(() => {})
	}
})

client.on(Events.Error, (err) =>
	console.error('[discord-bot] client error:', err),
)

await client.login(config.token).catch(afterStartupError)
