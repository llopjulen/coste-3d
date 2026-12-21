import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KEYS, sanitizeBusiness, sanitizeQuote } from '../backup.js'
import { createLocalStore } from '../ordersStore.js'
import { adapter } from './session.js'
import { toCloudError } from './api.js'
import { createCloudStore } from './ordersCloud.js'
import { applyPlan, fingerprint, planSync } from './sync.js'

/* ==================================================================
   useCloud — who is signed in, in which workshop, with which role and plan.
   useCloudSync — keeps quotes, business details and orders in step.

   Both live in App: the tabs, the customer quote and the orders need them.
   Without a backend (cloudMode() 'off') they do nothing at all.
================================================================== */

const read = key => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }
const write = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch { /* full or blocked: it's asked again next time */ }
}

/* layercents.com/#invite=<token>: kept until the person has signed in (the
   email link may open another tab). After the '#', so it is never sent to
   any server or written in its logs. Called once, from main.jsx. */
export function consumeInvite(location = window.location, history = window.history) {
  const token = /^#invite=([0-9a-f]{64})$/.exec(location.hash)?.[1]
  if (!token) return false
  write(KEYS.cloudInvite, token)
  history.replaceState(null, '', `${location.pathname}?view=account`)
  return true
}

// One creation at a time per person: React's StrictMode runs effects twice in
// development, and that would make two workshops.
let creating = null

export function useCloud(defaultName) {
  const [cloud] = useState(adapter)
  const [session, setSession] = useState(cloud ? undefined : null) // undefined = still asking
  const [data, setData] = useState({ api: null, workspaces: [], active: null, status: null })
  const [notice, setNotice] = useState(null) // { ok } or { error } after accepting an invitation
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!cloud) return undefined
    let alive = true
    let stop = () => {}
    cloud.getSession().catch(() => null).then(s => {
      if (!alive) return
      setSession(s)
      stop = cloud.onChange(next => { if (alive) setSession(next) })
    })
    return () => { alive = false; stop() }
  }, [cloud])

  // The id and not the object: Supabase sends a new object every time it
  // renews the token (once an hour), and that must not reload everything.
  const userId = session?.id ?? session?.email ?? null
  const nameRef = useRef(defaultName)
  const load = useCallback(async preferred => {
    const api = await cloud.api()
    const invite = read(KEYS.cloudInvite)
    let joined = null
    if (invite) {
      write(KEYS.cloudInvite, null)
      try { joined = await api.acceptInvitation(invite); setNotice({ ok: true }) } catch (err) { setNotice({ error: toCloudError(err).code }) }
    }
    let workspaces = await api.workspaces()
    if (workspaces.length === 0) {
      creating ??= api.createWorkspace(nameRef.current).finally(() => { creating = null })
      await creating
      workspaces = await api.workspaces()
    }
    const wanted = joined ?? preferred ?? read(KEYS.cloudSync)?.workspaceId
    const active = workspaces.find(w => w.id === wanted) ?? workspaces[0]
    const status = await api.status(active.id)
    setData({ api, workspaces, active, status })
    setFailed(false)
  }, [cloud])

  const reload = useCallback(preferred => load(preferred).catch(err => { console.error(err); setFailed(true) }), [load])
  useEffect(() => {
    if (!cloud || !userId) return
    reload()
  }, [cloud, userId, reload])

  const ready = Boolean(cloud && userId && data.api)
  return useMemo(() => ({
    on: Boolean(cloud),
    session: cloud ? session : null,
    ready,
    failed,
    api: ready ? data.api : null,
    workspaces: ready ? data.workspaces : [],
    workspace: ready ? data.active : null,
    role: ready ? data.active.role : null,
    // Sees money: the owner and the manager.
    finance: ready && data.active.role !== 'operator',
    status: ready ? data.status : null,
    hasPlan: ready && data.status?.hasPlan === true,
    notice,
    reload,
  }), [cloud, session, ready, failed, data, notice, reload])
}

const localStore = createLocalStore()
/* Orders changed on this device while the plan was off, or null. */
const catchUp = {
  pending: async () => (read(KEYS.cloudSync)?.paused ? localStore.load() : null),
  done: () => { const { paused: _paused, ...rest } = read(KEYS.cloudSync) ?? {}; write(KEYS.cloudSync, rest) },
}

/* Turned on by hand, per device: signing in on a shared computer must not
   mix its quotes into the workshop by itself. */
export function useCloudSync(cloud, quotes, setQuotes) {
  const { api, workspace, finance, hasPlan } = cloud
  const [saved, setSaved] = useState(() => read(KEYS.cloudSync))
  const [state, setState] = useState({ step: 'idle', at: null })
  const on = Boolean(workspace && finance && saved?.workspaceId === workspace.id)
  const active = on && hasPlan

  const quotesRef = useRef(quotes)
  useEffect(() => { quotesRef.current = quotes }, [quotes])
  const running = useRef(null)

  const store = useMemo(
    () => (active ? createCloudStore({ db: api.db, workspaceId: workspace.id, catchUp }) : null),
    [active, api, workspace],
  )

  const syncOnce = useCallback(async () => {
    const memory = read(KEYS.cloudSync)
    if (memory?.workspaceId !== workspace.id) return
    const plan = planSync({ local: quotesRef.current, remote: await api.quotes(workspace.id), base: memory.quotes ?? {}, clean: sanitizeQuote })
    if (plan.push.length) await api.pushQuotes(workspace.id, plan.push)
    setQuotes(current => applyPlan(current, plan))

    // Business details: one object, the same three-way rule.
    const mine = sanitizeBusiness(read(KEYS.business))
    const theirs = sanitizeBusiness(await api.business(workspace.id))
    const mineF = mine && fingerprint(mine), theirsF = theirs && fingerprint(theirs)
    let business = mineF
    if (mineF !== theirsF) {
      if (theirs && (!mine || mineF === memory.business)) { write(KEYS.business, theirs); business = theirsF }
      else if (mine) await api.pushBusiness(workspace.id, mine)
    }
    // Written last: if anything above failed, the base stays old and the next
    // sync works it out again.
    write(KEYS.cloudSync, { workspaceId: workspace.id, quotes: plan.base, business })
  }, [api, workspace, setQuotes])

  /* One at a time; a call during another waits for it and runs after. */
  const sync = useCallback(async () => {
    const before = running.current
    const mine = (async () => {
      await before
      setState(s => ({ ...s, step: 'syncing' }))
      try {
        await syncOnce()
        setState({ step: 'done', at: new Date() })
      } catch (err) {
        console.error(err)
        setState(s => ({ ...s, step: 'error' }))
      }
    })()
    running.current = mine
    await mine
  }, [syncOnce])

  // After a change, two seconds later: typing a name is one send, not ten.
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(sync, 2000)
    return () => clearTimeout(timer)
  }, [active, quotes, sync])
  // Back to this tab after using another device.
  useEffect(() => {
    if (!active) return undefined
    const back = () => { if (document.visibilityState === 'visible') sync() }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [active, sync])

  /* First time on this device: send what it has, orders included. */
  const enable = useCallback(async () => {
    const local = await localStore.load()
    setState({ step: 'syncing', at: null })
    try {
      await createCloudStore({ db: api.db, workspaceId: workspace.id }).pushLocal(local)
    } catch (err) {
      console.error(err)
      setState({ step: 'error', at: null })
      return
    }
    const fresh = { workspaceId: workspace.id, quotes: {}, business: null }
    write(KEYS.cloudSync, fresh)
    setSaved(fresh)
  }, [api, workspace])
  const disable = useCallback(() => { write(KEYS.cloudSync, null); setSaved(null); setState({ step: 'idle', at: null }) }, [])

  /* While there is no plan the device goes on by itself with the local store.
     The note makes the store send what changed meanwhile, before its first
     read, when the plan is back (createCloudStore, `catchUp`). */
  useEffect(() => {
    if (on && !hasPlan) write(KEYS.cloudSync, { ...read(KEYS.cloudSync), paused: true })
  }, [on, hasPlan])

  return { on, active, state, sync, enable, disable, store }
}
