/* ==================================================================
   AGENT CONFIG — the list of printers, saved on this computer.

   Where: ~/.layercents/printers.json (the person's home folder), NOT in
   the project folder. It holds access codes, and a file inside the
   project could end up in a git commit by accident. Outside the project
   that can't happen.

   Who can read it: only this computer's user. The folder is created with
   permissions 700 and the file with 600 (owner read/write, nobody else).
   Windows ignores these numbers; there, the home folder is already
   private to its user.

   LAYERCENTS_HOME overrides the folder, so tests use a temporary one.
================================================================== */
import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'

export const CONFIG_VERSION = 1

export function configDir(env = process.env) {
  return env.LAYERCENTS_HOME || join(homedir(), '.layercents')
}

export function configPath(env = process.env) {
  return join(configDir(env), 'printers.json')
}

// What each field may look like. The file is edited by our own setup.js,
// but a person can open it in a text editor too, so it's checked on load.
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
// Bambu serial numbers are 15 letters and digits (e.g. 01P00A123456789).
// A wider range is accepted so a future model with another length still works.
const SERIAL_RE = /^[A-Z0-9]{8,32}$/
// The LAN access code shown on the printer: 8 characters, letters or digits.
const ACCESS_CODE_RE = /^[A-Za-z0-9]{8}$/
// SHA-256 fingerprint as Node prints it: 32 hex bytes separated by colons.
const FINGERPRINT_RE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/
// A host name (printer.local) or an IP. Letters, digits, dots and dashes only:
// enough for any real address, and nothing that could smuggle in a path or port.
const HOSTNAME_RE = /^[A-Za-z0-9.-]{1,253}$/

export const isValidHost = host => typeof host === 'string' && (net.isIP(host) !== 0 || HOSTNAME_RE.test(host))

// A Moonraker API key goes into an HTTP header, so only characters that are
// safe there; real ones are 32 hex characters.
const API_KEY_RE = /^[A-Za-z0-9_.~-]{8,128}$/

// Goes into a Digest header between quotes: no quotes, backslashes or line breaks.
const PASSWORD_RE = /^[^"\\\r\n]{4,64}$/

/* A brand with a usual port and maybe a secret. `secret` gives the fields to
   keep, or a text saying what is wrong. */
function withPort(usual, secret) {
  return (p, model) => {
    const port = p.port ?? usual
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { reason: 'port must be a number between 1 and 65535' }
    const more = secret(p)
    return typeof more === 'string' ? { reason: more } : { fields: { model, port, ...more } }
  }
}

// The brands the agent has a driver for. Each one checks only its own fields;
// the checks every printer shares (id, name, host) run first.
const BRAND_CHECKS = {
  bambu(p, model) {
    if (typeof p.serial !== 'string' || !SERIAL_RE.test(p.serial)) return { reason: 'serial must be 8 to 32 capital letters and digits' }
    if (typeof p.accessCode !== 'string' || !ACCESS_CODE_RE.test(p.accessCode)) return { reason: 'access code must be 8 letters or digits' }
    if (typeof p.fingerprint !== 'string' || !FINGERPRINT_RE.test(p.fingerprint)) return { reason: 'certificate fingerprint missing or malformed' }
    return { fields: { model, serial: p.serial, accessCode: p.accessCode, fingerprint: p.fingerprint } }
  },
  moonraker(p, model) {
    // Missing = the usual port; present = a real port number.
    const port = p.port ?? 7125
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { reason: 'port must be a number between 1 and 65535' }
    if (p.apiKey != null && (typeof p.apiKey !== 'string' || !API_KEY_RE.test(p.apiKey))) return { reason: 'API key has characters that are not allowed' }
    return { fields: { model, port, apiKey: p.apiKey ?? null } }
  },
  prusalink: withPort(80, p => (typeof p.password === 'string' && PASSWORD_RE.test(p.password) ? { password: p.password } : 'the PrusaLink password is missing or has odd characters')),
  octoprint: withPort(80, p => (typeof p.apiKey === 'string' && API_KEY_RE.test(p.apiKey) ? { apiKey: p.apiKey } : 'OctoPrint needs an API key')),
  // These three take no password: whoever is on the network can read them.
  creality: withPort(9999, () => ({})),
  elegoo: withPort(3030, () => ({})),
  flashforge: withPort(8899, () => ({})),
}

/* One printer entry -> a clean copy, or null with the reason. */
export function checkPrinter(p) {
  if (!p || typeof p !== 'object') return { printer: null, reason: 'not an object' }
  if (!Object.hasOwn(BRAND_CHECKS, p.brand)) return { printer: null, reason: `brand "${p.brand}" is not supported yet` }
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) return { printer: null, reason: 'id must be lowercase letters, digits and dashes' }
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60) return { printer: null, reason: 'name must be 1 to 60 characters' }
  if (!isValidHost(p.host)) return { printer: null, reason: 'host must be an IP address or a host name' }
  const model = typeof p.model === 'string' && p.model.length <= 30 ? p.model : null
  const { fields, reason } = BRAND_CHECKS[p.brand](p, model)
  if (!fields) return { printer: null, reason }
  // Only known fields are copied, so anything extra in a hand-edited file is dropped.
  return { printer: { id: p.id, name: p.name.trim(), brand: p.brand, host: p.host, ...fields }, reason: null }
}

/* Reads the config. A missing file is a normal first run: no printers.
   Broken entries are skipped and reported, so one typo doesn't hide the rest. */
export async function readConfig(env = process.env) {
  let text
  try {
    text = await readFile(configPath(env), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { printers: [], skipped: [] }
    throw err
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`${configPath(env)} is not valid JSON. Fix it or delete it and add the printers again.`)
  }
  const printers = []
  const skipped = []
  for (const entry of Array.isArray(data?.printers) ? data.printers : []) {
    const { printer, reason } = checkPrinter(entry)
    if (printer) printers.push(printer)
    else skipped.push({ id: entry?.id ?? '?', reason })
  }
  return { printers, skipped }
}

/* Writes any JSON file of the agent's folder so that a crash can never leave
   it half-written, and so that only the owner can read it.
   Written to a temporary file and then renamed: rename is atomic, so the
   file is always either the old version or the new one, never a mix (the
   same idea as a database transaction that commits or rolls back whole).
   Shared by the printer list and the job log. */
export async function writePrivateJson(target, data, env = process.env) {
  await mkdir(configDir(env), { recursive: true, mode: 0o700 })
  const temp = `${target}.tmp`
  await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  await rename(temp, target)
  // mode on writeFile only applies when the file is created; this also
  // fixes a file that already existed with looser permissions.
  await chmod(target, 0o600)
}

/* Saves the whole list of printers. */
export function writeConfig(printers, env = process.env) {
  return writePrivateJson(configPath(env), { version: CONFIG_VERSION, printers }, env)
}
