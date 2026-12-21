/* Tests for cloud.js: what is sent, when, and what never is. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloudPath, createUploader, link, readLink, signature, unlink } from './cloud.js'
import { createPrinters } from './printers.js'

const until = async (check, ms = 3000) => { const t = Date.now(); while (!check()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 5)) } }
const token = 'a'.repeat(64)
const where = { url: 'http://x', key: 'k', token }
const printer = (over = {}) => ({ id: 'p', name: 'P1S', brand: 'bambu', connection: 'online', state: 'printing', job: { progress: 0.1 }, temps: { nozzle: 220, bed: 60 }, updatedAt: 't1', ...over })
const run = (state, answer, options = {}) => {
  const sent = []
  const logs = []
  const up = createUploader(where, {
    printers: { list: () => state.printers }, jobs: { list: () => state.jobs ?? [] }, log: m => logs.push(m), tickMs: 5, heartbeatMs: 1e9, noPlanMs: 5,
    send: async args => { sent.push(structuredClone(args)); return typeof answer === 'function' ? answer(sent.length) : { status: answer } }, ...options,
  })
  up.start()
  return { up, sent, logs }
}

test('sends on a change, not on every tick; small temperature moves are not a change', async () => {
  const state = { printers: [printer()] }
  const { up, sent } = run(state, 'ok')
  await until(() => sent.length === 1)
  state.printers = [printer({ updatedAt: 't2', temps: { nozzle: 220.8, bed: 60.3 } })]
  await new Promise(r => setTimeout(r, 60))
  assert.equal(sent.length, 1)
  state.printers = [printer({ job: { progress: 0.2 } })]
  await until(() => sent.length === 2)
  up.stop()
})

test('a heartbeat goes out even if nothing changes', async () => {
  const { up, sent } = run({ printers: [printer()] }, 'ok', { heartbeatMs: 20 })
  await until(() => sent.length >= 3)
  up.stop()
})

test('a job is sent until it gets there, and again when it changes', async () => {
  const job = { id: 'j1', printerId: 'p', startedAt: 's', endedAt: null }
  const state = { printers: [printer()], jobs: [job] }
  const { up, sent } = run(state, n => { if (n === 1) throw new Error('cut'); return { status: 'ok' } })
  await until(() => sent.length === 2)
  assert.equal(sent[1].p_jobs.length, 1, 'the cut one is sent again')
  await new Promise(r => setTimeout(r, 40))
  assert.equal(sent.length, 2)
  state.jobs = [{ ...job, endedAt: 'e' }]
  await until(() => sent.length === 3)
  assert.equal(sent[2].p_jobs[0].endedAt, 'e')
  up.stop()
})

test('unlinked from the web: it stops for good', async () => {
  const { up, sent, logs } = run({ printers: [printer()] }, 'revoked')
  await new Promise(r => setTimeout(r, 60))
  assert.equal(sent.length, 1)
  assert.match(logs.join(), /unlinked/)
  up.stop()
})

test('nothing secret is ever in what is sent', async () => {
  const secrets = { host: '192.168.77.88', serial: '01P00A999999999', accessCode: 'S3CR3T99', apiKey: 'clave-super-secreta', password: 'pasaporte1', fingerprint: 'AA:BB:CC' }
  // The real drivers, never started: their status is what gets sent.
  const printers = createPrinters(['bambu', 'moonraker', 'prusalink', 'octoprint', 'creality', 'elegoo', 'flashforge'].map((brand, i) => ({ id: `p${i}`, name: `P${i}`, brand, port: 1, ...secrets })))
  assert.equal(printers.list().length, 7)
  const sent = []
  const up = createUploader(where, { printers, jobs: { list: () => [] }, send: async a => { sent.push(JSON.stringify(a)); return { status: 'ok' } } })
  up.start()
  await until(() => sent.length === 1)
  up.stop()
  for (const value of Object.values(secrets)) assert.ok(!sent[0].includes(value), `leaked ${value}`)
  assert.equal(signature([]), '[]')
})

test('link: shows the code, waits, and saves the token only for this user', async () => {
  const env = { LAYERCENTS_HOME: await mkdtemp(join(tmpdir(), 'lc-')) }
  let polls = 0
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    const url = `http://127.0.0.1:${server.address().port}`
    if (req.url === '/cloud.json') return res.end(JSON.stringify({ url, key: 'anon' }))
    if (req.url.endsWith('agent_pair_start')) return res.end(JSON.stringify({ deviceCode: 'd', userCode: 'K7QX-M2PD', expiresIn: 60 }))
    return res.end(JSON.stringify(++polls < 3 ? { status: 'pending' } : { status: 'linked', token }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const said = []
  assert.equal(await link({ env, say: m => said.push(m), cloudJson: `http://127.0.0.1:${server.address().port}/cloud.json`, everyMs: 5 }), true)
  assert.match(said.join(), /K7QX-M2PD/)
  assert.ok(!said.join().includes(token), 'the token is never printed')
  assert.equal((await readLink(env)).token, token)
  if (process.platform !== 'win32') assert.equal((await stat(cloudPath(env))).mode & 0o777, 0o600)
  await unlink({ env, say: () => {} })
  assert.equal(await readLink(env), null)
  await assert.rejects(readFile(cloudPath(env)))
  server.close(); await rm(env.LAYERCENTS_HOME, { recursive: true })
})
