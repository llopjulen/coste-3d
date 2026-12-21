import { useCallback, useEffect, useMemo, useState } from 'react'
import { createSpool, reconcile, sortSpools } from './spools.js'

/* ==================================================================
   useSpools — the inventory on screen, kept in step with its store and
   with the orders. Lives in App because the calculator, the orders and the
   inventory tab all need it.

   `orders`: the loaded orders, or null while they load or when they live in
   the cloud. Null means "don't touch the stock": treating a list that hasn't
   arrived as an empty one would be a different thing, and wrong.
================================================================== */
export function useSpools(store, orders) {
  const [data, setData] = useState({ ready: false, spools: [], movements: [] })
  const [error, setError] = useState(false)

  const reload = useCallback(() => store.load().then(
    loaded => setData({ ready: true, ...loaded }),
    err => { console.error(err); setError(true) },
  ), [store])
  useEffect(() => { reload() }, [reload])

  const attempt = useCallback(async write => {
    try {
      const result = await write()
      setError(false)
      return result ?? true
    } catch (err) {
      console.error(err)
      setError(true)
      return null
    }
  }, [])

  const addMovements = useCallback(list => attempt(async () => {
    const saved = await store.addMovements(list)
    setData(c => ({ ...c, movements: [...c.movements, ...saved] }))
    return saved
  }), [store, attempt])

  const saveSpool = useCallback(spool => attempt(async () => {
    const saved = await store.saveSpool(spool)
    setData(c => ({ ...c, spools: sortSpools([...c.spools.filter(s => s.id !== saved.id), saved]) }))
    return saved
  }), [store, attempt])

  /* `count` equal spools, each with its own code: every spool is a thing with
     its own label, and they don't empty at the same time. */
  const addSpools = useCallback((fields, count = 1) => attempt(async () => {
    let last = null
    for (let i = 0; i < count; i++) {
      last = await store.saveSpool(createSpool({ ...fields, code: await store.nextSpoolCode() }))
    }
    await reload()
    return last
  }), [store, attempt, reload])

  const deleteSpool = useCallback(id => attempt(async () => {
    await store.deleteSpool(id)
    await reload()
  }), [store, attempt, reload])

  /* Orders changed (or were restored): add the movements that are missing.
     Read again from the store right before, so two quick changes can't both
     work from the same old list and discount twice. */
  useEffect(() => {
    if (!data.ready || !orders || reconcile(orders, data.spools, data.movements).length === 0) return
    let alive = true
    store.load().then(async fresh => {
      const missing = reconcile(orders, fresh.spools, fresh.movements)
      if (alive && missing.length) await addMovements(missing)
    }).catch(console.error)
    return () => { alive = false }
  }, [data, orders, store, addMovements])

  return useMemo(() => ({ ...data, error, reload, saveSpool, addSpools, deleteSpool, addMovements }), [data, error, reload, saveSpool, addSpools, deleteSpool, addMovements])
}
