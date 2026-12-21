import { useRef, useState } from 'react'
import CopyLink from './CopyLink.jsx'
import { toCloudError } from './cloud/api.js'
import { quoteUrl } from './cloud/links.js'
import { useI18n } from './i18n/context.js'

const DAY = 86_400_000

/* "Send as a link" next to "Save as PDF": the client opens it without an
   account and accepts or declines (SharedQuote.jsx). The answer shows up in
   History (QuoteLinks.jsx). */
export default function ShareQuote({ cloud, sheet, quoteIds, disabled }) {
  const { t } = useI18n()
  const dialog = useRef(null)
  const [state, setState] = useState({ step: 'idle' })

  const create = async () => {
    dialog.current.showModal()
    setState({ step: 'busy' })
    try {
      // Without a validity date the link still ends, in 60 days: an offer
      // open for ever is a price you can be held to in two years.
      const expiresAt = sheet.validUntil ?? new Date(Date.now() + 60 * DAY).toISOString()
      const token = await cloud.api.createLink(cloud.workspace.id, { number: sheet.number, customer: sheet.client.slice(0, 80), payload: sheet, quoteIds, expiresAt })
      setState({ step: 'done', url: quoteUrl(token, sheet.lang) })
    } catch (err) {
      console.error(err)
      setState({ step: 'error', code: toCloudError(err).code })
    }
  }

  return (
    <>
      <button type="button" className="controls" onClick={create} disabled={disabled}>{t('share.button')}</button>
      <dialog ref={dialog} className="sheet share-sheet" aria-labelledby="share-title">
        <h2 id="share-title">{t('share.title')}</h2>
        {state.step === 'busy' && <p className="muted" role="status">{t('share.creating')}</p>}
        {state.step === 'done' && (
          <>
            <p>{t('share.ready')}</p>
            <CopyLink url={state.url} label={t('share.title')} />
            <p className="muted">{t('share.hint')}</p>
          </>
        )}
        {state.step === 'error' && <p className="import-error" role="alert">{t(`cloud.err.${state.code}`)}</p>}
        <div className="sheet-actions"><button type="button" className="controls" onClick={() => dialog.current.close()}>{t('cloud.close')}</button></div>
      </dialog>
    </>
  )
}
