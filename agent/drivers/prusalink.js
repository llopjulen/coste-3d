/* ==================================================================
   PRUSALINK DRIVER — Prusa MK4, MK3.9, MK3.5, Core One, XL, MINI (and
   MK3S with PrusaLink on a Raspberry Pi). Read-only.

   Two GETs: /api/v1/status (always) and /api/v1/job (only while there is a
   job, for the file name). The spec is Prusa's own:
   github.com/prusa3d/Prusa-Link-Web/blob/master/spec/openapi.yaml

   The password is on the printer's screen and is sent with HTTP Digest: the
   printer gives a random number and we answer with a hash of it and the
   password, so the password itself never travels, which matters because this
   is plain http.
================================================================== */
import { createHash, randomBytes } from 'node:crypto'
import { codeError } from '../mqtt.js'
import { createPollingDriver, fileLabel, num } from './common.js'
import { getJson } from './moonraker.js'

const md5 = text => createHash('md5').update(text).digest('hex')

/* `Digest realm="x", nonce="y", qop="auth"` + user and password -> the
   Authorization header. RFC 7616 with MD5, which is what the firmware speaks.
   Some firmware sends no `qop`, and then the older, shorter formula applies. */
export function digestHeader(challenge, { user, password, method = 'GET', uri, cnonce = randomBytes(8).toString('hex') }) {
  const field = name => new RegExp(`(?:^|[\\s,])${name}=(?:"([^"]*)"|([^\\s,]+))`, 'i').exec(challenge)?.slice(1).find(v => v !== undefined)
  const realm = field('realm') ?? '', nonce = field('nonce') ?? '', opaque = field('opaque')
  const ha1 = md5(`${user}:${realm}:${password}`), ha2 = md5(`${method}:${uri}`)
  const withQop = (field('qop') ?? '').split(',').map(s => s.trim()).includes('auth')
  const response = withQop ? md5(`${ha1}:${nonce}:00000001:${cnonce}:auth:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`)
  return `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`
    + (withQop ? `, qop=auth, nc=00000001, cnonce="${cnonce}"` : '') + (opaque ? `, opaque="${opaque}"` : '')
}

/* GET with digest: the first try comes back 401 with the challenge. */
async function ask(printer, path) {
  const url = `http://${printer.host}:${printer.port}${path}`
  let first
  try {
    first = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
  } catch (err) {
    throw codeError(err.name === 'TimeoutError' ? 'TIMEOUT' : err.cause?.code ?? 'FETCH_FAILED', 'request failed')
  }
  await first.body?.cancel().catch(() => {})
  const challenge = first.headers.get('www-authenticate') ?? ''
  if (first.status === 204) return null
  const authorization = first.status === 401 && /^digest/i.test(challenge) ? digestHeader(challenge, { user: 'maker', password: printer.password, uri: path }) : null
  return getJson(url, { headers: authorization ? { Authorization: authorization } : {} })
}

const STATES = { IDLE: 'idle', READY: 'idle', BUSY: 'preparing', PRINTING: 'printing', PAUSED: 'paused', ATTENTION: 'paused', FINISHED: 'finished', STOPPED: 'cancelled', ERROR: 'failed' }

export function readPrusa({ status, job }) {
  const p = status?.printer ?? {}
  const j = { ...status?.job, ...job }
  const state = Object.hasOwn(STATES, p.state) ? STATES[p.state] : 'unknown'
  return {
    state,
    job: j.id === undefined ? null : {
      id: String(j.id), name: fileLabel(j.file?.display_name ?? j.file?.name),
      progress: num(j.progress) === null ? null : j.progress / 100,
      remainingMinutes: num(j.time_remaining) === null ? null : j.time_remaining / 60,
    },
    temps: { nozzle: p.temp_nozzle, bed: p.temp_bed },
    printMessage: state === 'failed' ? p.status_printer?.message ?? null : null,
  }
}

export function createPrusaLinkDriver(printer, options = {}) {
  return createPollingDriver(printer, {
    ...options,
    async read() {
      const status = await ask(printer, '/api/v1/status')
      if (!status?.printer) throw codeError('BAD_JSON', 'not PrusaLink')
      // 204 (null) = no job, and an old firmware may not have it: the name is a bonus.
      const job = status.job ? await ask(printer, '/api/v1/job').catch(() => null) : null
      return { status, job }
    },
    toStatus: readPrusa,
  })
}
