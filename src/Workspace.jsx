import { useCallback, useEffect, useState } from 'react'
import CopyLink from './CopyLink.jsx'
import { AGENT_CMD } from './agent.js'
import { toCloudError } from './cloud/api.js'
import { inviteUrl } from './cloud/links.js'
import { looksLikeEmail } from './cloud/session.js'
import { useI18n } from './i18n/context.js'
import { fmtDateTime, fmtLongDay } from './i18n/format.js'

/* ==================================================================
   WORKSPACE — the signed-in half of the Account screen: the plan, this
   device's sync, the people and the computers linked to printers.

   What each role sees follows docs/TALLER.md; the database enforces it.
================================================================== */
export default function Workspace({ cloud, sync, onGoToPlans }) {
  const { t, lang, locale } = useI18n()
  const { api, workspace, role, status, finance, hasPlan, reload } = cloud
  const owner = role === 'owner'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  /* Runs a change, shows its error in words and reads everything again. */
  const act = useCallback(async work => {
    setBusy(true)
    setError('')
    try { return await work() } catch (err) {
      console.error(err)
      setError(t(`cloud.err.${toCloudError(err).code}`))
      return undefined
    } finally { setBusy(false) }
  }, [t])

  const rename = () => {
    const name = window.prompt(t('ws.renamePrompt'), workspace.name)?.trim()
    if (name && name !== workspace.name) act(() => api.renameWorkspace(workspace.id, name.slice(0, 80)).then(() => reload(workspace.id)))
  }
  const portal = () => act(async () => { window.location.assign(await api.portal()) })

  const day = iso => fmtLongDay(locale, new Date(iso))
  const paying = ['active', 'trialing', 'past_due'].includes(status.status)
  const planText = paying && status.cancelAtPeriodEnd ? t('ws.plan.ending', { date: day(status.periodEnd) })
    : status.status === 'past_due' ? t('ws.plan.pastDue')
      : paying ? (status.periodEnd ? t('ws.plan.active', { date: day(status.periodEnd) }) : t('ws.plan.on'))
        : hasPlan && status.trialEndsAt ? t('ws.plan.trial', { date: day(status.trialEndsAt) })
          : t('ws.plan.none')

  return (
    <>
      {error && <p className="import-error" role="alert">{error}</p>}
      {cloud.notice && <p className={cloud.notice.ok ? 'cloud-notice' : 'import-error'} role="status">{cloud.notice.ok ? t('ws.joined', { name: workspace.name }) : t(`cloud.err.${cloud.notice.error}`)}</p>}

      <section className="panel" aria-labelledby="ws-title">
        <h2 id="ws-title">{t('ws.title')}</h2>
        <ul className="cloud-list">
          <li className="cloud-row">
            <strong className="cloud-main">{workspace.name}</strong>
            <span className="muted">{t(`role.${role}`)}</span>
            {owner && <button type="button" className="link" disabled={busy} onClick={rename}>{t('ws.rename')}</button>}
          </li>
          {cloud.workspaces.length > 1 && (
            <li className="cloud-row">
              <label className="cloud-main" htmlFor="ws-pick">{t('ws.switch')}</label>
              <select id="ws-pick" className="preset-select" value={workspace.id} onChange={e => reload(e.target.value)}>
                {cloud.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </li>
          )}
          {finance && (
            <li className="cloud-row">
              <span className="cloud-main">{planText}</span>
              {owner && (paying
                ? <button type="button" className="controls" disabled={busy} onClick={portal}>{t('ws.plan.manage')}</button>
                : <button type="button" className="controls primary" onClick={onGoToPlans}>{t('ws.plan.see')}</button>)}
            </li>
          )}
        </ul>
      </section>

      {finance && <SyncPanel sync={sync} hasPlan={hasPlan} />}
      <People cloud={cloud} owner={owner} act={act} busy={busy} lang={lang} />
      {finance && <Agents cloud={cloud} act={act} busy={busy} locale={locale} />}
    </>
  )
}

function SyncPanel({ sync, hasPlan }) {
  const { t, locale } = useI18n()
  const { step, at } = sync.state
  const line = !hasPlan ? t('sync.noPlan')
    : step === 'syncing' ? t('sync.running')
      : step === 'error' ? t('sync.error')
        : !sync.on ? t('sync.off')
          : at ? t('sync.done', { date: fmtDateTime(locale, at) }) : t('sync.on')
  return (
    <section className="panel" aria-labelledby="sync-title">
      <h2 id="sync-title">{t('sync.title')}</h2>
      <div className="cloud-row">
        <span className="cloud-main" role="status">{line}</span>
        {hasPlan && !sync.on && <button type="button" className="controls" disabled={step === 'syncing'} onClick={sync.enable}>{t('sync.enable')}</button>}
        {sync.active && <button type="button" className="link" disabled={step === 'syncing'} onClick={sync.sync}>{t('sync.now')}</button>}
        {sync.on && <button type="button" className="link" onClick={sync.disable}>{t('sync.disable')}</button>}
      </div>
    </section>
  )
}

function People({ cloud, owner, act, busy, lang }) {
  const { t } = useI18n()
  const { api, workspace, session } = cloud
  const [people, setPeople] = useState([])
  const [pending, setPending] = useState([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('operator')
  const [link, setLink] = useState(null)

  const load = useCallback(async () => {
    setPeople(await api.members(workspace.id))
    if (owner) setPending(await api.invitations(workspace.id))
  }, [api, workspace, owner])
  useEffect(() => { load().catch(console.error) }, [load])

  const change = work => act(async () => { await work(); await load() })
  const invite = async e => {
    e.preventDefault()
    if (!looksLikeEmail(email)) return
    const made = await act(() => api.invite(workspace.id, email.trim(), role, lang))
    if (!made) return
    setLink({ email: email.trim(), url: inviteUrl(made.token, lang), emailed: made.emailed })
    setEmail('')
    load().catch(console.error)
  }

  return (
    <section className="panel" aria-labelledby="people-title">
      <h2 id="people-title">{t('people.title')}</h2>
      <ul className="cloud-list">
        {people.map(p => (
          <li className="cloud-row" key={p.user_id}>
            <span className="cloud-main">{p.email}</span>
            {owner && p.role !== 'owner' ? (
              <>
                <select className="preset-select" aria-label={t('people.roleOf', { email: p.email })} value={p.role} disabled={busy} onChange={e => change(() => api.setRole(workspace.id, p.user_id, e.target.value))}>
                  <option value="manager">{t('role.manager')}</option>
                  <option value="operator">{t('role.operator')}</option>
                </select>
                <button type="button" className="link" disabled={busy} onClick={() => window.confirm(t('people.removeConfirm', { email: p.email })) && change(() => api.removeMember(workspace.id, p.user_id))}>{t('people.remove')}</button>
              </>
            ) : <span className="muted">{t(`role.${p.role}`)}{p.email === session.email ? ` · ${t('people.you')}` : ''}</span>}
          </li>
        ))}
        {pending.map(i => (
          <li className="cloud-row" key={i.id}>
            <span className="cloud-main muted">{i.email}</span>
            <span className="muted">{t('people.invited')}</span>
            <button type="button" className="link" disabled={busy} onClick={() => change(() => api.revokeInvitation(i.id))}>{t('links.cancel')}</button>
          </li>
        ))}
      </ul>
      {owner && (
        <form className="cloud-form" onSubmit={invite} noValidate>
          <input className="text-input" type="email" inputMode="email" autoComplete="off" aria-label={t('people.email')} placeholder={t('people.email')} value={email} onChange={e => setEmail(e.target.value)} />
          <select className="preset-select" aria-label={t('people.role')} value={role} onChange={e => setRole(e.target.value)}>
            <option value="operator">{t('role.operator')}</option>
            <option value="manager">{t('role.manager')}</option>
          </select>
          <button type="submit" className="controls" disabled={busy || !looksLikeEmail(email)}>{t('people.invite')}</button>
        </form>
      )}
      {owner && <p className="cloud-hint">{t(role === 'operator' ? 'people.operatorHint' : 'people.managerHint')}</p>}
      {link && (
        <div className="cloud-form cloud-stack">
          <p>{t(link.emailed ? 'people.emailed' : 'people.sendLink', { email: link.email })}</p>
          <CopyLink url={link.url} label={t('people.invite')} />
        </div>
      )}
    </section>
  )
}

function Agents({ cloud, act, busy, locale }) {
  const { t, tr } = useI18n()
  const { api, workspace } = cloud
  const [agents, setAgents] = useState([])
  const [code, setCode] = useState('')

  const load = useCallback(async () => setAgents(await api.agents(workspace.id)), [api, workspace])
  useEffect(() => { load().catch(console.error) }, [load])

  const link = async e => {
    e.preventDefault()
    // Typed by hand from another screen: spaces and a missing dash are forgiven.
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const done = await act(() => api.confirmAgent(workspace.id, `${clean.slice(0, 4)}-${clean.slice(4)}`))
    if (done === undefined) return
    setCode('')
    // The agent asks every few seconds: give it time to appear in the list.
    setTimeout(() => load().catch(console.error), 6000)
  }

  return (
    <section className="panel" aria-labelledby="agents-title">
      <h2 id="agents-title">{t('agents.title')}</h2>
      <ul className="cloud-list">
        {agents.map(a => (
          <li className="cloud-row" key={a.id}>
            <span className="cloud-main">{a.name}</span>
            <span className="muted">{a.last_seen_at ? fmtDateTime(locale, new Date(a.last_seen_at)) : t('agents.never')}</span>
            <button type="button" className="link" disabled={busy} onClick={() => window.confirm(t('agents.unlinkConfirm', { name: a.name })) && act(async () => { await api.revokeAgent(a.id); await load() })}>{t('agents.unlink')}</button>
          </li>
        ))}
      </ul>
      <form className="cloud-form" onSubmit={link}>
        <input className="text-input" autoComplete="off" autoCapitalize="characters" spellCheck="false" aria-label={t('agents.code')} placeholder="K7QX-M2PD" value={code} onChange={e => setCode(e.target.value)} />
        <button type="submit" className="controls" disabled={busy || code.replace(/[^a-z0-9]/gi, '').length !== 8}>{t('agents.link')}</button>
      </form>
      <p className="cloud-hint">{tr('agents.hint', {}, { cmd: <code>{AGENT_CMD} link</code> })}</p>
    </section>
  )
}
