/* ==================================================================
   OCTOPRINT DRIVER — any printer connected by USB to an OctoPrint (old
   Ender-3, MK3S…). Read-only, with an API key.
   Docs: docs.octoprint.org/en/main/api/ (job and printer).
================================================================== */
import { createPollingDriver, fileLabel, num } from './common.js'
import { getJson } from './moonraker.js'

/* `flags` says what it is doing. OctoPrint has no "finished": a job at
   100 % with nothing running is one that ended well. */
export function readOcto({ job, printer }) {
  const f = printer?.state?.flags ?? {}
  const done = num(job?.progress?.completion)
  const hasFile = Boolean(job?.job?.file?.name)
  const state = f.error || f.closedOrError ? (f.error ? 'failed' : 'unknown')
    : f.cancelling ? 'cancelled'
      : f.paused || f.pausing ? 'paused'
        : f.printing || f.resuming || f.finishing ? 'printing'
          : hasFile && done !== null && done >= 100 ? 'finished'
            : f.operational ? 'idle' : 'unknown'
  return {
    state,
    job: hasFile ? {
      name: fileLabel(job.job.file.display ?? job.job.file.name),
      progress: done === null ? null : done / 100,
      remainingMinutes: num(job.progress.printTimeLeft) === null ? null : job.progress.printTimeLeft / 60,
    } : null,
    temps: { nozzle: printer?.temperature?.tool0?.actual, bed: printer?.temperature?.bed?.actual },
    printMessage: state === 'failed' ? printer?.state?.text ?? null : null,
  }
}

export function createOctoPrintDriver(printer, options = {}) {
  const ask = path => getJson(`http://${printer.host}:${printer.port}${path}`, { apiKey: printer.apiKey })
  return createPollingDriver(printer, {
    ...options,
    async read() {
      const job = await ask('/api/job')
      // 409 = OctoPrint works but the printer is unplugged: that's a state, not a failure of ours.
      const state = await ask('/api/printer?exclude=sd').catch(err => { if (err.code === 'HTTP') return null; throw err })
      return { job, printer: state }
    },
    toStatus: readOcto,
  })
}
