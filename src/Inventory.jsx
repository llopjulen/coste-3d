import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from './i18n/context.js'
import { fmtDay, fmtNumber, numberToText, parseNumber } from './i18n/format.js'
import { fromDisplay, toDisplay } from './money.js'
import { formatOrderNumber } from './orders.js'
import { MATERIALS, available, committed, formatSpoolCode, remaining, reserved, runsOutBefore, spoolName, weighMovement } from './spools.js'

/* ==================================================================
   INVENTORY — the spools on the shelf (model: spools.js).

   The list answers "what do I have and what runs out"; a spool's sheet is
   for the two things done standing next to the printer: weigh it and look
   at why it has what it has. `open` comes from the address, so the QR of a
   label lands on its spool.
================================================================== */
export default function Inventory({ inventory, orders, formatMoney, currency, open, onOpen, onOpenOrder }) {
  const { t, locale } = useI18n()
  const { spools, movements } = inventory
  const [editing, setEditing] = useState(null) // {} = new, a spool = edit
  const [showGone, setShowGone] = useState(false)
  const closeEdit = useCallback(() => setEditing(null), [])
  const closeSpool = useCallback(() => onOpen(null), [onOpen])
  const grams = n => `${fmtNumber(locale, n, 0)} g`

  const rows = useMemo(() => spools.map(s => {
    const left = remaining(s, movements)
    return { spool: s, left, free: available(s, movements, orders), short: s.archived ? null : runsOutBefore(s, movements, orders) }
  }), [spools, movements, orders])
  const groups = useMemo(() => {
    const out = new Map()
    for (const r of rows) if (showGone || !r.spool.archived) out.set(r.spool.material, [...(out.get(r.spool.material) ?? []), r])
    return [...out]
  }, [rows, showGone])

  const live = rows.filter(r => !r.spool.archived)
  const value = live.reduce((sum, r) => sum + Math.max(r.left, 0) * (r.spool.price / r.spool.netWeight), 0)
  const current = rows.find(r => r.spool.id === open)

  return (
    <main className="wrap orders">
      <div className="orders-head">
        <h1>{t('inv.title')}</h1>
        <button type="button" className="controls primary" onClick={() => setEditing({})}>+ {t('inv.new')}</button>
      </div>
      {inventory.error && <p className="import-error" role="alert">{t('orders.err.save')}</p>}

      {inventory.ready && spools.length === 0 && (
        <div className="panel empty">
          <h2>{t('inv.empty.title')}</h2>
          <p className="muted">{t('inv.empty.text')}</p>
        </div>
      )}
      {live.length > 0 && (
        <p className="history-summary">
          {t('inv.summary', { grams: `${fmtNumber(locale, live.reduce((s, r) => s + Math.max(r.left, 0), 0) / 1000, 1)} kg`, value: formatMoney(value) })}
        </p>
      )}

      {groups.map(([material, list]) => (
        <section key={material} className="inv-group" aria-labelledby={`inv-${material}`}>
          <h2 className="group-title" id={`inv-${material}`}>{material}</h2>
          <ul className="panel order-list">
            {list.map(({ spool: s, left, free, short }) => (
              <li key={s.id}>
                <button type="button" className="order-row spool-row" onClick={() => onOpen({ kind: 'spool', id: s.id })}>
                  <span className="spool-dot" style={{ background: s.colorHex ?? 'transparent' }} aria-hidden="true" />
                  <span className="order-main">
                    <span className="order-title">{s.color || s.material}{s.brand && <span className="muted"> · {s.brand}</span>}</span>
                    <span className="muted order-parts">{[formatSpoolCode(s.code), s.location, s.archived && t('inv.archived')].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="order-side">
                    <span className="order-total">{grams(left)}</span>
                    {/* One line, the most urgent thing: an order it can't cover beats "running low". */}
                    {short
                      ? <span className="order-due late">{t('inv.short', { order: formatOrderNumber(short.number) })}</span>
                      : !s.archived && left <= s.lowStockGrams
                        ? <span className="order-due late">{t('inv.low')}</span>
                        : <span className="order-due">{free < left ? t('inv.free', { grams: grams(free) }) : t('inv.of', { grams: grams(s.netWeight) })}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {rows.length > live.length && (
        <p><button type="button" className="link" onClick={() => setShowGone(v => !v)}>{showGone ? t('inv.hideGone') : t('inv.showGone', { n: rows.length - live.length })}</button></p>
      )}

      {current && !editing && (
        <SpoolSheet row={current} movements={movements} orders={orders} grams={grams} formatMoney={formatMoney}
          onWeigh={gross => { const m = weighMovement(current.spool, movements, gross); return m ? inventory.addMovements([m]) : true }}
          onEdit={() => setEditing(current.spool)} onOpenOrder={onOpenOrder} onClose={closeSpool} />
      )}
      {editing && (
        <SpoolForm spool={editing} currency={currency} canDelete={editing.id && !movements.some(m => m.spoolId === editing.id && m.orderId)}
          onSave={async (fields, count) => {
            const ok = editing.id ? await inventory.saveSpool({ ...editing, ...fields, updatedAt: new Date().toISOString() }) : await inventory.addSpools(fields, count)
            if (ok) closeEdit()
          }}
          onDelete={async () => { if (window.confirm(t('inv.deleteConfirm')) && await inventory.deleteSpool(editing.id)) { closeEdit(); closeSpool() } }}
          onClose={closeEdit} />
      )}
    </main>
  )
}

/* Opens a native <dialog> as a modal and tells the parent when it closes. */
function useDialog(onClose) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    dialog.addEventListener('close', onClose)
    return () => { dialog.removeEventListener('close', onClose); if (dialog.open) dialog.close() }
  }, [onClose])
  return ref
}

function SpoolSheet({ row, movements, orders, grams, formatMoney, onWeigh, onEdit, onOpenOrder, onClose }) {
  const { t, locale, decimal } = useI18n()
  const { spool: s, left, free, short } = row
  const ref = useDialog(onClose)
  const [gross, setGross] = useState('')
  const [note, setNote] = useState(null)
  const own = movements.filter(m => m.spoolId === s.id).slice(-8).reverse()
  const byId = new Map(orders.map(o => [o.id, o]))
  const held = reserved(s.id, orders) + committed(s.id, orders)

  const weigh = async e => {
    e.preventDefault()
    const n = parseNumber(gross)
    if (!n) return setNote({ bad: true, text: t('inv.weigh.need') })
    // Lighter than the empty spool: a typo or the wrong tare. Saying "0 g left" would hide it.
    if (s.tareWeight !== null && n < s.tareWeight) return setNote({ bad: true, text: t('inv.weigh.tooLight', { grams: grams(s.tareWeight) }) })
    if (await onWeigh(n)) { setGross(''); setNote({ text: t('inv.weigh.done') }) }
    return undefined
  }
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="spool-title">
      <h2 id="spool-title"><span className="spool-dot" style={{ background: s.colorHex ?? 'transparent' }} aria-hidden="true" /> {spoolName(s)}</h2>
      <p className="muted sheet-sub">{[formatSpoolCode(s.code), `${numberToText(s.diameter, decimal)} mm`, s.location].filter(Boolean).join(' · ')}</p>
      <div className="sheet-group">
        <div className="sheet-row"><span>{t('inv.left')}</span><strong>{grams(left)}</strong></div>
        {held > 0 && <div className="sheet-row"><span>{t('inv.held')}</span><span>{grams(held)}</span></div>}
        {held > 0 && <div className="sheet-row"><span>{t('inv.freeLabel')}</span><span className={free < 0 ? 'loss' : undefined}>{grams(free)}</span></div>}
        {s.price > 0 && <div className="sheet-row"><span>{t('inv.perKg')}</span><span>{formatMoney(s.price / s.netWeight * 1000)}</span></div>}
      </div>
      {short && <p className="import-error">{t('inv.shortLong', { order: formatOrderNumber(short.number) })}</p>}
      {s.notes && <p className="muted sheet-note">{s.notes}</p>}

      <form onSubmit={weigh} noValidate>
        <h3 className="sheet-section">{t('inv.weigh')}</h3>
        <div className="sheet-group">
          <label className="sheet-row">
            <span>{t('inv.weigh.gross')}</span>
            <input type="text" inputMode="decimal" autoComplete="off" value={gross} placeholder="g"
              onChange={e => { if (parseNumber(e.target.value) !== null) { setGross(e.target.value); setNote(null) } }} />
          </label>
        </div>
        <p className="muted sheet-note">{s.tareWeight === null ? t('inv.weigh.noTare') : t('inv.weigh.hint', { grams: grams(s.tareWeight) })}</p>
        {note && <p className={note.bad ? 'import-error' : 'muted sheet-note'} role="status">{note.text}</p>}

        {own.length > 0 && (
          <>
            <h3 className="sheet-section">{t('inv.moves')}</h3>
            <ul className="sheet-group spool-moves">
              {own.map(m => {
                const o = byId.get(m.orderId)
                return (
                  <li className="sheet-row" key={m.id}>
                    <span>
                      {o ? <button type="button" className="link" onClick={() => onOpenOrder(o.id)}>{t('inv.move.order', { order: formatOrderNumber(o.number) })}</button> : t(m.type === 'adjust' ? 'inv.move.adjust' : 'inv.move.gone')}
                      <span className="muted"> · {fmtDay(locale, new Date(m.at))}</span>
                    </span>
                    <span>{m.grams > 0 ? '+' : '−'}{grams(Math.abs(m.grams))}</span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <div className="sheet-actions">
          <button type="button" className="controls" onClick={onEdit}>{t('inv.edit')}</button>
          <span className="sheet-spacer" />
          <button type="button" className="controls" onClick={() => ref.current.close()}>{t('inv.close')}</button>
          <button type="submit" className="controls primary">{t('inv.weigh.save')}</button>
        </div>
      </form>
    </dialog>
  )
}

const TEXTS = [['material', 30], ['color', 40], ['brand', 40], ['location', 60]]

function SpoolForm({ spool, currency, canDelete, onSave, onDelete, onClose }) {
  const { t, decimal } = useI18n()
  const ref = useDialog(onClose)
  const isNew = !spool.id
  const [f, setF] = useState(() => ({
    material: spool.material ?? 'PLA', color: spool.color ?? '', brand: spool.brand ?? '', location: spool.location ?? '', notes: spool.notes ?? '',
    colorHex: spool.colorHex ?? '#8a8a8f', diameter: spool.diameter ?? 1.75, archived: spool.archived ?? false,
    // Text while it is typed ("0," is not a number yet). Money in the currency on screen.
    netWeight: numberToText(spool.netWeight ?? 1000, decimal),
    price: numberToText(toDisplay(spool.price ?? 20, currency.rate), decimal),
    tareWeight: spool.tareWeight == null ? '' : numberToText(spool.tareWeight, decimal),
    lowStockGrams: numberToText(spool.lowStockGrams ?? 150, decimal),
    count: '1',
  }))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const put = (key, value) => { setF(c => ({ ...c, [key]: value })); setError('') }
  const number = (key, label, unit) => (
    <label className="sheet-row">
      <span>{label}</span>
      <input type="text" inputMode="decimal" autoComplete="off" value={f[key]} onChange={e => { if (parseNumber(e.target.value) !== null) put(key, e.target.value) }} />
      <span className="muted">{unit}</span>
    </label>
  )
  const submit = async e => {
    e.preventDefault()
    const net = parseNumber(f.netWeight)
    if (!f.material.trim()) return setError(t('inv.err.material'))
    if (!net) return setError(t('inv.err.weight'))
    setBusy(true)
    await onSave({
      material: f.material, color: f.color, brand: f.brand, location: f.location, notes: f.notes, colorHex: f.colorHex, diameter: f.diameter, archived: f.archived,
      netWeight: net, price: fromDisplay(parseNumber(f.price) ?? 0, currency.rate),
      tareWeight: f.tareWeight.trim() ? parseNumber(f.tareWeight) : null, lowStockGrams: parseNumber(f.lowStockGrams) ?? 150,
    }, Math.min(Math.max(Math.floor(parseNumber(f.count) || 1), 1), 50))
    setBusy(false)
    return undefined
  }
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="spoolform-title">
      <form onSubmit={submit} noValidate>
        <h2 id="spoolform-title">{isNew ? t('inv.new') : t('inv.editTitle', { code: formatSpoolCode(spool.code) })}</h2>
        <div className="sheet-group">
          {TEXTS.map(([key, max]) => (
            <label className="sheet-row" key={key}>
              <span>{t(`inv.field.${key}`)}</span>
              <input type="text" maxLength={max} value={f[key]} list={key === 'material' ? 'spool-materials' : undefined} onChange={e => put(key, e.target.value)} />
            </label>
          ))}
          <label className="sheet-row">
            <span>{t('inv.field.hex')}</span>
            <input type="color" className="spool-color" value={f.colorHex} onChange={e => put('colorHex', e.target.value)} />
          </label>
        </div>
        <datalist id="spool-materials">{MATERIALS.map(m => <option key={m} value={m} />)}</datalist>
        <div className="sheet-group">
          {number('price', t('inv.field.price'), currency.symbol)}
          {number('netWeight', t('inv.field.net'), 'g')}
          {number('tareWeight', t('inv.field.tare'), 'g')}
          {number('lowStockGrams', t('inv.field.low'), 'g')}
          <label className="sheet-row">
            <span>{t('inv.field.diameter')}</span>
            <select className="preset-select" value={f.diameter} onChange={e => put('diameter', Number(e.target.value))}>
              {[1.75, 2.85].map(d => <option key={d} value={d}>{numberToText(d, decimal)} mm</option>)}
            </select>
          </label>
          {isNew && number('count', t('inv.field.count'), '')}
          {!isNew && (
            <label className="sheet-row"><span>{t('inv.field.archived')}</span><input type="checkbox" className="spool-check" checked={f.archived} onChange={e => put('archived', e.target.checked)} /></label>
          )}
        </div>
        <p className="muted sheet-note">{t('inv.field.tareHint')}</p>
        {error && <p className="import-error" role="alert">{error}</p>}
        <div className="sheet-actions">
          {canDelete && <button type="button" className="controls danger-text" onClick={onDelete}>{t('inv.delete')}</button>}
          <span className="sheet-spacer" />
          <button type="button" className="controls" onClick={() => ref.current.close()}>{t('sale.cancel')}</button>
          <button type="submit" className="controls primary" disabled={busy}>{t('inv.save')}</button>
        </div>
      </form>
    </dialog>
  )
}
