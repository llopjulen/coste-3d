/* ==================================================================
   CREALITY DRIVER — K1, K1C, K1 Max, K2, Ender-3 V3, Hi, with Creality's
   own firmware (no root). Read-only.

   The printer opens a WebSocket on port 9999, without a password, and sends
   JSON with only what changed. Creality doesn't document it: the field names
   and states come from the Home Assistant integration that has been using it
   (github.com/3dg1luk43/ha_creality_ws), and a firmware can change them.
================================================================== */
import { createSocketDriver, fileLabel, toNum } from './common.js'

export const CREALITY_PORT = 9999

export function readCreality(d) {
  const file = fileLabel(d.printFileName)
  const progress = toNum(d.printProgress ?? d.dProgress)
  const err = toNum(d.err?.errcode ?? d.err)
  const s = d.state
  const testing = toNum(d.withSelfTest)
  let state = 'idle'
  if (testing !== null && testing >= 1 && testing <= 99) state = 'preparing'
  else if (file) {
    if (progress !== null && progress >= 100) state = 'finished'
    else if (s === 5 || d.pause === 1) state = 'paused'
    // 4 = stopped. With an error code it broke; without one, someone stopped it.
    else if (s === 4) state = err ? 'failed' : 'cancelled'
    else if (s === 1) state = 'printing'
    else if (s === 0 || s === 7 || s === 9) state = 'preparing'
  }
  const left = toNum(d.printLeftTime)
  return {
    state,
    job: file ? { name: file, progress: progress === null ? null : progress / 100, remainingMinutes: left === null ? null : left / 60, layer: toNum(d.layer), totalLayers: toNum(d.TotalLayer) } : null,
    temps: { nozzle: toNum(d.nozzleTemp), bed: toNum(d.bedTemp0) },
    printMessage: state === 'failed' ? `Printer error code ${err}` : null,
  }
}

export function createCrealityDriver(printer, options = {}) {
  return createSocketDriver(printer, {
    ...options,
    url: p => `ws://${p.host}:${p.port ?? CREALITY_PORT}`,
    // A harmless question that makes a quiet printer answer.
    hello: send => send({ method: 'get', params: { ReqPrinterPara: 1 } }),
    onFrame(data, send, raw) {
      let msg
      try { msg = JSON.parse(data) } catch { return undefined } // "ok" and other plain text
      // Its heartbeat: without an answer it hangs up.
      if (msg?.ModeCode === 'heart_beat') { send('ok'); return undefined }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return undefined
      return { ...raw, ...msg } // only what changed: merged over what we knew
    },
    toStatus: readCreality,
  })
}
