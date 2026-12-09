// Test double for the slice of nkruntime.Nakama the module uses: an in-memory
// storage with Nakama's version rules ('*' = must not exist, otherwise the
// versions must match), recorded notifications and http calls. Pass
// overrides for anything a test needs to script.
import type { ServerKind } from '../../../packages/types/src/server-kind'
import { settingsOf, type ServerSettings } from '../server_kind'

export interface FakeNk {
	objects: Map<string, { value: any; version: number }>
	notifications: { userId: string; subject: string; content: any; code: number; persistent: boolean }[]
	broadcasts: { subject: string; content: any; code: number; persistent: boolean }[]
	http: { url: string; method: string; headers: any; body: string }[]
	[key: string]: any
}

// A value as Nakama stores it: a copy where every undefined property is null
// (the Goja runtime hands undefined to Go as nil, saved as JSON null), so
// code that clears a field with undefined reads null back. Opt in with
// storeLikeNakama(nk).
export function asNakamaStores(value: unknown): unknown {
	if (value === undefined) return null
	if (value === null || typeof value !== 'object') return value
	if (Array.isArray(value)) return value.map(asNakamaStores)
	const out: { [key: string]: unknown } = {}
	for (const key of Object.keys(value)) out[key] = asNakamaStores((value as { [key: string]: unknown })[key])
	return out
}

export function fakeNk(overrides: { [key: string]: unknown } = {}): FakeNk {
	const objects = new Map<string, { value: any; version: number }>()
	let uuidCounter = 0
	const k = (c: string, u: string, key: string) => `${c}/${u}/${key}`
	const nk: FakeNk = {
		objects,
		notifications: [],
		broadcasts: [],
		http: [],
		storageRead: (reads: any[]) =>
			reads.flatMap((r) => {
				const o = objects.get(k(r.collection, r.userId, r.key))
				return o ? [{ ...r, value: o.value, version: String(o.version) }] : []
			}),
		storageWrite: (writes: any[]) => {
			for (const w of writes) {
				const e = objects.get(k(w.collection, w.userId, w.key))
				const ok = w.version === undefined || (w.version === '*' ? !e : e && String(e.version) === w.version)
				if (!ok) throw new Error('version check failed')
			}
			for (const w of writes) {
				const key = k(w.collection, w.userId, w.key)
				objects.set(key, { value: w.value, version: (objects.get(key)?.version ?? 0) + 1 })
			}
		},
		storageDelete: (deletes: any[]) => {
			for (const d of deletes) objects.delete(k(d.collection, d.userId, d.key))
		},
		// userId null lists the collection across every owner, as Nakama does.
		// In key order, as Nakama lists one owner's objects.
		storageList: (userId: string | null, collection: string, limit?: number) => ({
			objects: [...objects.entries()]
				.map(([key, o]) => {
					const [c, u, ...rest] = key.split('/')
					return { collection: c, userId: u, key: rest.join('/'), value: o.value, version: String(o.version) }
				})
				.filter((o) => o.collection === collection && (userId === null || o.userId === userId))
				.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
				.slice(0, limit || undefined),
			cursor: '',
		}),
		uuidv4: () => `id-${++uuidCounter}`,
		notificationSend: (userId: string, subject: string, content: any, code: number, _sender: string, persistent: boolean) => {
			nk.notifications.push({ userId, subject, content, code, persistent })
		},
		notificationSendAll: (subject: string, content: any, code: number, persistent: boolean) => {
			nk.broadcasts.push({ subject, content, code, persistent })
		},
		httpRequest: (url: string, method: string, headers: any, body: string) => {
			nk.http.push({ url, method, headers, body })
			return { code: 200, headers: {}, body: '{}' }
		},
		...overrides,
	}
	return nk
}

export const fakeLogger = {
	debug: () => undefined,
	info: () => undefined,
	warn: () => undefined,
	error: () => undefined,
} as unknown as nkruntime.Logger

export const serverCtx = (env: { [key: string]: string } = {}) =>
	({ userId: '', username: '', matchId: '', env }) as nkruntime.Context

export const playerCtx = (userId: string, env: { [key: string]: string } = {}) =>
	({ userId, username: userId, matchId: '', env }) as nkruntime.Context

// The settings of a server of this kind (BMP_SERVER_KIND), for the functions
// that take them instead of a ctx.
export const settingsFor = (kind: ServerKind = 'official'): ServerSettings => settingsOf(serverCtx({ BMP_SERVER_KIND: kind }))

// Makes a fake's storage save values the way Nakama does (asNakamaStores).
export function storeLikeNakama(nk: FakeNk): FakeNk {
	const store = nk as unknown as { storageWrite: (writes: any[]) => void }
	const write = store.storageWrite
	store.storageWrite = (writes: any[]) => write(writes.map((w) => ({ ...w, value: asNakamaStores(w.value) })))
	return nk
}
