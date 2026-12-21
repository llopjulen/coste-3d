/* ==================================================================
   CLOUD ORDERS STORE — the same contract as createLocalStore
   (ordersStore.js), on the database. docs/PEDIDOS.md.

   Reads the tables and puts each order back together; writes go through
   save_order, which is one transaction. It also keeps a copy in the local
   store: the backup file still has the orders, and without a connection
   they can still be read (not edited: two people writing offline would
   have to be merged by hand, and an order is money).
================================================================== */
import { sanitizeCustomers, sortCustomers } from '../customers.js'
import { sanitizeOrders } from '../orders.js'
import { ORDER_KEYS, StoreError } from '../ordersStore.js'
import { allRows, toCloudError } from './api.js'

const group = (rows, key) => {
  const map = new Map()
  for (const r of rows) map.set(r[key], [...(map.get(r[key]) ?? []), r])
  return map
}
// Postgres sends numeric as a number in JSON; Number() also covers a string.
const num = v => (v === null || v === undefined ? null : Number(v))

/* Rows of the six tables -> orders as the screen knows them. */
export function ordersFromRows({ orders, lines, prices, finance, payments, events }) {
  const linesOf = group(lines, 'order_id'), paymentsOf = group(payments, 'order_id'), eventsOf = group(events, 'order_id')
  const priceOf = new Map(prices.map(p => [p.line_id, p])), moneyOf = new Map(finance.map(f => [f.order_id, f]))
  return orders.map(o => {
    const money = moneyOf.get(o.id)
    return {
      id: o.id, number: o.number, customerId: o.customer_id, customerName: o.customer_name, status: o.status,
      lines: (linesOf.get(o.id) ?? []).sort((a, b) => a.position - b.position).map(l => ({
        id: l.id, quoteId: num(l.quote_id), name: l.name, qty: l.qty, hours: num(l.hours),
        unitPrice: num(priceOf.get(l.id)?.unit_price) ?? 0, unitCost: num(priceOf.get(l.id)?.unit_cost) ?? 0,
      })),
      shipping: num(money?.shipping) ?? 0, discount: num(money?.discount) ?? 0, fees: num(money?.fees) ?? 0, channel: money?.channel ?? '',
      payments: (paymentsOf.get(o.id) ?? []).sort((a, b) => a.paid_on.localeCompare(b.paid_on)).map(p => ({ id: p.id, amount: num(p.amount), method: p.method, at: p.paid_on, note: p.note })),
      dueAt: o.due_at, deliveredAt: o.delivered_at, notes: o.notes, createdAt: o.created_at, updatedAt: o.updated_at,
      history: (eventsOf.get(o.id) ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id).map(e => ({
        // To the millisecond and in UTC, as JavaScript writes it: save_order recognises the event by this.
        at: new Date(e.at).toISOString(), type: e.type,
        ...(e.from_status && { from: e.from_status }), ...(e.to_status && { to: e.to_status }), ...(e.amount !== null && { amount: num(e.amount) }),
      })),
    }
  })
}

/* catchUp: { pending(), done() } — orders edited here while the workshop had no
   plan; they are sent before the first read, or the read would hide them. */
export function createCloudStore({ db, workspaceId, storage = globalThis.localStorage, catchUp = null }) {
  const wrap = async work => {
    try {
      return await work()
    } catch (err) {
      throw new StoreError('Could not save in the cloud.', err)
    }
  }
  const must = async query => {
    const { data, error } = await query
    if (error) throw toCloudError(error)
    return data
  }
  const table = (name, order) => allRows(() => db.from(name).select('*').eq('workspace_id', workspaceId).order(order))
  // The local copy is a convenience: a full browser must not break a save that reached the server.
  const keep = (key, value) => { try { storage?.setItem(key, JSON.stringify(value)) } catch { /* no copy this time */ } }
  const kept = key => { try { return JSON.parse(storage?.getItem(key)) } catch { return null } }
  let cache = { orders: [], customers: [] }
  const remember = next => { cache = next; keep(ORDER_KEYS.orders, next.orders); keep(ORDER_KEYS.customers, next.customers) }

  const saveOrder = order => wrap(async () => {
    await must(db.rpc('save_order', { p_workspace_id: workspaceId, p_order: order }))
    remember({ ...cache, orders: sanitizeOrders([order, ...cache.orders]) })
    return order
  })
  const saveCustomer = c => wrap(async () => {
    await must(db.from('customers').upsert({ id: c.id, workspace_id: workspaceId, name: c.name, email: c.email, phone: c.phone, notes: c.notes, created_at: c.createdAt }))
    remember({ ...cache, customers: sortCustomers([c, ...cache.customers.filter(x => x.id !== c.id)]) })
    return c
  })

  /* Everything the workshop has. Throws without a connection: pushLocal must
     never mistake "I couldn't look" for "it's already there". */
  const fetchAll = async () => {
    const [orders, lines, prices, finance, payments, events, customers] = await Promise.all([
      table('orders', 'number'), table('order_lines', 'id'), table('order_line_prices', 'line_id'), table('order_finance', 'order_id'),
      table('order_payments', 'id'), table('order_events', 'id'), table('customers', 'id'),
    ])
    remember({
      orders: sanitizeOrders(ordersFromRows({ orders, lines, prices, finance, payments, events })),
      customers: sanitizeCustomers(customers.map(c => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, notes: c.notes, createdAt: c.created_at, updatedAt: c.updated_at }))),
    })
    return cache
  }

  return {
    kind: 'cloud',
    async load() {
      const local = await catchUp?.pending()
      if (local) {
        try { await this.pushLocal(local); catchUp.done() } catch (err) { console.error(err); return local }
      }
      try {
        return await fetchAll()
      } catch (err) {
        console.error(err)
        // No connection: what this device saw last.
        cache = { orders: sanitizeOrders(kept(ORDER_KEYS.orders)), customers: sanitizeCustomers(kept(ORDER_KEYS.customers)) }
        return cache
      }
    },
    nextOrderNumber: () => wrap(() => must(db.rpc('next_order_number', { p_workspace_id: workspaceId }))),
    saveOrder,
    deleteOrder: id => wrap(async () => {
      await must(db.from('orders').delete().eq('id', id))
      remember({ ...cache, orders: cache.orders.filter(o => o.id !== id) })
    }),
    saveCustomer,
    deleteCustomer: id => wrap(async () => {
      await must(db.from('customers').delete().eq('id', id))
      remember({ customers: cache.customers.filter(c => c.id !== id), orders: cache.orders.map(o => (o.customerId === id ? { ...o, customerId: null } : o)) })
    }),

    /* Sends the orders this device had before (or a restored backup) that the
       workshop doesn't have, and the ones it has in an older version. One
       whose number is taken gets a new one, as in a merge. Safe to repeat. */
    async pushLocal(local) {
      const there = await fetchAll()
      const known = new Set(there.customers.map(c => c.id)), have = new Set(there.orders.map(o => o.id)), used = new Set(there.orders.map(o => o.number))
      for (const c of local.customers) if (!known.has(c.id)) await saveCustomer(c)
      const stamp = new Map(there.orders.map(o => [o.id, Date.parse(o.updatedAt)]))
      for (const o of local.orders) if (Date.parse(o.updatedAt) > stamp.get(o.id)) await saveOrder(o)
      const fresh = local.orders.filter(o => !have.has(o.id)).sort((a, b) => a.number - b.number)
      // First the ones that keep their number; then the rest take the next free
      // ones. The other way round, a new number could be one still to come.
      const clash = []
      for (const o of fresh) {
        if (used.has(o.number)) clash.push(o)
        else { used.add(o.number); await saveOrder(o) }
      }
      for (const o of clash) await saveOrder({ ...o, number: await this.nextOrderNumber() })
    },
  }
}
