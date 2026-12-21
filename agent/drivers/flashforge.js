/* ==================================================================
   FLASHFORGE DRIVER — Adventurer 3/4/5M, Creator, Guider: the ones that
   answer the classic text protocol on TCP port 8899. Read-only: only the
   three questions M119 (what are you doing), M105 (temperatures) and M27
   (how far along). It never asks for control of the machine (M601).

   Texts taken from github.com/joseffallman/ffpp and its recorded answers.
================================================================== */
import net from 'node:net'
import { codeError } from '../mqtt.js'
import { createPollingDriver, fileLabel } from './common.js'

export const FLASHFORGE_PORT = 8899
const QUESTIONS = ['M119', 'M105', 'M27']

/* Asks the three things over one connection, one after the other (each
   answer ends in "ok"), and hangs up: the printer takes few connections, and
   its own app needs one. */
export function askFlashforge({ host, port = FLASHFORGE_PORT }, { timeoutMs = 5_000 } = {}) {
  return new Promise((resolve, reject) => {
    const answers = {}
    let step = 0
    let buffer = ''
    const socket = net.connect({ host, port })
    const end = (err, value) => { socket.destroy(); if (err) reject(err); else resolve(value) }
    socket.setTimeout(timeoutMs, () => end(codeError('TIMEOUT', 'no answer')))
    socket.on('error', err => end(codeError(err.code ?? 'CLOSED', 'connection failed')))
    socket.on('close', () => end(codeError('CLOSED', 'closed')))
    const next = () => socket.write(`~${QUESTIONS[step]}\r\n`)
    socket.on('connect', next)
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      if (buffer.length > 20_000) return end(codeError('TOO_BIG', 'not a Flashforge'))
      if (!/(^|\n)ok\s*$/.test(buffer)) return undefined
      answers[QUESTIONS[step]] = buffer
      buffer = ''
      if (++step < QUESTIONS.length) return next()
      return /MachineStatus/.test(answers.M119) ? end(null, answers) : end(codeError('BAD_JSON', 'not a Flashforge'))
    })
  })
}

const STATES = { READY: 'idle', BUILDING_FROM_SD: 'printing', BUILDING_COMPLETED: 'finished', PAUSED: 'paused', BUSY: 'preparing' }

export function readFlashforge({ M119 = '', M105 = '', M27 = '' }) {
  const pick = (text, re) => re.exec(text)?.slice(1)
  const status = pick(M119, /MachineStatus\s?:\s?(\S+)/)?.[0]
  const file = fileLabel(pick(M119, /CurrentFile\s?:[ \t]*([^\r\n]*)/)?.[0])
  const bytes = pick(M27, /byte\s?(\d+)\s?\/\s?(\d+)/)?.map(Number)
  const layers = pick(M27, /Layer:\s?(\d+)\/(\d+)/)?.map(Number)
  const temp = re => { const v = pick(M105, re)?.[0]; return v === undefined ? null : Number(v) }
  return {
    state: Object.hasOwn(STATES, status) ? STATES[status] : 'unknown',
    job: file ? { name: file, progress: bytes?.[1] > 0 ? bytes[0] / bytes[1] : null, layer: layers?.[0], totalLayers: layers?.[1] } : null,
    temps: { nozzle: temp(/T0\s?:\s?(\d+(?:\.\d+)?)/), bed: temp(/B\s?:\s?(\d+(?:\.\d+)?)/) },
  }
}

export function createFlashforgeDriver(printer, options = {}) {
  return createPollingDriver(printer, { pollMs: 5_000, ...options, read: p => askFlashforge(p), toStatus: readFlashforge })
}
