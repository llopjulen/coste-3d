/* ==================================================================
   POLAR — the pure part: checking a webhook's signature and turning an
   event into the arguments of apply_subscription. No network and no Deno
   here, so `npm test` runs it (polar.test.js).

   Signature (Standard Webhooks): HMAC-SHA256 of "id.timestamp.body",
   in base64, in the `webhook-signature` header as "v1,<base64>".

   The KEY depends on when the secret was made (Polar docs, 2026):
   - from 8 Sep 2026: the bytes behind the "whsec_" prefix, base64-decoded;
   - before: the text of the whole secret.
   Both are tried, as Polar's own SDK does.
================================================================== */

// An event older than this is refused: a captured request can't be replayed later.
export const TOLERANCE_S = 5 * 60

const utf8 = new TextEncoder()
const toBase64 = bytes => btoa(String.fromCharCode(...bytes))
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))

function keysOf(secret) {
  const keys = [utf8.encode(secret)]
  try { keys.push(fromBase64(secret.replace(/^whsec_/, ''))) } catch { /* not base64: only the old scheme applies */ }
  return keys.filter(k => k.length > 0)
}

// Compares every character always: stopping at the first difference would
// tell an attacker, by the time it takes, how much of the signature is right.
function sameText(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/* `body` must be the raw text received: parsing and printing it again
   could change a space and break the signature. */
export async function verifyWebhook({ id, timestamp, signature, body, secret, now = Date.now() }) {
  if (!id || !timestamp || !signature || !secret) return false
  const age = Math.abs(now / 1000 - Number(timestamp))
  if (!(age <= TOLERANCE_S)) return false // written this way so NaN is refused too
  const given = signature.split(' ').filter(s => s.startsWith('v1,')).map(s => s.slice(3))
  for (const raw of keysOf(secret)) {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const mac = await crypto.subtle.sign('HMAC', key, utf8.encode(`${id}.${timestamp}.${body}`))
    const expected = toBase64(new Uint8Array(mac))
    if (given.some(s => sameText(s, expected))) return true
  }
  return false
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = ['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired']

/* A subscription.* event -> what apply_subscription needs, or null if the
   event isn't about a workshop's plan. The workshop travels in the metadata
   we set when creating the checkout (billing/index.ts). `products`: only OUR
   plans count; anything else sold on the same Polar account is ignored. */
export function subscriptionFrom(event, products) {
  if (!event?.type?.startsWith('subscription.')) return null
  const s = event.data
  const workspace = s?.metadata?.workspace_id
  if (!UUID.test(workspace ?? '') || !STATUSES.includes(s.status)) return null
  if (!products.includes(s.product_id)) return null
  return {
    p_workspace_id: workspace,
    p_customer: s.customer_id ?? null,
    p_subscription: s.id,
    // "revoked" = access ends now, whatever the status says.
    p_status: event.type === 'subscription.revoked' ? 'canceled' : s.status,
    p_period_end: s.current_period_end ?? s.trial_end ?? null,
    p_cancel: s.cancel_at_period_end === true,
    p_event_at: event.timestamp ?? s.modified_at ?? s.created_at,
  }
}
