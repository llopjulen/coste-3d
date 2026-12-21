/* Tests for the drivers of Prusa, OctoPrint, Creality, Elegoo and Flashforge.
   The answers are the ones in each project's own docs or recorded by the
   integrations named in every driver. Pretend printers on throwaway ports
   run the real network code. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import net from 'node:net'
import { checkPrinter } from './config.js'
import { explain, probeDriver } from './drivers/common.js'
import { createCrealityDriver, readCreality } from './drivers/creality.js'
import { readElegoo } from './drivers/elegoo.js'
import { createFlashforgeDriver, readFlashforge } from './drivers/flashforge.js'
import { createOctoPrintDriver, readOcto } from './drivers/octoprint.js'
import { createPrusaLinkDriver, digestHeader, readPrusa } from './drivers/prusalink.js'

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)))
const md5 = t => createHash('md5').update(t).digest('hex')
const base = { id: 'x', name: 'X', host: '127.0.0.1' }

/* ---------------- Prusa ---------------- */
test('digest: the example of RFC 2617, and the short formula without qop', () => {
  const h = digestHeader('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
    { user: 'Mufasa', password: 'Circle Of Life', uri: '/dir/index.html', cnonce: '0a4f113b' })
  assert.match(h, /response="6629fae49393a05397450978507c4ef1"/)
  assert.match(h, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/)
  const short = digestHeader('Digest realm="Printer API", nonce="abc"', { user: 'maker', password: 'p', uri: '/x' })
  assert.match(short, new RegExp(`response="${md5(`${md5('maker:Printer API:p')}:abc:${md5('GET:/x')}`)}"`))
  assert.doesNotMatch(short, /qop/)
})

async function fakePrusa(password) {
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req)
    const auth = req.headers.authorization ?? ''
    const good = md5(`${md5(`maker:Printer API:${password}`)}:n1:${md5(`${req.method}:${req.url}`)}`)
    if (!auth.includes(`response="${good}"`)) { res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="Printer API", nonce="n1", stale="false"' }); return res.end() }
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify(req.url === '/api/v1/job'
      ? { id: 420, state: 'PRINTING', progress: 42, time_remaining: 600, time_printing: 526, file: { name: 'SPICE~1.gco', display_name: 'Spice_Harvester.bgcode' } }
      : { job: { id: 420, progress: 42, time_remaining: 600 }, printer: { state: 'PRINTING', temp_nozzle: 214.9, temp_bed: 59.5 } }))
  })
  return { port: await listen(server), seen, close: () => { server.closeAllConnections(); server.close() } }
}

test('prusa: signs in with digest, only reads, and never sends the password', async () => {
  const fake = await fakePrusa('secreta1')
  const s = await probeDriver(createPrusaLinkDriver, { ...base, brand: 'prusalink', port: fake.port, password: 'secreta1' })
  assert.deepEqual([s.connection, s.state, s.job.name, s.job.progress, s.job.remainingMinutes, s.temps.nozzle], ['online', 'printing', 'Spice_Harvester', 0.42, 10, 214.9])
  assert.ok(fake.seen.every(r => r.method === 'GET'))
  assert.ok(!JSON.stringify(fake.seen.map(r => r.headers)).includes('secreta1'))
  await assert.rejects(probeDriver(createPrusaLinkDriver, { ...base, brand: 'prusalink', port: fake.port, password: 'otra-cosa' }), { code: 'UNAUTHORIZED' })
  fake.close()
})

test('prusa: states', () => {
  const st = state => readPrusa({ status: { printer: { state } } }).state
  assert.deepEqual(['IDLE', 'READY', 'BUSY', 'PAUSED', 'ATTENTION', 'FINISHED', 'STOPPED', 'ERROR', 'constructor'].map(st), ['idle', 'idle', 'preparing', 'paused', 'paused', 'finished', 'cancelled', 'failed', 'unknown'])
})

/* ---------------- OctoPrint ---------------- */
test('octoprint: job and flags, and an unplugged printer (409)', async () => {
  let plugged = true
  const server = createServer((req, res) => {
    if (req.headers['x-api-key'] !== 'clave-de-prueba') { res.writeHead(403); return res.end('{}') }
    if (req.url.startsWith('/api/printer')) {
      if (!plugged) { res.writeHead(409); return res.end('{}') }
      return res.end(JSON.stringify({ state: { text: 'Printing', flags: { operational: true, printing: true } }, temperature: { tool0: { actual: 214.8 }, bed: { actual: 50.2 } } }))
    }
    return res.end(JSON.stringify({ job: { file: { name: 'whistle_v2.gcode' }, estimatedPrintTime: 8811 }, progress: { completion: 22.98, printTime: 276, printTimeLeft: 912 }, state: 'Printing' }))
  })
  const printer = { ...base, brand: 'octoprint', port: await listen(server), apiKey: 'clave-de-prueba' }
  const s = await probeDriver(createOctoPrintDriver, printer)
  assert.deepEqual([s.state, s.job.name, Math.round(s.job.progress * 100), s.job.remainingMinutes, s.temps.bed], ['printing', 'whistle_v2', 23, 15.2, 50.2])
  plugged = false
  assert.equal((await probeDriver(createOctoPrintDriver, printer)).state, 'unknown')
  await assert.rejects(probeDriver(createOctoPrintDriver, { ...printer, apiKey: 'mala-clave' }), { code: 'UNAUTHORIZED' })
  server.closeAllConnections(); server.close()
})

test('octoprint: finished is 100 % with nothing running', () => {
  const read = (flags, completion) => readOcto({ job: { job: { file: { name: 'a.gcode' } }, progress: { completion } }, printer: { state: { flags } } }).state
  assert.equal(read({ operational: true, ready: true }, 100), 'finished')
  assert.equal(read({ operational: true, ready: true }, 40), 'idle')
  assert.equal(read({ operational: true, printing: true, cancelling: true }, 40), 'cancelled')
  assert.equal(read({ operational: true, paused: true }, 40), 'paused')
  assert.equal(read({ closedOrError: true, error: true }, 40), 'failed')
})

/* ---------------- WebSocket printers ---------------- */
/* A tiny WebSocket server (RFC 6455), short text frames only: enough for the
   test and one dependency less. */
async function fakeSocket(onText) {
  const server = createServer()
  const sockets = new Set()
  const frame = text => { const b = Buffer.from(text); return Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b]) }
  server.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.write(`HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`)
    socket.on('data', d => {
      while (d.length > 6 && (d[0] & 15) === 1) {
        const long = (d[1] & 127) === 126, len = long ? d.readUInt16BE(2) : d[1] & 127, at = long ? 4 : 2
        const mask = d.subarray(at, at + 4), body = Buffer.from(d.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i % 4])
        onText(body.toString(), t => socket.write(frame(t)), req.url)
        d = d.subarray(at + 4 + len)
      }
    })
  })
  return { port: await listen(server), cut: () => { for (const s of sockets) s.destroy() }, close: () => { for (const s of sockets) s.destroy(); server.close() } }
}
const until = async (check, ms = 3000) => { const t = Date.now(); while (!check()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 10)) } }

test('creality: merges partial messages, answers the heartbeat, only sends "get", and comes back after a cut', async () => {
  const heard = []
  const fake = await fakeSocket((text, reply) => {
    heard.push(text)
    if (!text.startsWith('{')) return
    reply(JSON.stringify({ ModeCode: 'heart_beat' }))
    reply(JSON.stringify({ printFileName: '/usr/data/printer_data/gcodes/Benchy.gcode', state: 1, printProgress: 30, printLeftTime: 1800, nozzleTemp: '219.990000', bedTemp0: '60.010000' }))
    reply(JSON.stringify({ printProgress: 31, layer: 12, TotalLayer: 240 }))
  })
  const driver = createCrealityDriver({ ...base, brand: 'creality', port: fake.port }, { askMs: 50, backoffMs: [20] })
  driver.start()
  await until(() => driver.status().job?.layer === 12)
  const s = driver.status()
  assert.deepEqual([s.state, s.job.name, s.job.progress, s.job.remainingMinutes, s.job.totalLayers, s.temps.nozzle], ['printing', 'Benchy', 0.31, 30, 240, 219.99])
  await until(() => heard.includes('ok'))
  assert.ok(heard.filter(t => t !== 'ok').every(t => JSON.parse(t).method === 'get'))
  fake.cut()
  await until(() => driver.status().connection === 'offline')
  await until(() => driver.status().connection === 'online')
  driver.stop(); fake.close()
})

test('creality: states', () => {
  const st = d => readCreality({ printFileName: 'a.gcode', ...d }).state
  assert.equal(st({ state: 1, printProgress: 5 }), 'printing')
  assert.equal(st({ state: 5 }), 'paused')
  assert.equal(st({ state: 4, printProgress: 40 }), 'cancelled')
  assert.equal(st({ state: 4, printProgress: 40, err: { errcode: 2000 } }), 'failed')
  assert.equal(st({ state: 2, printProgress: 100 }), 'finished')
  assert.equal(st({ state: 1, withSelfTest: 40 }), 'preparing')
  assert.equal(st({ state: 1, printProgress: 5, err: { errcode: 9 } }), 'printing', 'an old error code must not hide a running print')
  assert.equal(readCreality({}).state, 'idle')
})

test('elegoo: asks for the status with the board id and understands both families', async () => {
  const { createElegooDriver } = await import('./drivers/elegoo.js')
  const heard = []
  const fake = await fakeSocket((text, reply, url) => {
    heard.push([url, JSON.parse(text)])
    reply(JSON.stringify({ Status: { CurrentStatus: [1], TempOfNozzle: 220.4, TempOfHotbed: 60, PrintInfo: { Status: 13, CurrentLayer: 50, TotalLayer: 200, CurrentTicks: 600, TotalTicks: 2400, Progress: 25, Filename: 'ECC_0.4_Cube.gcode', TaskId: 't1' } }, MainboardID: 'board1', Topic: 'sdcp/status/board1' }))
  })
  const driver = createElegooDriver({ ...base, brand: 'elegoo', port: fake.port }, { askMs: 30 })
  driver.start()
  await until(() => heard.length > 2)
  const s = driver.status()
  assert.deepEqual([s.state, s.job.name, s.job.progress, s.job.remainingMinutes, s.job.id], ['printing', 'ECC_0.4_Cube', 0.25, 30, 't1'])
  assert.equal(heard[0][0], '/websocket')
  assert.equal(heard.at(-1)[1].Topic, 'sdcp/request/board1')
  assert.ok(heard.every(([, m]) => m.Data.Cmd === 0), 'only asks for the status')
  driver.stop(); fake.close()
  // Resin: milliseconds, no nozzle, and progress by layers.
  const resin = readElegoo({ status: { CurrentStatus: [1], PrintInfo: { Status: 3, CurrentLayer: 100, TotalLayer: 400, CurrentTicks: 600_000, TotalTicks: 2_400_000, Filename: 'a.goo' } } })
  assert.deepEqual([resin.state, resin.job.progress, resin.job.remainingMinutes], ['printing', 0.25, 30])
  assert.equal(readElegoo({ status: { CurrentStatus: [0], PrintInfo: { Status: 0 } } }).state, 'idle')
  assert.equal(readElegoo({ status: { CurrentStatus: [0], PrintInfo: { Status: 9, Filename: 'a.goo' } } }).state, 'finished')
})

/* ---------------- Flashforge ---------------- */
test('flashforge: three questions, never asking for control', async () => {
  const heard = []
  const answers = {
    '~M119': 'CMD M119 Received.\r\nEndstop: X-max:0 Y-max:0 Z-max:0\r\nMachineStatus: BUILDING_FROM_SD\r\nMoveMode: MOVING\r\nStatus: S:1 L:0 J:0 F:0\r\nLED: 1\r\nCurrentFile: Doll.gx\r\nok\r\n',
    '~M105': 'CMD M105 Received.\r\nT0:210/210 T1:33/0 B:45/45\r\nok\r\n',
    '~M27': 'CMD M27 Received.\r\nSD printing byte 11/100\r\nLayer: 44/419\r\nok\r\n',
  }
  const server = net.createServer(s => s.on('error', () => {}).on('data', d => { const q = d.toString().trim(); heard.push(q); const a = answers[q]; s.write(a.slice(0, 20)); setTimeout(() => s.write(a.slice(20)), 5) }))
  const s = await probeDriver(createFlashforgeDriver, { ...base, brand: 'flashforge', port: await listen(server) })
  assert.deepEqual([s.state, s.job.name, s.job.progress, s.job.layer, s.job.totalLayers, s.temps.nozzle, s.temps.bed], ['printing', 'Doll', 0.11, 44, 419, 210, 45])
  assert.deepEqual(heard, ['~M119', '~M105', '~M27'])
  server.close()
  assert.equal(readFlashforge({ M119: 'MachineStatus: READY\r\nCurrentFile: \r\nok' }).job, null)
})

/* ---------------- Shared ---------------- */
test('a printer that is off is "offline", and the message never has its address', async () => {
  const server = net.createServer(); const port = await listen(server); await new Promise(r => server.close(r))
  for (const [create, brand] of [[createFlashforgeDriver, 'flashforge'], [createOctoPrintDriver, 'octoprint']]) {
    await assert.rejects(probeDriver(create, { ...base, brand, port, apiKey: 'k' }), { code: 'ECONNREFUSED' })
  }
  assert.doesNotMatch(explain({ code: 'ECONNREFUSED' }).message, /127\.0\.0\.1/)
})

test('config: each brand asks for what it needs and gets its usual port', () => {
  const check = p => checkPrinter({ id: 'a', name: 'A', host: '192.168.1.9', ...p })
  assert.equal(check({ brand: 'creality' }).printer.port, 9999)
  assert.equal(check({ brand: 'elegoo' }).printer.port, 3030)
  assert.equal(check({ brand: 'flashforge' }).printer.port, 8899)
  assert.equal(check({ brand: 'prusalink', password: 'abcd1234' }).printer.password, 'abcd1234')
  assert.match(check({ brand: 'prusalink' }).reason, /password/)
  assert.equal(check({ brand: 'prusalink', password: 'a"b\r\nX: y' }).printer, null, 'nothing that could break out of the header')
  assert.equal(check({ brand: 'octoprint' }).printer, null)
  assert.equal(check({ brand: 'creality', port: 70000 }).printer, null)
})
