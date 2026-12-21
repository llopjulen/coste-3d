/* The automatic emails (what they say: _shared/mails.js). Two callers, both
   of them our own project, and both send the header `x-notify-secret`:
   - a Database Webhook on quote_links: the client answered a quote;
   - a daily cron with { "type": "trials" }: trials with three days left.
   Deployed with --no-verify-jwt: the secret is the lock, so without
   NOTIFY_SECRET set it refuses everything.
   Secrets: NOTIFY_SECRET, RESEND_API_KEY, MAIL_FROM. */
import { env } from '../_shared/http.ts'
import { justAnswered, quoteAnswered, trialEnding, trialWindow } from '../_shared/mails.js'
declare const Deno: { serve(h: (r: Request) => Promise<Response> | Response): void }

const admin = (path: string) => {
  const key = env('SUPABASE_SERVICE_ROLE_KEY')
  return fetch(`${env('SUPABASE_URL')}${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
}

/* The email of an account. Auth keeps it; our tables only have the id. */
async function emailOf(userId: string): Promise<string | null> {
  const res = await admin(`/auth/v1/admin/users/${encodeURIComponent(userId)}`)
  return res.ok ? (await res.json()).email ?? null : null
}

async function send(to: string | null, mail: { subject: string; text: string }) {
  if (!to || !env('RESEND_API_KEY')) return
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to: [to], subject: mail.subject, text: mail.text }),
  })
  if (!res.ok) console.error('resend', res.status, await res.text())
}

/* Same time whatever the first wrong letter is, so guessing gives no hints. */
function same(a: string, b: string) {
  if (!b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

Deno.serve(async req => {
  if (req.method !== 'POST' || !same(req.headers.get('x-notify-secret') ?? '', env('NOTIFY_SECRET'))) return new Response('no', { status: 401 })
  const event = await req.json()

  if (justAnswered(event)) {
    // To whoever made the quote; if they are gone, to the owner of the workshop.
    let userId = event.record.created_by
    if (!userId) {
      const ws = await admin(`/rest/v1/workspaces?id=eq.${encodeURIComponent(event.record.workspace_id)}&select=owner_id`)
      userId = (await ws.json())[0]?.owner_id
    }
    if (userId) await send(await emailOf(userId), quoteAnswered(event.record))
  }

  if (event?.type === 'trials') {
    const { from, to } = trialWindow()
    const rows = await (await admin(`/rest/v1/trials?started_at=gte.${encodeURIComponent(from)}&started_at=lt.${encodeURIComponent(to)}&select=owner_id`)).json()
    for (const { owner_id } of rows) {
      // Whoever already pays doesn't need the reminder.
      const paid = await (await admin(`/rest/v1/subscriptions?select=status,workspaces!inner(owner_id)&workspaces.owner_id=eq.${owner_id}&status=in.(active,trialing)`)).json()
      if (Array.isArray(paid) && paid.length) continue
      // We don't keep anyone's language, and most people come from English forums.
      await send(await emailOf(owner_id), trialEnding('en'))
    }
  }
  return new Response('ok')
})
