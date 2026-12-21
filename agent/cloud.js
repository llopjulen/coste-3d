/* ==================================================================
   CLOUD — sends the printers' state to the person's workshop, so it can be
   seen from a phone outside the network. Off unless they link it:

     npm run agent -- link      shows a code to type on layercents.com
     npm run agent -- unlink

   Only OUTGOING https connections: no port is opened. What is sent is
   exactly what GET /printers and GET /jobs already show, which never holds
   an IP address, a serial number, an access code or a password
   (cloud.test.js checks the real bodies). Design: docs/NUBE.md.

   Linking works like a TV that shows a code: this program never sees the
   person's email or password. It gets a token of its own, which can only
   write these printers and can be cancelled from the web.
================================================================== */
import { readFile, rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { configDir, writePrivateJson } from './config.js'

// Where the public address of the database is published (vite.config.js).
export const CLOUD_JSON = 'https://layercents.com/cloud.json'
export const cloudPath = (env = process.env) => join(configDir(env), 'cloud.json')

const TICK_MS = 5_000 // at most one send every 5 s…
const HEARTBEAT_MS = 60_000 // …and at least one a minute, so the web knows it's alive
const NO_PLAN_MS = 10 * 60_000
const JOBS_PER_PUSH = 200

export async function readLink(env = process.env) {
  try {
    const link = JSON.parse(await readFile(cloudPath(env), 'utf8'))
    return /^https?:\/\//.test(link.url) && link.key && /^[0-9a-f]{64}$/.test(link.token) ? link : null
  } catch {
    return null
  }
}

/* Calls one of the database functions made for the agent (supabase/
   migrations/…_fleet.sql). Throws on anything that isn't a good answer. */
async function call({ url, key }, name, args) {
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    redirect: 'error', // the token must not follow anyone to another address
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/* `npm run agent -- link` */
export async function link({ env = process.env, say = console.log, cloudJson = env.LAYERCENTS_CLOUD || CLOUD_JSON, everyMs = 3_000 } = {}) {
  let where
  try {
    const res = await fetch(cloudJson, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    where = await res.json()
  } catch (err) {
    say(`layercents accounts can’t be reached right now (${err.message}). Try again later.`)
    return false
  }
  const pair = await call(where, 'agent_pair_start', { p_name: hostname() })
  say(`\n  Open layercents.com, go to Account and type this code:\n\n      ${pair.userCode}\n\n  It works for 10 minutes. Waiting…`)
  const until = Date.now() + pair.expiresIn * 1000
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, everyMs))
    let answer
    try { answer = await call(where, 'agent_pair_poll', { p_device_code: pair.deviceCode }) } catch { continue } // a cut: ask again
    if (answer.status === 'expired') break
    if (answer.status === 'linked') {
      await writePrivateJson(cloudPath(env), { url: where.url, key: where.key, token: answer.token }, env)
      say('\n✓ Linked. Start the agent with "npm run agent" and your printers will show up on any device.')
      return true
    }
  }
  say('\nThe code ran out. Run "npm run agent -- link" to get another one.')
  return false
}

export async function unlink({ env = process.env, say = console.log } = {}) {
  await rm(cloudPath(env), { force: true })
  say('This computer no longer sends anything. To cancel its key as well, unlink it in Account on layercents.com.')
}

/* What counts as a change worth sending. Temperatures move all the time, so
   they are compared in steps of 5 degrees; the clock is left out. */
export function signature(printers) {
  const step = t => (typeof t === 'number' ? Math.round(t / 5) : null)
  return JSON.stringify(printers.map(({ updatedAt: _clock, temps, ...p }) => [p, step(temps?.nozzle), step(temps?.bed)]))
}

/* The uploader. `printers` and `jobs` are the agent's own objects. */
export function createUploader(where, { printers, jobs, log = () => {}, tickMs = TICK_MS, heartbeatMs = HEARTBEAT_MS, noPlanMs = NO_PLAN_MS, send = args => call(where, 'agent_push', args) } = {}) {
  let last = { signature: null, at: 0 }
  const sentJobs = new Map() // job -> how it was the last time it got there
  let timer = null
  let stopped = false
  let failures = 0

  async function tick() {
    let waitMs = tickMs
    const list = printers.list()
    const now = signature(list)
    // Oldest first, so a long history arrives in order, 200 at a time. If the
    // connection was down they simply stay pending: the log is on disk.
    const pending = jobs.list().reverse().filter(j => sentJobs.get(`${j.printerId}/${j.id}`) !== JSON.stringify(j)).slice(0, JOBS_PER_PUSH)
    if (now !== last.signature || pending.length > 0 || Date.now() - last.at >= heartbeatMs) {
      try {
        const { status } = await send({ p_token: where.token, p_printers: list, p_jobs: pending })
        if (status === 'revoked') {
          log('Cloud: this computer was unlinked from the web. Nothing more will be sent. Run "npm run agent -- link" to link it again.')
          stopped = true
          return
        }
        if (status === 'no-plan') {
          log('Cloud: the workshop has no active plan. Trying again in 10 minutes.')
          waitMs = noPlanMs
        }
        if (status === 'ok') {
          if (last.at === 0 || failures > 0) log('Cloud: connected')
          last = { signature: now, at: Date.now() }
          for (const j of pending) sentJobs.set(`${j.printerId}/${j.id}`, JSON.stringify(j))
          failures = 0
        }
      } catch (err) {
        if (failures++ === 0) log(`Cloud: could not send (${err.message}). It will keep trying.`)
        waitMs = Math.min(tickMs * 2 ** failures, 5 * 60_000)
      }
    }
    if (!stopped) timer = setTimeout(tick, waitMs)
  }
  return { start() { tick() }, stop() { stopped = true; clearTimeout(timer) } }
}
