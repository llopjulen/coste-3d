/* ==================================================================
   SPOOLS STORE — where spools and their movements are kept. Same adapter
   idea as ordersStore.js: the screen only knows these methods, so the
   Supabase version can take its place. Contract: docs/INVENTARIO.md.
================================================================== */
import { KEYS, writeAtomically } from './backup.js'
import { StoreError } from './ordersStore.js'
import { MAX_MOVEMENTS, MAX_SPOOLS, sanitizeMovement, sanitizeMovements, sanitizeSpool, sanitizeSpools } from './spools.js'

export function createLocalSpoolsStore(storage) {
  const store = () => storage ?? globalThis.localStorage
  const read = key => { try { return JSON.parse(store().getItem(key)) } catch { return null } }
  // Every write goes through here, so a failure always looks the same.
  const write = entries => {
    try {
      writeAtomically(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)])), store())
    } catch (err) {
      throw new StoreError('Could not save in this browser.', err)
    }
  }
  const spools = () => sanitizeSpools(read(KEYS.spools))
  const movements = () => sanitizeMovements(read(KEYS.spoolMovements))

  return {
    kind: 'local',
    async load() { return { spools: spools(), movements: movements() } },

    async nextSpoolCode() {
      const stored = Number(read(KEYS.spoolCounter))
      const next = Math.max(Number.isSafeInteger(stored) ? stored : 0, ...spools().map(s => s.code)) + 1
      write({ [KEYS.spoolCounter]: next })
      return next
    },

    async saveSpool(spool) {
      const list = spools()
      const old = list.find(s => s.id === spool?.id)
      // The code is printed on a label: once given, it never changes.
      const ok = sanitizeSpool(old ? { ...spool, code: old.code } : spool)
      if (!ok) throw new StoreError('Invalid spool.')
      const rest = list.filter(s => s.id !== ok.id)
      if (rest.some(s => s.code === ok.code)) throw new StoreError('Spool code already in use.')
      if (rest.length >= MAX_SPOOLS) throw new StoreError('Too many spools.')
      write({ [KEYS.spools]: [...rest, ok] })
      return ok
    },

    /* A spool that orders have used is archived by the screen, not deleted:
       without it those orders would say they used "nothing". */
    async deleteSpool(id) {
      const all = movements()
      if (all.some(m => m.spoolId === id && m.orderId)) throw new StoreError('This spool has been used in orders.')
      write({ [KEYS.spools]: spools().filter(s => s.id !== id), [KEYS.spoolMovements]: all.filter(m => m.spoolId !== id) })
    },

    async addMovements(list) {
      const fresh = list.map(sanitizeMovement)
      const all = movements()
      if (fresh.some(m => !m)) throw new StoreError('Invalid movement.')
      if (all.length + fresh.length > MAX_MOVEMENTS) throw new StoreError('Too many movements.')
      write({ [KEYS.spoolMovements]: [...all, ...fresh] })
      return fresh
    },
  }
}
