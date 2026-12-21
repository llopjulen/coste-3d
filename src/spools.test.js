import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyRestore, buildBackup, parseBackup, readSettings, sanitizeQuote } from './backup.js'
import { createOrder, lineFromQuote, sanitizeOrder, setStatus } from './orders.js'
import { available, committed, createSpool, filamentsOf, mergeSpools, reconcile, remaining, reserved, runsOutBefore, sanitizeSpool, weighMovement } from './spools.js'
import { createLocalSpoolsStore } from './spoolsStore.js'

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) } }
const spool = (over = {}) => createSpool({ code: 1, material: 'PLA', color: 'Negro', netWeight: 1000, tareWeight: 250, price: 20, ...over })
const quote = (s, over = {}) => ({ id: 1, name: 'Llavero', price: 5, cost: 1, inputs: { partGrams: 40, purgeGrams: 5, failRate: 10, hours: 1, spoolId: s.id, extraFilaments: [], ...over } })
const order = (s, qty, over = {}) => createOrder({ number: 1, lines: [lineFromQuote(quote(s), qty)], ...over })

test('the grams of a line include purge and failed prints', () => {
  const s = spool()
  assert.deepEqual(filamentsOf(quote(s).inputs), [{ spoolId: s.id, label: '', grams: 50 }])
  assert.deepEqual(filamentsOf({ partGrams: 10, failRate: 0 }), [{ spoolId: null, label: '', grams: 10 }], 'an old quote has no spool')
  assert.equal(filamentsOf({ partGrams: 10, failRate: 0, extraFilaments: [{ grams: 3, spoolId: 'x', label: 'Red' }] })[1].spoolId, 'x')
  assert.equal(order(s, 2).lines[0].filaments[0].grams, 50, 'and they survive the validation of the order')
})

test('pending commits, printing reserves, ready discounts, going back gives it back', () => {
  const s = spool()
  let o = order(s, 4)
  let moves = []
  const step = status => { o = setStatus(o, status); moves = [...moves, ...reconcile([o], [s], moves)] }
  assert.deepEqual([committed(s.id, [o]), reserved(s.id, [o]), available(s, moves, [o])], [200, 0, 800])
  step('printing')
  assert.deepEqual([committed(s.id, [o]), reserved(s.id, [o]), remaining(s, moves), moves.length], [0, 200, 1000, 0])
  step('ready')
  assert.deepEqual([remaining(s, moves), available(s, moves, [o])], [800, 800])
  step('delivered')
  assert.equal(moves.length, 1, 'delivered uses nothing more')
  step('cancelled')
  assert.equal(remaining(s, moves), 1000)
  step('ready')
  assert.equal(remaining(s, moves), 800)
})

test('reconcile twice adds nothing; an edited line only the difference; a deleted order keeps its use', () => {
  const s = spool()
  let o = setStatus(order(s, 4), 'ready')
  let moves = reconcile([o], [s], [])
  assert.deepEqual(reconcile([o], [s], moves), [])
  o = { ...o, lines: [{ ...o.lines[0], qty: 3 }] }
  const extra = reconcile([o], [s], moves)
  assert.deepEqual([extra.length, extra[0].type, extra[0].grams], [1, 'reverse', 50])
  moves = [...moves, ...extra]
  assert.deepEqual(reconcile([], [s], moves), [])
  assert.equal(remaining(s, moves), 850)
})

test('two filaments of one line on the same spool are added, not overwritten', () => {
  const s = spool()
  const q = quote(s, { extraFilaments: [{ id: 1, label: '', grams: 9, spoolId: s.id }] })
  const o = setStatus(createOrder({ number: 1, lines: [lineFromQuote(q, 1)] }), 'ready')
  const moves = reconcile([o], [s], [])
  assert.equal(moves[0].grams, -60)
  assert.deepEqual(reconcile([o], [s], moves), [])
})

test('runsOutBefore follows the delivery dates, not the numbers', () => {
  const s = spool({ netWeight: 300 })
  const a = order(s, 4, { number: 1, dueAt: '2027-02-01' }) // 200 g
  const b = order(s, 3, { number: 2, dueAt: '2027-01-01' }) // 150 g, first
  assert.equal(runsOutBefore(s, [], [a, b]).id, a.id)
  assert.equal(runsOutBefore(s, [], [b]), null)
})

test('weighing takes off the empty spool and leaves the stock as the scale says', () => {
  const s = spool()
  const m = weighMovement(s, [], 912.4)
  assert.deepEqual([m.type, m.grams], ['adjust', -337.6])
  assert.equal(remaining(s, [m]), 662.4)
  assert.equal(weighMovement(s, [m], 912.4), null)
  assert.equal(weighMovement(s, [], -5), null)
})

test('sanitizeSpool: nothing but #rrggbb gets into the colour', () => {
  assert.equal(sanitizeSpool({ ...spool(), colorHex: 'red;background:url(x)' }).colorHex, null)
  assert.equal(sanitizeSpool({ ...spool(), netWeight: 0 }), null)
  assert.equal(sanitizeSpool({ ...spool(), material: ' ' }), null)
})

test('store: codes never repeat or change, and a used spool is not deleted', async () => {
  const st = createLocalSpoolsStore(memory())
  const s = await st.saveSpool(spool({ code: await st.nextSpoolCode() }))
  await st.deleteSpool(s.id)
  assert.equal(await st.nextSpoolCode(), 2)
  const b = await st.saveSpool(spool({ code: 2 }))
  assert.equal((await st.saveSpool({ ...b, code: 99 })).code, 2)
  await assert.rejects(st.saveSpool(spool({ code: 2 })), { name: 'StoreError' })
  await st.addMovements(reconcile([setStatus(order(b, 1), 'ready')], [b], []))
  await assert.rejects(st.deleteSpool(b.id), { name: 'StoreError' })
  await assert.rejects(st.addMovements([{ nonsense: true }]), { name: 'StoreError' })
  assert.equal((await st.load()).movements.length, 1)
})

test('backup: spools make the round trip and an old file does not wipe them', () => {
  const from = memory(), to = memory()
  const s = spool()
  from.setItem('spools', JSON.stringify([s])); from.setItem('spoolMovements', JSON.stringify([weighMovement(s, [], 500)])); from.setItem('spoolCounter', '7')
  const file = parseBackup(JSON.stringify(buildBackup({ quotes: [], ...readSettings(from) })))
  applyRestore(file, 'replace', [], to)
  const back = readSettings(to)
  assert.deepEqual([back.spools, back.movements.length, back.spoolCounter], [[s], 1, 7])
  const old = parseBackup(JSON.stringify(buildBackup({ quotes: [] })))
  applyRestore(old, 'replace', [], to)
  assert.equal(readSettings(to).spools.length, 1)
  assert.equal(mergeSpools([s], [spool()])[1].code, 2, 'a taken code moves on')
})

test('the spool of a quote survives the backup; anything else in its place does not', () => {
  const s = spool()
  const q = quote(s, { extraFilaments: [{ id: 1, label: '', grams: 1, spoolPrice: 1, spoolWeight: 1, spoolId: s.id }] })
  assert.equal(sanitizeQuote(q).inputs.spoolId, s.id)
  assert.equal(sanitizeQuote(q).inputs.extraFilaments[0].spoolId, s.id)
  assert.equal('spoolId' in sanitizeQuote(quote({ id: { a: 1 } })).inputs, false)
  const o = order(s, 1)
  assert.equal('filaments' in sanitizeOrder({ ...o, lines: [{ ...o.lines[0], filaments: 'x' }] }).lines[0], false)
})
