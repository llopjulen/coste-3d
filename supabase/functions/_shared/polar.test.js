/* Tests for the payment webhook: npm test */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { subscriptionFrom, verifyWebhook } from './polar.js'

const raw = Buffer.from('una-clave-secreta-de-prueba-32by')
const secret = `whsec_${raw.toString('base64')}`
const body = '{"type":"subscription.active"}'
const now = 1_798_000_000_000
const timestamp = String(now / 1000)
const sign = (key, id = 'm1', b = body, ts = timestamp) => `v1,${createHmac('sha256', key).update(`${id}.${ts}.${b}`).digest('base64')}`
const check = over => verifyWebhook({ id: 'm1', timestamp, body, secret, now, signature: sign(raw), ...over })

test('a good signature passes, with the new and the old kind of secret', async () => {
  assert.equal(await check(), true)
  assert.equal(await check({ signature: sign(secret) }), true)
  assert.equal(await check({ signature: `v1,AAAA ${sign(raw)}` }), true, 'several signatures in the header')
})

test('anything touched is refused', async () => {
  assert.equal(await check({ body: body.replace('active', 'revoked') }), false)
  assert.equal(await check({ id: 'm2' }), false)
  assert.equal(await check({ signature: sign(Buffer.from('otra')) }), false)
  assert.equal(await check({ signature: '' }), false)
  assert.equal(await check({ secret: '' }), false)
})

test('an old or nonsense timestamp is refused, even well signed', async () => {
  const old = String(now / 1000 - 600)
  assert.equal(await check({ timestamp: old, signature: sign(raw, 'm1', body, old) }), false)
  assert.equal(await check({ timestamp: 'x', signature: sign(raw, 'm1', body, 'x') }), false)
})

const ws = 'a1000000-0000-4000-8000-000000000001'
const event = { type: 'subscription.updated', timestamp: '2026-12-21T10:00:00Z', data: { id: 's1', product_id: 'month', customer_id: 'c1', status: 'active', current_period_end: '2027-01-21T10:00:00Z', cancel_at_period_end: true, metadata: { workspace_id: ws } } }

test('a subscription event becomes the arguments of apply_subscription', () => {
  assert.deepEqual(subscriptionFrom(event, ['month', 'year']), {
    p_workspace_id: ws, p_customer: 'c1', p_subscription: 's1', p_status: 'active',
    p_period_end: '2027-01-21T10:00:00Z', p_cancel: true, p_event_at: '2026-12-21T10:00:00Z',
  })
  assert.equal(subscriptionFrom({ ...event, type: 'subscription.revoked' }, ['month']).p_status, 'canceled')
})

test('other products, other events and broken metadata are ignored', () => {
  assert.equal(subscriptionFrom(event, ['otro']), null)
  assert.equal(subscriptionFrom({ ...event, type: 'order.paid' }, ['month']), null)
  assert.equal(subscriptionFrom({ ...event, data: { ...event.data, metadata: {} } }, ['month']), null)
  assert.equal(subscriptionFrom({ ...event, data: { ...event.data, status: 'raro' } }, ['month']), null)
})
