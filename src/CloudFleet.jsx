import { useEffect, useState } from 'react'
import { PrintHistory, PrinterCard } from './Printers.jsx'
import { useI18n } from './i18n/context.js'

/* The workshop's printers from anywhere: the agent uploads their state and
   this reads it from the cloud. The cards and the figures are the same ones
   as with the agent on this computer (Printers.jsx). */
export default function CloudFleet({ cloud, onGoToAccount }) {
  const { t } = useI18n()
  const { api, workspace } = cloud
  const [printers, setPrinters] = useState(null)
  const [jobs, setJobs] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let alive = true
    let timer
    const fleet = () => api.fleet(workspace.id).then(
      list => { if (alive) { setPrinters(list); setError(false) } },
      err => { console.error(err); if (alive) setError(true) },
    )
    fleet()
    api.jobs(workspace.id).then(list => { if (alive) setJobs(list) }, console.error)
    // Several printers change at once: one read for all of them, half a second later.
    const stop = api.watchFleet(workspace.id, () => { clearTimeout(timer); timer = setTimeout(fleet, 500) })
    // And once a minute in any case: a printer that goes silent sends no
    // change, and it has to end up as "offline" by itself.
    const minute = setInterval(fleet, 60_000)
    return () => { alive = false; stop(); clearTimeout(timer); clearInterval(minute) }
  }, [api, workspace])

  return (
    <div className="wrap printers">
      <h1>{t('printers.title')}</h1>
      <section className="panel" aria-labelledby="fleet-title">
        <h2 id="fleet-title">{t('printers.mine.title')}</h2>
        <div className="printers-body">
          {error && <p className="import-error" role="alert">{t('cloud.err.network')}</p>}
          {printers === null && !error && <p className="muted">{t('printers.loading')}</p>}
          {printers?.length === 0 && (
            <>
              <p>{t('fleet.empty')}</p>
              {cloud.finance && <p><button type="button" className="controls" onClick={onGoToAccount}>{t('fleet.link')}</button></p>}
            </>
          )}
          {printers?.map(p => <PrinterCard key={p.id} printer={p} />)}
        </div>
      </section>
      {jobs?.length > 0 && <PrintHistory jobs={jobs} />}
    </div>
  )
}
