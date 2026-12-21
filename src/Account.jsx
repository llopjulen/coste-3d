import { useState } from 'react'
import Workspace from './Workspace.jsx'
import { CloudError, adapter, cloudMode, looksLikeEmail } from './cloud/session.js'
import { useI18n } from './i18n/context.js'

/* ==================================================================
   ACCOUNT — sign in with a link by email, see who you are, sign out,
   delete the account. Once inside, the workshop (Workspace.jsx).

   `account` is useCloud's answer (App keeps it, the other tabs need it
   too). Works the same with the mock (?cloud=mock) and with Supabase;
   App.jsx shows the tab only when cloudMode() isn't 'off'.

   Why a link by email and not a password: no password to store, to leak
   or to reset, and the person proves they own the address. It's what
   docs/NUBE.md chose.
================================================================== */
export default function Account({ account, sync, onGoToPlans }) {
  const { t } = useI18n()
  const cloud = adapter()
  const { session } = account // undefined = still asking
  const [email, setEmail] = useState('')
  const [step, setStep] = useState('form') // form | sending | sent
  const [sentTo, setSentTo] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const explain = err => {
    if (!(err instanceof CloudError)) console.error(err)
    const code = err instanceof CloudError ? err.code : 'network'
    // Two lists: the sign-in errors and the ones the database gives.
    for (const key of [`account.err.${code}`, `cloud.err.${code}`]) if (t(key) !== key) return t(key)
    return t('account.err.network')
  }

  const send = async e => {
    e.preventDefault()
    setError('')
    if (!looksLikeEmail(email)) { setError(t('account.err.email')); return }
    setStep('sending')
    try {
      await cloud.sendLink(email.trim())
      setSentTo(email.trim())
      setStep('sent')
    } catch (err) {
      setError(explain(err))
      setStep('form')
    }
  }

  const act = async (fn) => {
    setBusy(true)
    setError('')
    try { await fn(); setStep('form') } catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  const signOut = () => act(() => cloud.signOut())
  const remove = () => {
    if (!window.confirm(t('account.deleteConfirm'))) return
    act(() => cloud.deleteAccount())
  }

  if (!cloud) return null

  return (
    <main className="wrap account-page">
      <h1>{t('account.title')}</h1>
      {session === null && <p className="subtitle">{t('account.lead')}</p>}
      {cloudMode() === 'mock' && <p className="account-mock">{t('account.mock')}</p>}

      <section className="panel account-panel" aria-live="polite">
        {session === undefined ? (
          <p className="body muted">{t('account.loading')}</p>
        ) : session ? (
          <div className="body account-body">
            <p className="account-who">{t('account.signedInAs')} <strong>{session.email}</strong></p>
            <div className="account-actions">
              <button type="button" className="controls" disabled={busy} onClick={signOut}>{t('account.signOut')}</button>
              <button type="button" className="link danger-link" disabled={busy} onClick={remove}>{t('account.delete')}</button>
            </div>
          </div>
        ) : step === 'sent' ? (
          <div className="body account-body">
            <h2 className="account-h">{t('account.checkInbox')}</h2>
            <p>{t('account.sentTo', { email: sentTo })}</p>
            <p className="muted">{t('account.sentHint')}</p>
            <button type="button" className="link" onClick={() => setStep('form')}>{t('account.useOther')}</button>
          </div>
        ) : (
          <form className="body account-body" onSubmit={send} noValidate>
            <h2 className="account-h">{t('account.signIn')}</h2>
            <label htmlFor="account-email">{t('account.emailLabel')}</label>
            <div className="account-row">
              <input
                id="account-email"
                className="text-input"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder={t('account.emailPh')}
                value={email}
                onChange={e => setEmail(e.target.value)}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby="account-email-note"
              />
              <button type="submit" className="controls primary" disabled={step === 'sending'}>
                {step === 'sending' ? t('account.sending') : t('account.sendLink')}
              </button>
            </div>
            <p id="account-email-note" className="muted">{t('account.noPassword')}</p>
          </form>
        )}
        {error && <p className="body import-error" role="alert">{error}</p>}
      </section>

      {account.ready && <Workspace cloud={account} sync={sync} onGoToPlans={onGoToPlans} />}
      {session && !account.ready && <p className={account.failed ? 'import-error' : 'muted'} role="status">{t(account.failed ? 'cloud.err.network' : 'account.loading')}</p>}

      {!session && <p className="account-foot muted">{t('account.withoutAccount')}</p>}
    </main>
  )
}
