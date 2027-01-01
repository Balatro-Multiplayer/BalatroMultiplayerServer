// Seed the interactive pair after a fresh e2e database start. Never accept a
// Notice or change an existing chat choice. No birthday or client override.
const base = 'http://127.0.0.1:17350/v2'

async function post(path, authorization, body) {
	const response = await fetch(base + path, {
		method: 'POST',
		redirect: 'error',
		headers: { Authorization: authorization, 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(5000),
	})
	if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
	return response.json()
}

for (const name of process.argv.slice(2)) {
	const { token } = await post('/account/authenticate/device?create=true',
		'Basic ' + Buffer.from('defaultkey:').toString('base64'), { id: `bmp-dev-${name}` })
	const auth = `Bearer ${token}`
	const session = await post('/rpc/session_init?unwrap', auth, { steamName: name })
	if (session.tosRequired !== false) throw new Error('Expected the local Community server without a Notice')
	if (session.ageRequired) {
		const result = await post('/rpc/tos_accept?unwrap', auth, { chatEligible: false })
		if (result.ageRequired !== false) throw new Error(`Could not prepare ${name}`)
		console.log(`${name}: prepared local test account with chat disabled`)
	}
}
