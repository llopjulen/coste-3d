/* ==================================================================
   LIVE ADAPTER — the session contract (session.js) on Supabase.

   It exists only if this build was made with VITE_CLOUD=on (and the URL
   and anon key) in .env.local. Without that nothing here is loaded and the
   site is the free calculator, as always: finishing the backend and
   turning it on are two separate decisions.

   supabase-js is about 50 kB compressed, so it's downloaded only when it's
   needed: a saved session, a sign-in link just opened, a shared quote, or
   someone opening "Account". A visitor of the calculator never pays for it.
================================================================== */
import { CloudError, registerCloudAdapter } from './session.js'
import { createApi } from './api.js'

const URL_ = import.meta.env?.VITE_SUPABASE_URL
const KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY
export const configured = import.meta.env?.VITE_CLOUD === 'on' && Boolean(URL_ && KEY)

const STORAGE_KEY = 'layercents-session'
let ready = null
/* One client for the whole app, made the first time somebody asks. */
export function client() {
  ready ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(URL_, KEY, {
    // PKCE: the sign-in link carries a one-use code that only works in the
    // browser that asked for it, so a leaked link doesn't open the account.
    auth: { flowType: 'pkce', storageKey: STORAGE_KEY },
  }))
  return ready
}
export const api = async () => createApi(await client())

/* Is there any reason to load supabase-js now? */
function hasSession() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null || new URLSearchParams(window.location.search).has('code')
  } catch {
    return false
  }
}

const shape = session => (session ? { email: session.user.email, id: session.user.id } : null)
const authError = error => new CloudError(error.status === 429 ? 'rate' : /email/i.test(error.message) ? 'email' : 'network', error.message)

const adapter = {
  async getSession() {
    if (!hasSession()) return null
    const { data } = await (await client()).auth.getSession()
    // The link's ?code= is used up: out of the address bar (and of Back).
    const p = new URLSearchParams(window.location.search)
    if (p.has('code')) {
      p.delete('code')
      window.history.replaceState(null, '', `${window.location.pathname}${p.size ? `?${p}` : ''}${window.location.hash}`)
    }
    return shape(data.session)
  },
  onChange(callback) {
    let stop = () => {}
    let cancelled = false
    if (hasSession()) client().then(c => {
      if (cancelled) return
      const { data } = c.auth.onAuthStateChange((_event, session) => callback(shape(session)))
      stop = () => data.subscription.unsubscribe()
    })
    return () => { cancelled = true; stop() }
  },
  async sendLink(email) {
    const { error } = await (await client()).auth.signInWithOtp({
      email, options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}?view=account` },
    })
    if (error) throw authError(error)
  },
  async signOut() {
    const { error } = await (await client()).auth.signOut()
    if (error) throw authError(error)
  },
  async deleteAccount() {
    const c = await client()
    const { error } = await c.functions.invoke('account-delete', { body: {} })
    if (error) {
      const detail = await error.context?.json?.().catch(() => null)
      const { toCloudError } = await import('./api.js')
      throw toCloudError({ message: detail?.error ?? error.message })
    }
    await c.auth.signOut({ scope: 'local' }) // the account is gone: just forget the session here
  },
  api,
}

export function installLive() {
  if (configured) registerCloudAdapter(adapter)
}
