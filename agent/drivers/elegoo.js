/* ==================================================================
   ELEGOO DRIVER — Centauri Carbon and the resin ones (Saturn, Mars), by
   SDCP 3.0 over a WebSocket on port 3030, without a password. Read-only: it
   only sends commands 0 (status) and 1 (attributes).

   Spec: github.com/cbd-tech/SDCP-Smart-Device-Control-Protocol-V3.0.0. The
   Centauri's own state codes, from elegoo-homeassistant.
   Not the Centauri Carbon 2, which speaks something else (MQTT).
================================================================== */
import { randomUUID } from 'node:crypto'
import { createSocketDriver, fileLabel, num } from './common.js'

export const ELEGOO_PORT = 3030

// PrintInfo.Status -> our state. Anything else while the machine says it is
// printing (homing, exposing a layer, levelling…) is just "printing".
const STATES = { 1: 'preparing', 5: 'paused', 6: 'paused', 7: 'cancelled', 8: 'cancelled', 9: 'finished', 10: 'preparing', 14: 'failed', 15: 'preparing', 16: 'preparing' }

export function readElegoo({ status = {} }) {
  const info = status.PrintInfo ?? {}
  const machine = [status.CurrentStatus].flat()
  const state = STATES[info.Status] ?? (machine.includes(1) || info.Status > 0 ? 'printing' : 'idle')
  const layer = num(info.CurrentLayer), total = num(info.TotalLayer)
  const progress = num(info.Progress) !== null ? info.Progress / 100 : total > 0 && layer !== null ? layer / total : null
  // The Centauri counts seconds; the resin ones, milliseconds. Only the first has a nozzle.
  const perMinute = num(status.TempOfNozzle) ? 60 : 60_000
  const left = num(info.TotalTicks) !== null && num(info.CurrentTicks) !== null ? Math.max(info.TotalTicks - info.CurrentTicks, 0) / perMinute : null
  return {
    state,
    job: info.Filename ? { id: info.TaskId || null, name: fileLabel(info.Filename), progress, remainingMinutes: left, layer, totalLayers: total } : null,
    temps: { nozzle: status.TempOfNozzle, bed: status.TempOfHotbed },
    printMessage: state === 'failed' && info.ErrorNumber ? `Printer error code ${info.ErrorNumber}` : null,
  }
}

export function createElegooDriver(printer, options = {}) {
  const command = (send, cmd, board) => send({
    Id: '', Data: { Cmd: cmd, Data: {}, RequestID: randomUUID().replaceAll('-', ''), MainboardID: board, TimeStamp: Math.floor(Date.now() / 1000), From: 0 },
    Topic: `sdcp/request/${board}`,
  })
  return createSocketDriver(printer, {
    ...options,
    url: p => `ws://${p.host}:${p.port ?? ELEGOO_PORT}/websocket`,
    // The board's id comes in its first message; until then, an empty one is accepted.
    hello: (send, raw) => command(send, 0, raw.board ?? ''),
    onFrame(data, send, raw) {
      let msg
      try { msg = JSON.parse(data) } catch { return undefined }
      const board = msg?.MainboardID ?? msg?.Data?.MainboardID ?? raw.board
      if (msg?.Status && typeof msg.Status === 'object') return { board, status: { ...raw.status, ...msg.Status } }
      raw.board = board // an answer without status still says who it is
      return undefined
    },
    toStatus: readElegoo,
  })
}
