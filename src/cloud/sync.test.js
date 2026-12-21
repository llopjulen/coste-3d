/* Tests for cloud/sync.js: two devices and a server, in memory. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPlan, canonical, fingerprint, planSync } from './sync.js'

function world() {
  const server = new Map()
  const device = () => ({ quotes: [], base: {} })
  const sync = dev => {
    const plan = planSync({ local: dev.quotes, remote: [...server.values()], base: dev.base })
    for (const r of plan.push) server.set(r.id, { id: r.id, payload: JSON.parse(JSON.stringify(r.payload)), deleted_at: r.deleted_at })
    dev.quotes = applyPlan(dev.quotes, plan)
    dev.base = plan.base
    return plan
  }
  return { server, a: device(), b: device(), sync }
}
const q = (id, name = 'x') => ({ id, name })

test('the order of the keys does not matter; the values do', () => {
  assert.equal(canonical({ b: 1, a: { d: [1, undefined], c: undefined } }), canonical({ a: { d: [1, null] }, b: 1 }))
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }))
})

test('what one device saves reaches the other, and a second sync does nothing', () => {
  const { a, b, sync } = world()
  a.quotes = [q(1), q(2)]
  sync(a); sync(b)
  assert.deepEqual(b.quotes, a.quotes)
  const again = sync(a)
  assert.deepEqual([again.push, again.bring, again.drop], [[], [], []])
})

test('a deleted quote is deleted everywhere and does not come back', () => {
  const { a, b, sync } = world()
  a.quotes = [q(1), q(2)]
  sync(a); sync(b)
  a.quotes = [q(2)]
  sync(a); sync(b); sync(a); sync(b)
  assert.deepEqual(a.quotes, [q(2)])
  assert.deepEqual(b.quotes, [q(2)])
})

test('an edit travels; with two edits the last device to sync wins', () => {
  const { a, b, sync } = world()
  a.quotes = [q(1, 'old')]
  sync(a); sync(b)
  b.quotes = [q(1, 'from b')]
  sync(b); sync(a)
  assert.equal(a.quotes[0].name, 'from b')
  a.quotes = [q(1, 'A')]; b.quotes = [q(1, 'B')]
  sync(a); sync(b); sync(a)
  assert.equal(a.quotes[0].name, 'B')
})

test('editing beats deleting, whichever side it is', () => {
  const { a, b, sync } = world()
  a.quotes = [q(1), q(2)]
  sync(a); sync(b)
  a.quotes = [q(2)]; b.quotes = [q(1, 'edited'), q(2)]
  sync(b); sync(a)
  assert.equal(a.quotes.find(x => x.id === 1).name, 'edited')
  a.quotes = a.quotes.filter(x => x.id !== 2); b.quotes = [b.quotes[0], q(2, 'edited too')]
  sync(a); sync(b); sync(a)
  assert.equal(a.quotes.find(x => x.id === 2).name, 'edited too')
})

test('a new device with its own quotes keeps both lists', () => {
  const { a, b, sync } = world()
  a.quotes = [q(1)]; b.quotes = [q(5)]
  sync(a); sync(b); sync(a)
  assert.deepEqual(a.quotes.map(x => x.id), [1, 5])
  assert.deepEqual(b.quotes.map(x => x.id), [1, 5])
})

test('a quote saved while syncing is not lost', () => {
  const plan = planSync({ local: [q(1)], remote: [{ id: 2, payload: q(2), deleted_at: null }], base: {} })
  assert.deepEqual(applyPlan([q(1), q(3)], plan).map(x => x.id), [1, 2, 3])
})

test('broken data from outside is ignored, not deleted there', () => {
  const plan = planSync({ local: [], remote: [{ id: 2, payload: { bad: 1 }, deleted_at: null }], base: {}, clean: p => (p.id ? p : null) })
  assert.deepEqual([plan.push, plan.bring], [[], []])
})
