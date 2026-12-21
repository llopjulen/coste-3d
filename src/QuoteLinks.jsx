import { useCallback, useEffect, useState } from 'react'
import CopyLink from './CopyLink.jsx'
import { quoteUrl } from './cloud/links.js'
import { useI18n } from './i18n/context.js'
import { fmtShort } from './i18n/format.js'

/* ==================================================================
   QUOTE LINKS — in History: the quotes sent as a link and what the client
   did with each one. An accepted one becomes an order with one button.
================================================================== */
export default function QuoteLinks({ cloud, quotes, onCreateOrder }) {
  const { t, locale } = useI18n()
  const { api, workspace } = cloud
  const [links, setLinks] = useState([])
  const [open, setOpen] = useState(null)

  const load = useCallback(() => api.links(workspace.id).then(setLinks).catch(console.error), [api, workspace])
  useEffect(() => { load() }, [load])

  if (links.length === 0) return null
  const cancel = async id => {
    if (!window.confirm(t('links.cancelConfirm'))) return
    await api.cancelLink(id).catch(console.error)
    load()
  }
  // "Seen" is not a status in the database: it's a sent one with a visit.
  const stateOf = l => (l.status !== 'sent' ? l.status : new Date(l.expires_at) < new Date() ? 'expired' : l.viewed_at ? 'seen' : 'sent')
  const day = iso => fmtShort(locale, new Date(iso))

  return (
    <section className="panel links-panel" aria-labelledby="links-title">
      <h2 id="links-title">{t('links.title')}</h2>
      <ul className="cloud-list">
        {links.slice(0, 20).map(l => {
          const state = stateOf(l)
          const parts = quotes.filter(q => l.quote_ids.includes(q.id))
          return (
            <li key={l.id}>
              <div className="cloud-row">
                <div className="cloud-main">
                  <strong>{l.customer_name || l.number}</strong>
                  <span className="muted">{l.number} · {day(l.created_at)}{l.answer_name ? ` · ${l.answer_name}` : ''}</span>
                  {l.answer_note && <span className="cloud-note">“{l.answer_note}”</span>}
                </div>
                <span className={`link-state ${state}`}>{t(`links.state.${state}`)}</span>
                {state === 'accepted' && parts.length > 0 && <button type="button" className="controls" onClick={() => onCreateOrder(parts)}>{t('history.createOrder')}</button>}
                {(state === 'sent' || state === 'seen') && (
                  <>
                    <button type="button" className="link" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>{t('links.show')}</button>
                    <button type="button" className="link" onClick={() => cancel(l.id)}>{t('links.cancel')}</button>
                  </>
                )}
              </div>
              {open === l.id && <CopyLink url={quoteUrl(l.token)} label={t('links.title')} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
