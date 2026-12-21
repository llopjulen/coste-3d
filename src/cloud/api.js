/* ==================================================================
   CLOUD API — everything the screens ask the backend, in one place.

   `db` is a supabase-js client. The screens never see it: they call these
   functions, so they can run on the fake one too (mockApi.js, ?cloud=mock)
   and nobody outside this folder knows it's Supabase.

   Who may do what is NOT decided here. The database does it (supabase/
   migrations/): this file can be edited in the browser, that one can't.
================================================================== */
import { CloudError } from './session.js'

// Postgres error code -> the code of a translated text (cloud.err.*).
const BY_CODE = {
  42501: 'denied', // no permission, no plan or not a member
  54000: 'limit', // no seats left, too many rows
  22023: 'invalid', // bad email, unknown code
  55000: 'state', // already answered, has other members…
}

export function toCloudError(error) {
  if (error instanceof CloudError) return error
  const message = String(error?.message ?? error)
  if (/plan required/.test(message)) return new CloudError('plan', message)
  if (/no seats left/.test(message)) return new CloudError('seats', message)
  if (/another email/.test(message)) return new CloudError('otherEmail', message)
  if (/subscription still active/.test(message)) return new CloudError('subscribed', message)
  if (/other members/.test(message)) return new CloudError('members', message)
  return new CloudError(BY_CODE[error?.code] ?? 'network', message)
}

// supabase-js answers { data, error } and never throws: here it does, so
// callers can't forget to look at `error`.
const must = async query => {
  const { data, error } = await query
  if (error) throw toCloudError(error)
  return data
}

const PAGE = 1000 // PostgREST hands out at most 1000 rows per request
/* Every row of a query, page by page. `build` makes the query again each time
   because a supabase-js query can only be awaited once. */
export async function allRows(build) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const page = await must(build().range(from, from + PAGE - 1))
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

export function createApi(db) {
  const rpc = (name, args) => must(db.rpc(name, args))
  /* An Edge Function. Its own error body says more than the generic one. */
  const invoke = async (name, body) => {
    const { data, error } = await db.functions.invoke(name, { body })
    if (!error) return data
    const detail = await error.context?.json?.().catch(() => null)
    throw toCloudError(detail?.code ? detail : { message: detail?.error ?? error.message })
  }

  return {
    db,

    /* ---- Workshop ---- */
    async workspaces() {
      const { data } = await db.auth.getUser()
      const rows = await must(db.from('memberships').select('role, workspaces(id, name)').eq('user_id', data.user?.id).order('created_at'))
      return rows.map(r => ({ id: r.workspaces.id, name: r.workspaces.name, role: r.role }))
    },
    createWorkspace: name => rpc('create_workspace', { p_name: name }),
    renameWorkspace: (ws, name) => must(db.from('workspaces').update({ name }).eq('id', ws)),
    status: ws => rpc('workspace_status', { p_workspace_id: ws }),

    /* ---- People ---- */
    members: ws => rpc('list_members', { p_workspace_id: ws }),
    invitations: ws => must(db.from('invitations').select('id, email, role, expires_at').eq('workspace_id', ws)
      .is('accepted_at', null).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('created_at')),
    /* By email if the function is deployed; otherwise only the link to copy. */
    async invite(ws, email, role, lang) {
      try {
        return await invoke('member-invite', { workspaceId: ws, email, role, lang })
      } catch (err) {
        if (err.code !== 'network') throw err
        return { token: await rpc('create_invitation', { p_workspace_id: ws, p_email: email, p_role: role }), emailed: false }
      }
    },
    revokeInvitation: id => rpc('revoke_invitation', { p_id: id }),
    acceptInvitation: token => rpc('accept_invitation', { p_token: token }),
    removeMember: (ws, user) => rpc('remove_member', { p_workspace_id: ws, p_user_id: user }),
    setRole: (ws, user, role) => rpc('set_member_role', { p_workspace_id: ws, p_user_id: user, p_role: role }),

    /* ---- Printers ---- */
    agents: ws => must(db.from('agents').select('id, name, last_seen_at').eq('workspace_id', ws).is('revoked_at', null).order('created_at')),
    confirmAgent: (ws, code) => rpc('agent_pair_confirm', { p_workspace_id: ws, p_user_code: code }),
    revokeAgent: id => rpc('revoke_agent', { p_id: id }),
    async fleet(ws) {
      const rows = await must(db.from('printers').select('id, name, brand, model, printer_status(status, updated_at)').eq('workspace_id', ws).order('name'))
      return rows.map(printerFromRow)
    },
    async jobs(ws) {
      const rows = await must(db.from('jobs').select('*, printers(name)').eq('workspace_id', ws).order('started_at', { ascending: false }).limit(500))
      return rows.map(jobFromRow)
    },
    /* Calls back whenever a printer of this workshop changes. Returns how to stop. */
    watchFleet(ws, callback) {
      const channel = db.channel(`fleet-${ws}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'printer_status', filter: `workspace_id=eq.${ws}` }, callback)
        .subscribe()
      return () => { db.removeChannel(channel) }
    },

    /* ---- Online quotes ---- */
    links: ws => must(db.from('quote_links').select('id, token, number, customer_name, quote_ids, status, answer_name, answer_note, viewed_at, answered_at, expires_at, created_at')
      .eq('workspace_id', ws).order('created_at', { ascending: false }).limit(100)),
    async createLink(ws, { number, customer, payload, quoteIds, expiresAt }) {
      const row = await must(db.from('quote_links').insert({
        workspace_id: ws, number, customer_name: customer, payload, quote_ids: quoteIds, expires_at: expiresAt,
      }).select('token').single())
      return row.token
    },
    cancelLink: id => rpc('cancel_quote_link', { p_id: id }),
    openQuote: token => rpc('open_quote', { p_token: token }),
    answerQuote: (token, accept, name, note) => rpc('answer_quote', { p_token: token, p_accept: accept, p_name: name, p_note: note }),

    /* ---- Sync ---- */
    quotes: ws => allRows(() => db.from('quotes').select('id, payload, deleted_at').eq('workspace_id', ws).order('id')),
    async pushQuotes(ws, rows) {
      // In batches: 200 quotes of a few kB each fit well in one request.
      for (let i = 0; i < rows.length; i += 200) {
        await must(db.from('quotes').upsert(rows.slice(i, i + 200).map(r => ({ workspace_id: ws, ...r }))))
      }
    },
    async business(ws) {
      return (await must(db.from('business').select('payload').eq('workspace_id', ws).maybeSingle()))?.payload ?? null
    },
    pushBusiness: (ws, payload) => must(db.from('business').upsert({ workspace_id: ws, payload })),

    /* ---- Money ---- */
    checkout: (ws, interval) => invoke('billing', { action: 'checkout', workspaceId: ws, interval }).then(r => r.url),
    portal: () => invoke('billing', { action: 'portal' }).then(r => r.url),
  }
}

// A printer that hasn't been heard of in this time is shown as offline: the
// agent talks at least once a minute, so three missed means it's off.
const STALE_MS = 3 * 60_000

/* A database row -> the same shape the local agent gives (printerView.js),
   so the same card draws both. */
export function printerFromRow(row, now = Date.now()) {
  const st = row.printer_status
  const fresh = st && now - Date.parse(st.updated_at) < STALE_MS
  return {
    id: row.id, name: row.name, brand: row.brand, model: row.model,
    connection: fresh ? st.status.connection ?? 'offline' : 'offline',
    state: fresh ? st.status.state ?? 'unknown' : 'unknown',
    job: st?.status.job ?? null, temps: st?.status.temps ?? null,
    error: fresh ? st.status.error ?? null : null, printMessage: st?.status.printMessage ?? null,
    updatedAt: st?.updated_at ?? null,
  }
}

export function jobFromRow(r) {
  return {
    id: r.job_id, printerId: r.printer_id, printerName: r.printers?.name ?? '', name: r.name,
    startedAt: r.started_at, startedApprox: r.started_approx, endedAt: r.ended_at, outcome: r.outcome,
    estimatedMinutes: r.estimated_minutes === null ? null : Number(r.estimated_minutes),
    realMinutes: r.real_minutes === null ? null : Number(r.real_minutes),
  }
}
