import { useMemo } from 'react'
import { translatorFor } from './i18n/dicts.js'
import { fmtLongDay, fmtMoney, fmtNumber } from './i18n/format.js'
import { inkOf, quoteStyleOf, textOn } from './quoteStyle.js'

/* ==================================================================
   QUOTE SHEET — the quote as the client reads it: printed to PDF from
   CustomerQuote, or opened from a link in SharedQuote.

   `sheet` is plain data (CustomerQuote builds it). From a link it comes
   from outside, so nothing here is trusted beyond being text and numbers:
   React escapes the text, the colour goes through quoteStyleOf (only a
   #RRGGBB passes) and the logo has to be an image inside the data itself.
================================================================== */
const LOGO = /^data:image\/(?:png|jpeg|webp|gif);base64,/

export default function QuoteSheet({ sheet }) {
  const doc = useMemo(() => translatorFor(sheet.lang), [sheet.lang])
  // Amounts travel in whole cents: they always add up. Only the text is made here.
  const money = c => fmtMoney(doc.locale, c / 100, sheet.currency)
  const date = iso => fmtLongDay(doc.locale, new Date(iso))
  const { business } = sheet
  const look = quoteStyleOf({ accent: sheet.look?.accent, docStyle: sheet.look?.style, docFont: sheet.look?.font })
  return (
    /* The look is three CSS variables: the accent for fills, an ink version of
       it always readable on white, and the text colour that goes on top. */
    <article
      className={`report quote-doc look-${look.style} font-${look.font}`}
      lang={doc.lang}
      style={{ '--acento': look.accent, '--acento-tinta': inkOf(look.accent), '--sobre-acento': textOn(look.accent) }}
    >
      <header className="quote-top">
        <div className="quote-from">
          {LOGO.test(business.logo) && <img className="quote-logo" src={business.logo} alt={business.name || 'Logo'} />}
          {business.name && <div className="quote-business">{business.name}</div>}
          {business.contact && <div className="quote-contact">{business.contact}</div>}
        </div>
        <div className="quote-title">
          <h1>{doc.t('quote.doc.title')}</h1>
          <dl>
            <dt>{doc.t('quote.doc.no')}</dt><dd>{sheet.number}</dd>
            <dt>{doc.t('quote.doc.date')}</dt><dd>{date(sheet.date)}</dd>
            {sheet.validUntil && <><dt>{doc.t('quote.doc.validUntil')}</dt><dd>{date(sheet.validUntil)}</dd></>}
          </dl>
        </div>
      </header>

      {sheet.client && (
        <div className="quote-to">
          <div className="label">{doc.t('quote.doc.for')}</div>
          <div className="name">{sheet.client}</div>
        </div>
      )}

      <div className="table-scroll quote-lines">
        <table className="report-table">
          <thead>
            <tr>
              <th>{doc.t('quote.col.item')}</th>
              <th className="num">{doc.t('quote.col.qty')}</th>
              <th className="num">{doc.t('quote.col.unit')}</th>
              <th className="num">{doc.t('quote.col.total')}</th>
            </tr>
          </thead>
          <tbody>
            {sheet.lines.map((line, i) => (
              <tr key={i}>
                <td className="strong">{line.name}</td>
                <td className="num">{line.qty}</td>
                <td className="num">{money(line.unit)}</td>
                <td className="num">{money(line.qty * line.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="quote-totals">
        <dt>{doc.t('quote.doc.subtotal')}</dt><dd>{money(sheet.subtotal)}</dd>
        {sheet.shipping > 0 && <><dt>{doc.t('quote.doc.shipping')}</dt><dd>{money(sheet.shipping)}</dd></>}
        {sheet.taxRate > 0 && <><dt>{doc.t('quote.doc.tax', { rate: fmtNumber(doc.locale, sheet.taxRate, 2) })}</dt><dd>{money(sheet.tax)}</dd></>}
        <dt className="grand">{doc.t('quote.doc.total')}</dt><dd className="grand">{money(sheet.total)}</dd>
      </dl>

      {business.notes && (
        <section className="quote-notes">
          <h2>{doc.t('quote.doc.notes')}</h2>
          <p>{business.notes}</p>
        </section>
      )}

      {sheet.brand && <footer className="report-foot">{doc.t('quote.doc.footer')}</footer>}
    </article>
  )
}
