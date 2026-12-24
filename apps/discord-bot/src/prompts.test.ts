import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type Interaction,
	InteractionType,
	type ModalBuilder,
	PermissionFlagsBits,
} from 'discord.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	PROMPT_COMMAND,
	type PromptStore,
	handlePromptInteraction,
	openPromptStore,
	promptName,
} from './prompts.js'

let dir: string
let file: string
let store: PromptStore
const commands = {
	create: vi.fn(async (_: unknown) => ({ id: 'cmd-1' })),
	delete: vi.fn(async (_: string) => {}),
}

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'prompts-'))
	file = join(dir, 'data', 'prompts.json')
	store = openPromptStore(file)
	vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
	rmSync(dir, { recursive: true })
	vi.restoreAllMocks()
	vi.clearAllMocks()
})

function fake(type: InteractionType, extra: object) {
	return {
		guild: { commands },
		user: { username: 'mod' },
		isAutocomplete: () =>
			type === InteractionType.ApplicationCommandAutocomplete,
		isModalSubmit: () => type === InteractionType.ModalSubmit,
		isChatInputCommand: () => type === InteractionType.ApplicationCommand,
		reply: vi.fn(),
		deferReply: vi.fn(),
		editReply: vi.fn(),
		showModal: vi.fn(),
		respond: vi.fn(),
		...extra,
	}
}
type Fake = ReturnType<typeof fake>
async function handle(i: Fake) {
	await handlePromptInteraction(i as unknown as Interaction, store)
	return i
}

const run = (commandName: string, sub = '', name = '') =>
	handle(
		fake(InteractionType.ApplicationCommand, {
			commandName,
			options: { getSubcommand: () => sub, getString: () => name },
		}),
	)
const submit = (action: string, name: string, message: string) =>
	handle(
		fake(InteractionType.ModalSubmit, {
			customId: `prompt:${action}:${name}`,
			fields: { getTextInputValue: () => message },
		}),
	)
const modalOf = (i: Fake) =>
	JSON.stringify((i.showModal.mock.calls[0][0] as ModalBuilder).toJSON())

describe('/prompt', () => {
	it('is for members who can manage messages', () => {
		expect(PROMPT_COMMAND.toJSON().default_member_permissions).toBe(
			String(PermissionFlagsBits.ManageMessages),
		)
	})

	it('creates a prompt with its own staff command, which posts it', async () => {
		const opened = await run('prompt', 'create', '!BetSetup')
		expect(modalOf(opened)).toContain('prompt:create:betsetup')
		await submit('create', 'betsetup', 'Line 1\nLine 2 @everyone')
		expect(commands.create).toHaveBeenCalledWith(
			expect.objectContaining({
				name: 'betsetup',
				defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
			}),
		)
		expect((await run('betsetup')).reply).toHaveBeenCalledWith({
			content: 'Line 1\nLine 2 @everyone',
			allowedMentions: { parse: [] },
		})
	})

	it('edits a prompt, starting from the current message', async () => {
		await submit('create', 'betsetup', 'old text')
		const opened = await run('prompt', 'edit', 'betsetup')
		expect(modalOf(opened)).toContain('old text')
		await submit('edit', 'betsetup', 'new text')
		expect(store.get('betsetup')).toEqual({
			message: 'new text',
			commandId: 'cmd-1',
		})
		expect(commands.create).toHaveBeenCalledTimes(1)
	})

	it('deletes a prompt and its command, even one already gone', async () => {
		await submit('create', 'betsetup', 'text')
		commands.delete.mockRejectedValueOnce({ status: 404 })
		await run('prompt', 'delete', 'betsetup')
		expect(commands.delete).toHaveBeenCalledWith('cmd-1')
		expect(store.names()).toEqual([])
	})

	it('keeps the prompt when Discord fails to delete the command', async () => {
		await submit('create', 'betsetup', 'text')
		commands.delete.mockRejectedValueOnce({ status: 500 })
		await expect(run('prompt', 'delete', 'betsetup')).rejects.toBeTruthy()
		expect(store.names()).toEqual(['betsetup'])
	})

	it('saves nothing when Discord refuses the command', async () => {
		commands.create.mockRejectedValueOnce(new Error('too many commands'))
		await expect(submit('create', 'betsetup', 'text')).rejects.toThrow()
		expect(store.names()).toEqual([])
	})

	it.each([
		['create', 'taken'],
		['create', 'prompt'],
		['create', 'sync-ranks'],
		['create', 'two words'],
		['edit', 'missing'],
		['delete', 'missing'],
	])('refuses to %s %j', async (action, name) => {
		await submit('create', 'taken', 'text')
		const i = await run('prompt', action, name)
		expect(i.reply).toHaveBeenCalledTimes(1)
		expect(i.showModal).not.toHaveBeenCalled()
		expect(commands.delete).not.toHaveBeenCalled()
	})

	it('checks again on submit: taken, deleted or blank changes nothing', async () => {
		await submit('create', 'betsetup', 'first')
		await submit('create', 'betsetup', 'second')
		await submit('edit', 'missing', 'text')
		await submit('edit', 'betsetup', ' \n ')
		expect(store.names()).toEqual(['betsetup'])
		expect(store.get('betsetup')?.message).toBe('first')
	})

	it('suggests saved names', async () => {
		await submit('create', 'betsetup', 'text')
		await submit('create', 'rules', 'text')
		const i = await handle(
			fake(InteractionType.ApplicationCommandAutocomplete, {
				commandName: 'prompt',
				options: { getFocused: () => 'BET' },
			}),
		)
		expect(i.respond).toHaveBeenCalledWith([
			{ name: 'betsetup', value: 'betsetup' },
		])
	})

	it('leaves /sync-ranks to its own handler', async () => {
		expect((await run('sync-ranks')).reply).not.toHaveBeenCalled()
	})
})

describe('openPromptStore', () => {
	it('keeps prompts across restarts', async () => {
		await submit('create', 'betsetup', 'text')
		expect(openPromptStore(file).get('betsetup')?.message).toBe('text')
	})

	it('throws on a broken file instead of starting empty', () => {
		const broken = join(dir, 'broken.json')
		writeFileSync(broken, '{')
		expect(() => openPromptStore(broken)).toThrow()
	})
})

describe('promptName', () => {
	it.each([
		['betsetup', 'betsetup'],
		[' !BetSetup ', 'betsetup'],
		['/bet-setup_2', 'bet-setup_2'],
		['bet setup', null],
		['', null],
		['a'.repeat(33), null],
	])('%j -> %j', (input, name) => {
		expect(promptName(input)).toBe(name)
	})
})
