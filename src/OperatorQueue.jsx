import { useCallback, useEffect, useState } from 'react'
import { createCloudStore } from './cloud/ordersCloud.js'
import { ORDER_STATUSES, formatOrderNumber } from './orders.js'
import { useI18n } from './i18n/context.js'
import { fmtNumber, fmtShort } from './i18n/format.js'

/* ==================================================================
   OPERATOR QUEUE — the Orders tab for someone who prints: what, how many,
   for whom and by when, and one control, the state. No money: the database
   doesn't send it to this role, so there is nothing here to hide.
================================================================== */
const OPEN = ['pending', 'printing', 'ready']

export default function OperatorQueue({ cloud }) {
  const { t, locale } = useI18n()
  const { api, workspace } = cloud
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState(false)

  // storage: null = nothing of the workshop is kept on the operator's device.
  const load = useCallback(
    () => createCloudStore({ db: api.db, workspaceId: workspace.id, storage: null }).load().then(r => setOrders(r.orders)),
    [api, workspace],
  )
  useEffect(() => { load() }, [load])

  const move = async (order, status) => {
    setOrders(list => list.map(o => (o.id === order.id ? { ...o, status } : o)))
    const { error: failed } = await api.db.rpc('set_order_status', { p_order_id: order.id, p_to: status })
    setError(Boolean(failed))
    if (failed) load()
  }

  // By delivery day; the ones without a day, at the end.
  const queue = (orders ?? []).filter(o => OPEN.includes(o.status)).sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
  return (
    <div className="wrap">
      <h1>{t('nav.orders')}</h1>
      {error && <p className="import-error" role="alert">{t('cloud.err.network')}</p>}
      {orders && queue.length === 0 && <p className="muted">{t('queue.empty')}</p>}
      {queue.map(o => (
        <section className="panel queue-order" key={o.id} aria-label={formatOrderNumber(o.number)}>
          <h2 className="with-value">
            <span>{formatOrderNumber(o.number)} · {o.customerName || '—'}</span>
            <span>{o.dueAt ? fmtShort(locale, new Date(`${o.dueAt}T12:00`)) : ''}</span>
          </h2>
          <ul className="cloud-list">
            {o.lines.map(l => (
              <li key={l.id} className="cloud-row">
                <strong className="cloud-main">{l.name}</strong>
                {l.hours !== null && <span className="muted">{fmtNumber(locale, l.hours * l.qty, 1)} h</span>}
                <span className="queue-qty">×{l.qty}</span>
              </li>
            ))}
          </ul>
          {o.notes && <p className="body muted">{o.notes}</p>}
          <div className="queue-state">
            <label htmlFor={`st-${o.id}`}>{t('queue.state')}</label>
            <select id={`st-${o.id}`} className="preset-select" value={o.status} onChange={e => move(o, e.target.value)}>
              {ORDER_STATUSES.filter(s => s !== 'cancelled').map(s => <option key={s} value={s}>{t(`order.status.${s}`)}</option>)}
            </select>
          </div>
        </section>
      ))}
    </div>
  )
}
