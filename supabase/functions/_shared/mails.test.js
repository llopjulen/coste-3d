import { test } from 'node:test'
import assert from 'node:assert/strict'
import { justAnswered, quoteAnswered, trialEnding, trialWindow } from './mails.js'

const change = (from, to) => ({ type: 'UPDATE', table: 'quote_links', old_record: { status: from }, record: { status: to } })

test('only the moment of the answer sends an email', () => {
  assert.equal(justAnswered(change('sent', 'accepted')), true)
  assert.equal(justAnswered(change('sent', 'declined')), true)
  for (const e of [change('accepted', 'accepted'), change('sent', 'cancelled'), change('sent', 'sent'), { ...change('sent', 'accepted'), table: 'orders' }, null]) assert.equal(justAnswered(e), false)
})

test('what the client typed cannot break the subject', () => {
  const m = quoteAnswered({ status: 'accepted', number: '2026-014', answer_name: 'Pepe\r\nBcc: x@y.z', answer_note: 'En rojo', payload: { lang: 'es' } })
  assert.equal(m.subject, 'Pepe Bcc: x@y.z ha aceptado el presupuesto 2026-014')
  assert.match(m.text, /En rojo/)
  assert.match(m.text, /layercents\.com\/es\//)
  assert.match(quoteAnswered({ status: 'declined', answer_name: 'Al', number: '1', payload: {} }).subject, /declined/)
})

test('run every day, each trial falls in the window exactly once', () => {
  const started = Date.parse('2026-12-01T17:45:00Z')
  let hits = 0
  for (let d = 0; d < 20; d++) {
    const { from, to } = trialWindow(new Date(Date.parse('2026-12-01T08:00:00Z') + d * 86_400_000))
    if (started >= Date.parse(from) && started < Date.parse(to)) hits++
  }
  assert.equal(hits, 1)
  for (const l of ['en', 'es', 'fr', 'xx']) assert.ok(trialEnding(l).text.includes('view=plans'))
})
