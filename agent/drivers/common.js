/* ==================================================================
   COMMON — what the newer drivers share: the loops that keep asking (or
   listening) and the status every brand ends up as.

   A brand's file then has only what is particular to it: how to ask, and
   how to translate the answer. Bambu and Moonraker came first and keep
   their own loops, because theirs do more (partial updates, history).

   Every driver is read-only: nothing here can start, stop or change a print.
================================================================== */
import { codeError } from '../mqtt.js'

export const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)
/* Some firmwares send numbers as text ("24.500000"). */
export const toNum = v => (typeof v === 'string' && v.trim() !== '' ? num(Number(v)) : num(v))
/* "/usr/data/gcodes/Phone stand.gcode" -> "Phone stand" */
export const fileLabel = path => (typeof path === 'string' && path.trim() ? path.trim().split('/').pop().replace(/\.(b?gcode|gco|gx|g|3mf|ctb|goo)$/i, '') : null)

const WITH_JOB = ['preparing', 'printing', 'paused', 'finished', 'cancelled', 'failed']

/* The same shape for every brand (see printerStatus in bambu.js).
   `reading` = { state, job, temps, printMessage }, what a brand's toStatus gives. */
export function commonStatus(printer, { reading = null, updatedAt = null, connection, error = null }) {
  const online = connection === 'online' && reading
  const state = online ? reading.state : 'unknown'
  const job = reading?.job
  return {
    id: printer.id, name: printer.name, brand: printer.brand, model: printer.model ?? null,
    connection, state,
    job: job && WITH_JOB.includes(reading.state)
      ? {
          id: job.id ?? null, name: job.name ?? null,
          progress: num(job.progress) === null ? null : Math.min(Math.max(job.progress, 0), 1),
          remainingMinutes: state === 'printing' || state === 'preparing' ? num(job.remainingMinutes) : null,
          layer: num(job.layer), totalLayers: num(job.totalLayers),
        }
      : null,
    temps: { nozzle: num(reading?.temps?.nozzle), bed: num(reading?.temps?.bed) },
    printError: null,
    printMessage: reading?.printMessage?.slice(0, 200) ?? null,
    updatedAt: updatedAt?.toISOString() ?? null,
    error,
  }
}

const REASONS = {
  ECONNREFUSED: 'it refused the connection: is it on, and is the address right?',
  TIMEOUT: 'no answer: is it on and on the same network?',
  ETIMEDOUT: 'no answer: is it on and on the same network?',
  EHOSTUNREACH: 'not reachable from this computer',
  ENETUNREACH: 'this computer is not on a network',
  ENOTFOUND: 'that address does not exist',
  ECONNRESET: 'the connection was cut',
  CLOSED: 'the connection was closed',
}
/* A coded error -> what the person should see. Never contains the address. */
export function explain(err) {
  if (err.code === 'UNAUTHORIZED') return { connection: 'auth-error', message: 'The printer refused the password or key. Add the printer again with the right one.' }
  if (['REDIRECT', 'BAD_JSON', 'HTTP', 'TOO_BIG'].includes(err.code)) return { connection: 'error', message: 'Something answers at that address, but not like this kind of printer. Check the address and the brand.' }
  return { connection: 'offline', message: `Can’t reach the printer (${REASONS[err.code] ?? err.code ?? 'connection failed'}). Retrying…` }
}

// Waits after a failure: a printer that's off isn't asked every 2 s all night.
const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000]
const AUTH_RETRY_MS = 60_000

/* For printers that answer when asked.
   read(printer) -> raw answer (throws coded errors); toStatus(raw) -> reading. */
export function createPollingDriver(printer, { read, toStatus, pollMs = 3_000, backoffMs = BACKOFF_MS, log = () => {}, onStatus = () => {}, now = () => new Date() }) {
  let view = { connection: 'connecting' }
  let stopped = false
  let wakeUp = null
  const status = () => commonStatus(printer, view)

  async function run() {
    let failures = 0
    while (!stopped) {
      let waitMs = pollMs
      try {
        const reading = toStatus(await read(printer))
        if (stopped) return
        if (view.connection !== 'online') log(`${printer.name}: connected`)
        view = { reading, updatedAt: now(), connection: 'online', error: null }
        failures = 0
        onStatus(status()) // the job log watches the changes: these printers keep no history
      } catch (err) {
        if (stopped) return
        const verdict = explain(err)
        // The last reading stays: the screen can say what it was doing.
        view = { ...view, connection: verdict.connection, error: verdict.message }
        log(`${printer.name}: ${err.code ?? err.message}`)
        waitMs = verdict.connection === 'auth-error' ? AUTH_RETRY_MS : backoffMs[Math.min(failures, backoffMs.length - 1)]
        failures++
      }
      await new Promise(resolve => {
        const timer = setTimeout(resolve, waitMs)
        wakeUp = () => { clearTimeout(timer); resolve() }
      })
    }
  }
  return { id: printer.id, status, start() { run() }, stop() { stopped = true; wakeUp?.() } }
}

// Nothing these printers send is near this size.
const MAX_FRAME = 2_000_000

/* For printers that talk by themselves over a WebSocket.
   url(printer); hello(send) is run on opening and every `askMs`;
   onFrame(data, send, raw) -> the new raw state, or undefined if the frame says nothing. */
export function createSocketDriver(printer, { url, hello, onFrame, toStatus, askMs = 5_000, silenceMs = 20_000, backoffMs = BACKOFF_MS, log = () => {}, onStatus = () => {}, now = () => new Date() }) {
  let view = { connection: 'connecting' }
  let raw = {}
  let stopped = false
  let failures = 0
  let retry = null
  let hangUp = () => {}
  const status = () => commonStatus(printer, view)

  function connect() {
    if (stopped) return
    raw = {}
    let done = false
    let lastFrame = Date.now()
    const ws = new WebSocket(url(printer))
    const send = data => { if (ws.readyState === WebSocket.OPEN) ws.send(typeof data === 'string' ? data : JSON.stringify(data)) }
    const finish = code => {
      if (done) return
      done = true
      clearInterval(beat)
      try { ws.close() } catch { /* never opened */ }
      if (stopped) return
      const verdict = explain(codeError(code, code))
      view = { ...view, connection: verdict.connection, error: verdict.message }
      log(`${printer.name}: ${code}`)
      retry = setTimeout(connect, backoffMs[Math.min(failures++, backoffMs.length - 1)])
    }
    hangUp = () => { clearInterval(beat); done = true; try { ws.close() } catch { /* never opened */ } }
    // Asks again now and then, and gives up on a connection that went silent:
    // a printer switched off at the plug never says goodbye.
    const beat = setInterval(() => {
      if (Date.now() - lastFrame > silenceMs) finish('TIMEOUT')
      else hello(send, raw)
    }, askMs)
    ws.onopen = () => hello(send, raw)
    ws.onerror = () => finish('CLOSED')
    ws.onclose = () => finish('CLOSED')
    ws.onmessage = ({ data }) => {
      lastFrame = Date.now()
      if (typeof data !== 'string' || data.length > MAX_FRAME) return
      const next = onFrame(data, send, raw)
      if (!next || stopped) return
      raw = next
      if (view.connection !== 'online') log(`${printer.name}: connected`)
      failures = 0
      view = { reading: toStatus(raw), updatedAt: now(), connection: 'online', error: null }
      onStatus(status())
    }
  }
  return {
    id: printer.id, status,
    start() { connect() },
    stop() { stopped = true; clearTimeout(retry); hangUp() },
  }
}

/* Runs a driver only until it answers once: the test when adding a printer. */
export async function probeDriver(create, printer, { timeoutMs = 8_000 } = {}) {
  let driver
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(codeError('TIMEOUT', 'no answer')), timeoutMs)
      const settle = (fn, value) => { clearTimeout(timer); fn(value) }
      driver = create(printer, {
        onStatus: s => settle(resolve, s),
        // The drivers report failures through the log, with the code at the end.
        log: line => { const code = line.split(': ').pop(); if (code !== 'connected') settle(reject, codeError(code, code)) },
      })
      driver.start()
    })
  } finally {
    driver?.stop()
  }
}
