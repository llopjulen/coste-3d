import { useEffect, useState } from 'react'
import Logo from './Logo.jsx'
import QuoteSheet from './QuoteSheet.jsx'
import { adapter } from './cloud/session.js'
import { toCloudError } from './cloud/api.js'
import { translatorFor } from './i18n/dicts.js'
import { fmtLongDay } from './i18n/format.js'
import { useI18n } from './i18n/context.js'

/* ==================================================================
   SHARED QUOTE — what a workshop's client sees when opening the link.
   No menu, no sign-up: the quote, and accept or decline. It's drawn
   instead of the whole app (main.jsx), in the language of the quote.
================================================================== */
export default function SharedQuote({ token }) {
  const ui = useI18n()
  const [cloud] = useState(adapter)
  const [quote, setQuote] = useState(cloud ? undefined : null) // undefined = loading, null = not there
  const [failed, setFailed] = useState(false)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [step, setStep] = useState('idle') // idle | busy | accepted | declined
  const [error, setError] = useState('')

  useEffect(() => {
    if (!cloud) return undefined
    let alive = true
    cloud.api().then(api => api.openQuote(token)).then(
      q => { if (alive) setQuote(q) },
      err => { console.error(err); if (alive) setFailed(true) },
    )
    return () => { alive = false }
  }, [cloud, token])

  // The client's language is the one the workshop chose for the sheet, not the browser's.
  const { t, locale } = quote ? translatorFor(quote.payload.lang) : ui

  const answer = async accept => {
    if (!name.trim()) { setError(t('shared.needName')); return }
    setError('')
    setStep('busy')
    try {
      setStep(await (await cloud.api()).answerQuote(token, accept, name, note))
    } catch (err) {
      setError(t(toCloudError(err).code === 'state' ? 'shared.closed' : 'cloud.err.network'))
      setStep('idle')
    }
  }

  if (failed) return <Message text={t('cloud.err.network')} />
  if (quote === undefined) return <Message text={t('account.loading')} />
  if (quote === null) return <Message text={t('shared.missing')} />

  const status = step === 'accepted' || step === 'declined' ? step : quote.status
  return (
    <div className="shared">
      <QuoteSheet sheet={quote.payload} />
      <section className="shared-answer no-print" aria-live="polite">
        {status === 'accepted' ? (
          <><h2>{t('shared.accepted')}</h2><p className="muted">{t('shared.acceptedHint', { name: quote.payload.business.name || t('shared.workshop') })}</p></>
        ) : status === 'declined' ? (
          <h2>{t('shared.declined')}</h2>
        ) : quote.expired ? (
          <><h2>{t('shared.expired')}</h2><p className="muted">{t('shared.expiredHint')}</p></>
        ) : (
          <form onSubmit={e => { e.preventDefault(); answer(true) }} noValidate>
            <h2>{t('shared.question')}</h2>
            <p className="muted">{t('shared.until', { date: fmtLongDay(locale, new Date(quote.expiresAt)) })}</p>
            <label htmlFor="shared-name">{t('shared.name')}</label>
            <input id="shared-name" className="text-input" autoComplete="name" maxLength={80} value={name} onChange={e => setName(e.target.value)} aria-invalid={error ? 'true' : undefined} />
            <label htmlFor="shared-note">{t('shared.note')}</label>
            <textarea id="shared-note" className="text-input" rows="2" maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
            {error && <p className="import-error" role="alert">{error}</p>}
            <div className="shared-actions">
              <button type="submit" className="controls primary" disabled={step === 'busy'}>{t('shared.accept')}</button>
              <button type="button" className="controls" disabled={step === 'busy'} onClick={() => answer(false)}>{t('shared.decline')}</button>
            </div>
          </form>
        )}
        <button type="button" className="link shared-print" onClick={() => window.print()}>{t('shared.pdf')}</button>
      </section>
    </div>
  )
}

function Message({ text }) {
  return <main className="shared shared-message"><Logo size={28} small /><p role="status">{text}</p></main>
}
