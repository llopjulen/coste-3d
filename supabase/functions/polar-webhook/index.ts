/* POLAR -> our database. Polar calls this when a subscription changes.
   Deploy with --no-verify-jwt: Polar has no session; the signature is the proof.
   Secrets: POLAR_WEBHOOK_SECRET, POLAR_PRODUCT_MONTH, POLAR_PRODUCT_YEAR. */
import { subscriptionFrom, verifyWebhook } from '../_shared/polar.js'
import { env, json, rpc } from '../_shared/http.ts'
declare const Deno: { serve(h: (r: Request) => Promise<Response> | Response): void }

Deno.serve(async req => {
  if (req.method !== 'POST') return json(req, 405, { error: 'method' })
  const body = await req.text() // raw, before parsing: the signature covers these exact bytes
  const h = (k: string) => req.headers.get(k) ?? ''
  const ok = await verifyWebhook({ id: h('webhook-id'), timestamp: h('webhook-timestamp'), signature: h('webhook-signature'), body, secret: env('POLAR_WEBHOOK_SECRET') })
  if (!ok) return json(req, 401, { error: 'signature' })

  const args = subscriptionFrom(JSON.parse(body), [env('POLAR_PRODUCT_MONTH'), env('POLAR_PRODUCT_YEAR')].filter(Boolean))
  // Not ours: 202, so Polar doesn't retry it (10 failures switch the webhook off).
  if (!args) return json(req, 202, { ignored: true })
  const res = await rpc('apply_subscription', args)
  if (!res.ok) {
    console.error('apply_subscription', res.status, await res.text())
    return json(req, 500, { error: 'database' }) // Polar will try again
  }
  return json(req, 202, { ok: true })
})
