/* The owner pays, or opens the page with their invoices.
   Body: { action: 'checkout', workspaceId, interval: 'month' | 'year' } or { action: 'portal' }.
   Answers { url }. Secrets: POLAR_ACCESS_TOKEN, POLAR_PRODUCT_MONTH, POLAR_PRODUCT_YEAR;
   POLAR_API = https://sandbox-api.polar.sh while testing. */
import { env, json, rpc, serveUser } from '../_shared/http.ts'

const SITE = 'https://layercents.com'
const polar = (path: string, body: unknown) =>
  fetch(`${env('POLAR_API') || 'https://api.polar.sh'}/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('POLAR_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

serveUser(async (req, user, auth) => {
  const { action, workspaceId, interval } = await req.json()

  if (action === 'portal') {
    const res = await polar('customer-sessions/', { external_customer_id: user.id, return_url: `${SITE}/?view=account` })
    if (!res.ok) return json(req, 404, { error: 'no-customer' })
    return json(req, 200, { url: (await res.json()).customer_portal_url })
  }

  if (action !== 'checkout') return json(req, 400, { error: 'action' })
  // The database says if this person is the owner, with their own session.
  const owner = await rpc('has_role', { p_workspace_id: workspaceId, p_roles: ['owner'] }, auth)
  if (!owner.ok || (await owner.json()) !== true) return json(req, 403, { error: 'owner' })
  // Paying twice for the same workshop: send them to the portal instead.
  const status = await (await rpc('workspace_status', { p_workspace_id: workspaceId }, auth)).json()
  if (['active', 'trialing', 'past_due'].includes(status.status)) return json(req, 409, { error: 'already' })

  const res = await polar('checkouts/', {
    products: [interval === 'year' ? env('POLAR_PRODUCT_YEAR') : env('POLAR_PRODUCT_MONTH')],
    external_customer_id: user.id,
    customer_email: user.email,
    // Copied by Polar to the subscription: it is how the webhook knows the workshop.
    metadata: { workspace_id: workspaceId },
    success_url: `${SITE}/?view=account&paid=1`,
  })
  if (!res.ok) {
    console.error('polar', res.status, await res.text())
    return json(req, 502, { error: 'polar' })
  }
  return json(req, 200, { url: (await res.json()).url })
})
