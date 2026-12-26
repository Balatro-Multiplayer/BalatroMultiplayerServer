import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
	type Guild,
	type GuildMember,
	type Interaction,
	LabelBuilder,
	MessageFlags,
	ModalBuilder,
	PermissionFlagsBits,
	SlashCommandBuilder,
	TextInputBuilder,
	TextInputStyle,
} from 'discord.js'
import { SYNC_COMMAND } from './discord.js'

// Prompts: messages staff save once and post with a slash command of their
// own (/betsetup). /prompt manages them. Slash commands rather than
// "!betsetup" messages, which the bot could only read with the privileged
// Message Content intent.

/** Discord's limit for one message. */
export const MAX_MESSAGE_LENGTH = 2000

/**
 * Anyone with Manage Messages (the staff who already moderate the channels,
 * and server admins), the Helper role, and every role above it.
 */
export function isStaff(
	member: GuildMember,
	helperRoleId: string | null,
): boolean {
	if (member.permissions.has(PermissionFlagsBits.ManageMessages)) return true
	const helper = helperRoleId && member.guild.roles.cache.get(helperRoleId)
	return !!helper && member.roles.highest.comparePositionTo(helper) >= 0
}

/**
 * The permission a member needs to see the commands; isStaff decides who can
 * use them. Discord can't show a command to a role from here, so when helpers
 * lack Manage Messages everyone sees them (null).
 */
export function visibleTo(guild: Guild, helperRoleId: string | null) {
	const helper = helperRoleId && guild.roles.cache.get(helperRoleId)
	return helper && !helper.permissions.has(PermissionFlagsBits.ManageMessages)
		? null
		: PermissionFlagsBits.ManageMessages
}

/**
 * Who can use the prompts, for the startup log: a role placed above Helper by
 * accident gets in too, and only shows here.
 */
export function describeStaff(
	guild: Guild,
	helperRoleId: string | null,
): string {
	const base = 'saved messages: for members with Manage Messages'
	if (!helperRoleId) return `${base} (DISCORD_HELPER_ROLE_ID is not set)`
	const helper = guild.roles.cache.get(helperRoleId)
	if (!helper) return `${base} (role ${helperRoleId} is not in the server)`
	const names = guild.roles.cache
		.filter((r) => !r.tags?.botId && r.comparePositionTo(helper) >= 0)
		.sort((a, b) => b.comparePositionTo(a))
		.map((r) => r.name)
	return `${base}, or one of: ${names.join(', ')}`
}

export const PROMPT_COMMAND = new SlashCommandBuilder()
	.setName('prompt')
	.setDescription('Manage the saved messages staff can post')
	.addSubcommand((sub) =>
		sub
			.setName('create')
			.setDescription('Save a new message and give it its own command')
			.addStringOption((o) =>
				o
					.setName('name')
					.setDescription('The command that posts it, e.g. betsetup')
					.setRequired(true),
			),
	)
	.addSubcommand((sub) =>
		sub
			.setName('edit')
			.setDescription('Change a saved message')
			.addStringOption((o) =>
				o
					.setName('name')
					.setDescription('Which one')
					.setRequired(true)
					.setAutocomplete(true),
			),
	)
	.addSubcommand((sub) =>
		sub
			.setName('delete')
			.setDescription('Delete a saved message and its command')
			.addStringOption((o) =>
				o
					.setName('name')
					.setDescription('Which one')
					.setRequired(true)
					.setAutocomplete(true),
			),
	)

const NOT_STAFF = 'Only staff can use this.'

const RESERVED = [PROMPT_COMMAND.name, SYNC_COMMAND.name]

interface Prompt {
	message: string
	/** The Discord id of the prompt's own command, to delete it by. */
	commandId: string
}

export type PromptStore = ReturnType<typeof openPromptStore>

/** Prompts kept in one JSON file. Throws if the file exists but is unreadable. */
export function openPromptStore(file: string) {
	let prompts = new Map<string, Prompt>()
	try {
		prompts = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))))
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
	}

	// Written aside and renamed, so a crash can't leave half a file.
	function save(next: Map<string, Prompt>) {
		mkdirSync(dirname(file), { recursive: true })
		writeFileSync(
			`${file}.tmp`,
			JSON.stringify(Object.fromEntries(next), null, '\t'),
		)
		renameSync(`${file}.tmp`, file)
		prompts = next
	}

	return {
		get: (name: string) => prompts.get(name),
		names: () => [...prompts.keys()].sort(),
		set: (name: string, prompt: Prompt) =>
			save(new Map(prompts).set(name, prompt)),
		delete(name: string) {
			const next = new Map(prompts)
			next.delete(name)
			save(next)
		},
	}
}

/** "!BetSetup" -> "betsetup"; null when Discord wouldn't take the name. */
export function promptName(input: string): string | null {
	const name = input.trim().replace(/^[!/]/, '').toLowerCase()
	return /^[a-z0-9_-]{1,32}$/.test(name) ? name : null
}

/** Why the action can't go ahead, or null when it can. */
function refusal(
	store: PromptStore,
	action: string,
	name: string,
): string | null {
	if (action !== 'create')
		return store.get(name) ? null : `There is no \`/${name}\`.`
	if (RESERVED.includes(name)) return `\`/${name}\` is one of the bot's own.`
	if (store.get(name))
		return `\`/${name}\` already exists. Use \`/prompt edit\` to change it.`
	return null
}

function messageModal(action: string, name: string, current?: string) {
	const input = new TextInputBuilder()
		.setCustomId('message')
		.setStyle(TextInputStyle.Paragraph)
		.setMaxLength(MAX_MESSAGE_LENGTH)
		.setRequired(true)
	if (current) input.setValue(current)
	return new ModalBuilder()
		.setCustomId(`prompt:${action}:${name}`)
		.setTitle(`${action === 'create' ? 'Create' : 'Edit'} /${name}`)
		.addLabelComponents(
			new LabelBuilder().setLabel('Message').setTextInputComponent(input),
		)
}

/** Handles /prompt, its popup and every prompt's own command. */
export async function handlePromptInteraction(
	interaction: Interaction,
	store: PromptStore,
	helperRoleId: string | null,
): Promise<void> {
	if (!interaction.inCachedGuild()) return
	const { guild } = interaction
	const staff = isStaff(interaction.member, helperRoleId)

	if (interaction.isAutocomplete()) {
		if (interaction.commandName !== PROMPT_COMMAND.name) return
		const typed = interaction.options.getFocused().toLowerCase()
		await interaction.respond(
			store
				.names()
				.filter((name) => staff && name.includes(typed))
				.slice(0, 25) // Discord's limit
				.map((name) => ({ name, value: name })),
		)
		return
	}

	if (interaction.isModalSubmit()) {
		const [kind, action, name] = interaction.customId.split(':')
		if (kind !== 'prompt') return
		await interaction.deferReply({ flags: MessageFlags.Ephemeral })
		// Again: another staff member may have been quicker.
		const refused = staff ? refusal(store, action, name) : NOT_STAFF
		if (refused) {
			await interaction.editReply(refused)
			return
		}
		const message = interaction.fields.getTextInputValue('message').trim()
		if (!message) {
			await interaction.editReply('The message is empty.')
			return
		}
		const commandId =
			store.get(name)?.commandId ??
			(
				await guild.commands.create({
					name,
					description: `Post the saved ${name} message`,
					defaultMemberPermissions: visibleTo(guild, helperRoleId),
				})
			).id
		store.set(name, { message, commandId })
		console.log(
			`[discord-bot] prompt /${name}: ${action} by ${interaction.user.username}`,
		)
		await interaction.editReply(
			action === 'create'
				? `Created. Post it with \`/${name}\`.`
				: `Updated \`/${name}\`.`,
		)
		return
	}

	if (!interaction.isChatInputCommand()) return
	if (interaction.commandName === SYNC_COMMAND.name) return
	if (!staff) {
		await interaction.reply({
			content: NOT_STAFF,
			flags: MessageFlags.Ephemeral,
		})
		return
	}

	if (interaction.commandName !== PROMPT_COMMAND.name) {
		const prompt = store.get(interaction.commandName)
		await interaction.reply(
			prompt
				? // Mentions show but ping no one.
					{ content: prompt.message, allowedMentions: { parse: [] } }
				: {
						content: 'This message no longer exists.',
						flags: MessageFlags.Ephemeral,
					},
		)
		return
	}

	const action = interaction.options.getSubcommand()
	const name = promptName(interaction.options.getString('name', true))
	const refused = name
		? refusal(store, action, name)
		: 'Names can only have letters, numbers, - and _, up to 32.'
	if (!name || refused) {
		await interaction.reply({
			content: refused ?? '',
			flags: MessageFlags.Ephemeral,
		})
		return
	}
	if (action !== 'delete') {
		await interaction.showModal(
			messageModal(action, name, store.get(name)?.message),
		)
		return
	}

	await interaction.deferReply({ flags: MessageFlags.Ephemeral })
	const commandId = store.get(name)?.commandId
	if (commandId)
		await guild.commands.delete(commandId).catch((err) => {
			// Already gone (removed by hand): still drop the message.
			if (err?.status !== 404) throw err
		})
	store.delete(name)
	console.log(
		`[discord-bot] prompt /${name}: delete by ${interaction.user.username}`,
	)
	await interaction.editReply(`Deleted \`/${name}\`.`)
}
