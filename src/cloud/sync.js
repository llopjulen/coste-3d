/* ==================================================================
   SYNC — quotes and business details, this device <-> the workshop.

   The device keeps working on localStorage, with or without a connection;
   this decides what to send and what to bring. It's a THREE-WAY MERGE, like
   git: besides the two versions it remembers the BASE, how each quote was
   the last time both sides agreed. Without the base, "it's on the server and
   not here" could mean "new there" or "deleted here", and guessing wrong
   brings back deleted quotes or deletes new ones.

   The base is only a fingerprint per quote, not a copy.

     here vs base   there vs base   what happens
     same           same            nothing
     changed        same            sent
     same           changed         brought
     changed        changed         this device wins (the last one to sync)
     deleted        same            marked as deleted there (tombstone)
     deleted        changed         brought back: an edit beats a deletion
     same           deleted         deleted here
     changed        deleted         sent again

   Pure functions (sync.test.js); useCloud.js runs them.
================================================================== */

/* The same text for the same content: Postgres' jsonb reorders the keys of
   an object, so they are sorted before comparing. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(x => canonical(x === undefined ? null : x)).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/* 53-bit fingerprint (cyrb53). Not for security: only to notice changes. */
export function fingerprint(value) {
  const text = canonical(value)
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/* local: quotes of this device. remote: rows { id, payload, deleted_at }.
   base: { [id]: fingerprint }. `clean` validates what comes from outside.
   Returns what to do on each side, and the base for next time. */
export function planSync({ local, remote, base, clean = x => x }) {
  const here = new Map(local.map(q => [q.id, q]))
  const there = new Map(remote.map(r => [Number(r.id), r]))
  const push = [], bring = [], drop = []
  const next = {}
  for (const id of new Set([...here.keys(), ...there.keys(), ...Object.keys(base).map(Number)])) {
    const mine = here.get(id)
    const row = there.get(id)
    const was = base[id]
    const mineF = mine && fingerprint(mine)
    const alive = row && !row.deleted_at
    const rowF = alive ? fingerprint(row.payload) : undefined
    const send = () => { push.push({ id, payload: mine, deleted_at: null }); next[id] = mineF }

    if (mine && alive) {
      if (mineF === rowF) next[id] = mineF
      else if (mineF === was) take(row)
      else send()
    } else if (mine) {
      // Not there: never sent, or deleted there. Deleted wins only if untouched here.
      if (row && mineF === was) drop.push(id)
      else send()
    } else if (alive) {
      // Not here: never brought, or deleted here.
      if (was !== undefined && rowF === was) push.push({ id, payload: {}, deleted_at: 'now' })
      else take(row)
    }
  }
  function take(row) {
    const q = clean(row.payload)
    if (!q) return // broken data from another version: left alone, never shown
    bring.push(q)
    next[q.id] = fingerprint(row.payload)
  }
  return { push, bring, drop, base: next }
}

/* Applies the plan over the list as it is NOW, not as it was when the sync
   began: a quote saved in between must survive. */
export function applyPlan(quotes, { bring, drop }) {
  const incoming = new Map(bring.map(q => [q.id, q]))
  const gone = new Set(drop)
  const kept = quotes.filter(q => !gone.has(q.id)).map(q => {
    const other = incoming.get(q.id)
    incoming.delete(q.id)
    return other ?? q
  })
  return incoming.size || gone.size || bring.length ? [...kept, ...incoming.values()].sort((a, b) => a.id - b.id) : quotes
}
