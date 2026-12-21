/* Tests for cloud/ordersCloud.js. The database rules are tested in
   supabase/tests; here, what this file does when things go wrong. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCloudStore, ordersFromRows } from './ordersCloud.js'
import { createOrder } from '../orders.js'

const storage = init => { const m = new Map(Object.entries(init)); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }
/* A supabase-js look-alike whose every query fails, or answers `rows`. */
function fakeDb({ down = false, rows = {} } = {}) {
  const calls = []
  const answer = data => (down ? { data: null, error: { message: 'Failed to fetch' } } : { data, error: null })
  const query = name => {
    const q = { select: () => q, eq: () => q, order: () => q, range: () => q, then: (ok, no) => Promise.resolve(answer(rows[name] ?? [])).then(ok, no) }
    return q
  }
  return { calls, from: query, rpc: async (name, args) => { calls.push([name, args]); return answer(name === 'next_order_number' ? 9 : null) } }
}
const quiet = async work => { const e = console.error; console.error = () => {}; try { return await work() } finally { console.error = e } }

test('without a connection it shows the last copy, but sending what is here fails out loud', async () => {
  const order = createOrder({ number: 1 })
  const store = createCloudStore({ db: fakeDb({ down: true }), workspaceId: 'w', storage: storage({ orders: JSON.stringify([order]) }) })
  assert.equal((await quiet(() => store.load())).orders.length, 1)
  // If this passed, turning sync on offline would think the orders are safe.
  await assert.rejects(store.pushLocal({ orders: [order], customers: [] }))
  await assert.rejects(store.saveOrder(order), { name: 'StoreError' })
})

test('orders edited while the plan was off are sent before the first read', async () => {
  const db = fakeDb(), order = createOrder({ number: 1 })
  let done = false
  const store = createCloudStore({ db, workspaceId: 'w', storage: storage({}), catchUp: { pending: async () => (done ? null : { orders: [order], customers: [] }), done: () => { done = true } } })
  await store.load()
  assert.equal(done, true)
  assert.deepEqual(db.calls.map(c => c[0]), ['save_order'])
})

test('if that sending fails, the local orders stay on screen and it is tried again', async () => {
  const order = createOrder({ number: 1 })
  let done = false
  const store = createCloudStore({ db: fakeDb({ down: true }), workspaceId: 'w', storage: storage({}), catchUp: { pending: async () => ({ orders: [order], customers: [] }), done: () => { done = true } } })
  assert.equal((await quiet(() => store.load())).orders[0].id, order.id)
  assert.equal(done, false)
})

test('an operator gets no money: prices are missing and become 0, never NaN', () => {
  const [o] = ordersFromRows({
    orders: [{ id: 'o', number: 1, customer_id: null, customer_name: 'Ana', status: 'pending', due_at: null, delivered_at: null, notes: '', created_at: '2026-12-01', updated_at: '2026-12-01' }],
    lines: [{ id: 'l2', order_id: 'o', position: 1, name: 'B', qty: 1, hours: null, quote_id: null }, { id: 'l1', order_id: 'o', position: 0, name: 'A', qty: 2, hours: 1.5, quote_id: null }],
    prices: [], finance: [], payments: [], events: [],
  })
  assert.deepEqual(o.lines.map(l => [l.name, l.unitPrice]), [['A', 0], ['B', 0]])
  assert.equal(o.shipping, 0)
})
