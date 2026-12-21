/* ==================================================================
   SPOOLS — the filament inventory (design: docs/INVENTARIO.md).

   A spool never stores what is left on it. What is left is
       netWeight + Σ movements
   the way a bank balance is the sum of its entries. A stored "remaining"
   could disagree with the movements; a sum can't.

   Movements only grow: a mistake is fixed with another movement, never by
   editing one, so it is always known why a spool has what it has.

   Reservations aren't stored either: they come from the open orders. A
   cancelled order frees its filament by itself.

   Pure functions only: no React, no storage (spoolsStore.js does that).
================================================================== */
import { extrasOf } from './calculate.js'
import { newId, isDay } from './orders.js'
import { planOrders } from './schedule.js'

export const MATERIALS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PA', 'PC']
export const MAX_SPOOLS = 500
export const MAX_MOVEMENTS = 5000
export const MOVEMENT_TYPES = ['consume', 'reverse', 'adjust']
// The filament of an order is gone once it is printed.
const PRINTED = ['ready', 'delivered']

const finite = v => typeof v === 'number' && Number.isFinite(v)
const g1 = n => Math.round(n * 10) / 10 // tenths of a gram: what a kitchen scale can tell
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isId = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)
const isIso = v => typeof v === 'string' && Number.isFinite(Date.parse(v))
const within = (v, max) => finite(v) && v >= 0 && v <= max

export const formatSpoolCode = n => `B-${String(n).padStart(4, '0')}`
/* What a person calls it: "PLA Negro · Bambu Lab". */
export const spoolName = s => [[s.material, s.color].filter(Boolean).join(' '), s.brand].filter(Boolean).join(' · ')

/* ------------------------------------------------------------------
   Validation, same rule as orders.js: without the essentials, null; an
   optional field of the wrong type is reset.
------------------------------------------------------------------ */
export function sanitizeSpool(raw) {
  if (!raw || typeof raw !== 'object' || !isId(raw.id)) return null
  if (!Number.isSafeInteger(raw.code) || raw.code < 1) return null
  const material = text(raw.material, 30)
  if (!material || !within(raw.netWeight, 100_000) || raw.netWeight === 0) return null
  const createdAt = isIso(raw.createdAt) ? raw.createdAt : new Date(0).toISOString()
  return {
    id: raw.id,
    code: raw.code,
    material,
    brand: text(raw.brand, 40),
    color: text(raw.color, 40),
    // Goes into a style attribute: only a plain #rrggbb is let through.
    colorHex: /^#[0-9a-f]{6}$/i.test(raw.colorHex) ? raw.colorHex.toLowerCase() : null,
    diameter: raw.diameter === 2.85 ? 2.85 : 1.75,
    netWeight: raw.netWeight,
    tareWeight: within(raw.tareWeight, 10_000) ? raw.tareWeight : null,
    price: within(raw.price, 100_000) ? raw.price : 0,
    purchasedAt: isDay(raw.purchasedAt) ? raw.purchasedAt : null,
    location: text(raw.location, 60),
    lowStockGrams: within(raw.lowStockGrams, 100_000) ? raw.lowStockGrams : 150,
    archived: raw.archived === true,
    notes: text(raw.notes, 1000),
    createdAt,
    updatedAt: isIso(raw.updatedAt) ? raw.updatedAt : createdAt,
  }
}

export function sanitizeMovement(raw) {
  if (!raw || typeof raw !== 'object' || !isId(raw.id) || !isId(raw.spoolId) || !isIso(raw.at)) return null
  if (!MOVEMENT_TYPES.includes(raw.type) || !finite(raw.grams) || Math.abs(raw.grams) > 1_000_000) return null
  return {
    id: raw.id, spoolId: raw.spoolId, at: raw.at, type: raw.type, grams: g1(raw.grams),
    orderId: isId(raw.orderId) ? raw.orderId : null,
    lineId: isId(raw.lineId) ? raw.lineId : null,
    note: text(raw.note, 120),
  }
}

const clean = (raw, fn, max) => {
  const byId = new Map()
  for (const item of Array.isArray(raw) ? raw : []) {
    const ok = fn(item)
    if (ok && !byId.has(ok.id) && byId.size < max) byId.set(ok.id, ok)
  }
  return [...byId.values()]
}
export const sortSpools = list => [...list].sort((a, b) => a.material.localeCompare(b.material) || a.color.localeCompare(b.color) || a.code - b.code)
export const sanitizeSpools = raw => sortSpools(clean(raw, sanitizeSpool, MAX_SPOOLS))
export const sanitizeMovements = raw => clean(raw, sanitizeMovement, MAX_MOVEMENTS).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

export function createSpool({ code, now = new Date(), ...fields }) {
  const at = new Date(now).toISOString()
  return sanitizeSpool({ ...fields, id: newId(), code, archived: false, createdAt: at, updatedAt: at })
}

/* ------------------------------------------------------------------
   What the calculator hands to an order
------------------------------------------------------------------ */

/* A quote's inputs -> the filaments of ONE finished part:
   [{ spoolId|null, label, grams }]. Failed prints use filament too, so the
   grams are ÷ (1 − failure rate), with the same ceiling as calculate(). */
export function filamentsOf(inputs) {
  if (!inputs) return []
  const ok = 1 - Math.min(Math.max(finite(inputs.failRate) ? inputs.failRate : 0, 0) / 100, 0.95)
  const own = (finite(inputs.partGrams) ? inputs.partGrams : 0) + (finite(inputs.purgeGrams) ? inputs.purgeGrams : 0)
  return [
    { spoolId: inputs.spoolId, label: '', grams: own },
    ...extrasOf(inputs).map(f => ({ spoolId: f.spoolId, label: f.label ?? '', grams: f.grams })),
  ]
    .filter(f => finite(f.grams) && f.grams > 0)
    .map(f => ({ spoolId: isId(f.spoolId) ? f.spoolId : null, label: text(f.label, 40), grams: g1(f.grams / ok) }))
}

/* Grams of each spool one order needs: Map(spoolId -> grams). */
function needs(order) {
  const out = new Map()
  for (const line of order.lines) {
    for (const f of line.filaments ?? []) if (f.spoolId) out.set(f.spoolId, (out.get(f.spoolId) ?? 0) + f.grams * line.qty)
  }
  return out
}

/* ------------------------------------------------------------------
   Derived numbers
------------------------------------------------------------------ */
export const remaining = (spool, movements) =>
  g1(movements.reduce((sum, m) => (m.spoolId === spool.id ? sum + m.grams : sum), spool.netWeight))

const inStatus = (spoolId, orders, status) =>
  g1(orders.filter(o => o.status === status).reduce((sum, o) => sum + (needs(o).get(spoolId) ?? 0), 0))
export const reserved = (spoolId, orders) => inStatus(spoolId, orders, 'printing')
export const committed = (spoolId, orders) => inStatus(spoolId, orders, 'pending')

/* What can still be promised to somebody else. Below zero = promised twice. */
export const available = (spool, movements, orders) =>
  g1(remaining(spool, movements) - reserved(spool.id, orders) - committed(spool.id, orders))

/* The first open order, in the order they will be printed (delivery date
   first, schedule.js), that this spool can't cover. Null if it covers all. */
export function runsOutBefore(spool, movements, orders) {
  let left = remaining(spool, movements)
  for (const { order } of planOrders(orders)) {
    left -= needs(order).get(spool.id) ?? 0
    // Half a tenth of slack: these are sums of rounded decimals.
    if (left < -0.05) return order
  }
  return null
}

/* ------------------------------------------------------------------
   Movements
------------------------------------------------------------------ */

/* The movements that are missing for the spools to match the orders.

   Instead of reacting to "the order went from printing to ready" (and
   having to think about every path: back again, cancelled, edited after,
   restored from a backup), it compares two numbers for each order, line
   and spool: what SHOULD have been used and what the movements say WAS.
   The difference is the movement to add. Running it twice adds nothing the
   second time, because by then both numbers agree.

   Deleted orders are left alone: the filament was used all the same. */
export function reconcile(orders, spools, movements, now = new Date()) {
  const known = new Set(spools.map(s => s.id))
  const key = (order, line, spool) => `${order}|${line}|${spool}`
  const done = new Map()
  for (const m of movements) {
    if (m.type === 'adjust' || !m.orderId) continue
    const k = key(m.orderId, m.lineId, m.spoolId)
    done.set(k, { ...m, grams: (done.get(k)?.grams ?? 0) + m.grams })
  }
  const live = new Set(orders.map(o => o.id))
  const wanted = new Map()
  for (const o of orders) {
    if (!PRINTED.includes(o.status)) continue
    for (const line of o.lines) {
      for (const f of line.filaments ?? []) {
        if (!f.spoolId || !known.has(f.spoolId)) continue
        const k = key(o.id, line.id, f.spoolId)
        // Two filaments of a line can share a spool: they add up.
        const before = wanted.get(k)?.grams ?? 0
        wanted.set(k, { orderId: o.id, lineId: line.id, spoolId: f.spoolId, grams: before - f.grams * line.qty })
      }
    }
  }
  const at = new Date(now).toISOString()
  const out = []
  for (const k of new Set([...wanted.keys(), ...done.keys()])) {
    const ref = wanted.get(k) ?? done.get(k)
    if (!live.has(ref.orderId)) continue
    const diff = g1((wanted.get(k)?.grams ?? 0) - (done.get(k)?.grams ?? 0))
    if (diff === 0) continue
    out.push({ id: newId(), spoolId: ref.spoolId, at, type: diff < 0 ? 'consume' : 'reverse', grams: diff, orderId: ref.orderId, lineId: ref.lineId, note: '' })
  }
  return out
}

/* Weighing: the scale says `gross` (spool included) -> the movement that
   makes the stock match, or null if it already does. */
export function weighMovement(spool, movements, gross, now = new Date()) {
  if (!within(gross, 110_000)) return null
  const grams = g1(Math.max(gross - (spool.tareWeight ?? 0), 0) - remaining(spool, movements))
  return grams === 0 ? null : { id: newId(), spoolId: spool.id, at: new Date(now).toISOString(), type: 'adjust', grams, orderId: null, lineId: null, note: '' }
}

/* Restoring with "merge": what is here wins; a spool from the file whose
   code is taken gets the next free one, like orders do with their number. */
export function mergeSpools(current, incoming) {
  const byId = new Map(current.map(s => [s.id, s]))
  const used = new Set(current.map(s => s.code))
  let top = Math.max(0, ...used, ...incoming.map(s => s.code))
  for (const s of incoming) {
    if (byId.has(s.id)) continue
    const next = used.has(s.code) ? { ...s, code: ++top } : s
    used.add(next.code)
    byId.set(s.id, next)
  }
  return sortSpools([...byId.values()])
}
export const mergeMovements = (current, incoming) => sanitizeMovements([...current, ...incoming])
