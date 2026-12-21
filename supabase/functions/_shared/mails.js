/* The automatic emails and who gets them. Plain JavaScript with no Deno in
   it, so `npm test` can check it.

   Only two, both about something the person already has with layercents: an
   answer to their quote, and the end of their trial. Never to someone who
   hasn't signed up: in Spain advertising by email needs permission first,
   companies included (LSSI, article 21). */

const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
const pick = lang => (['en', 'es', 'fr'].includes(lang) ? lang : 'en')
const home = lang => `https://layercents.com/${lang === 'en' ? '' : `${lang}/`}`

/* A database webhook's row change -> true only when the client has JUST
   answered. Saving the row again later must not send the email twice. */
export const justAnswered = e =>
  e?.type === 'UPDATE' && e.table === 'quote_links' && e.old_record?.status === 'sent' && ['accepted', 'declined'].includes(e.record?.status)

export function quoteAnswered(link) {
  const lang = pick(link.payload?.lang)
  const yes = link.status === 'accepted'
  const n = line(link.number, 40), who = line(link.answer_name, 80), note = line(link.answer_note, 500)
  const url = `${home(lang)}?view=history`
  const T = {
    en: [yes ? `${who} accepted quote ${n}` : `${who} declined quote ${n}`, yes ? 'You can turn it into an order here:' : 'You can see it here:', 'They said:'],
    es: [yes ? `${who} ha aceptado el presupuesto ${n}` : `${who} ha rechazado el presupuesto ${n}`, yes ? 'Puedes pasarlo a pedido aquí:' : 'Puedes verlo aquí:', 'Ha escrito:'],
    fr: [yes ? `${who} a accepté le devis ${n}` : `${who} a refusé le devis ${n}`, yes ? 'Transformez-le en commande ici :' : 'Vous pouvez le voir ici :', 'Message :'],
  }[lang]
  return { subject: T[0], text: [`${T[0]}.`, note && `${T[2]} ${note}`, `${T[1]}\n${url}`].filter(Boolean).join('\n\n') }
}

/* Trials that started between 11 and 12 days ago: three days left. Run once a
   day, each trial falls in the window once, so nothing has to be remembered. */
export function trialWindow(now = new Date()) {
  const day = 86_400_000
  return { from: new Date(now.getTime() - 12 * day).toISOString(), to: new Date(now.getTime() - 11 * day).toISOString() }
}

export function trialEnding(lang) {
  const l = pick(lang)
  const url = `${home(l)}?view=plans`
  return {
    en: { subject: 'Your layercents trial ends in 3 days', text: `Your trial of the Workshop plan ends in 3 days. Nothing will be charged: you never gave a card.\n\nAfter that you can still see and export what you saved in your account, and the calculator stays free.\n\nTo keep it going:\n${url}` },
    es: { subject: 'Tu prueba de layercents acaba en 3 días', text: `Tu prueba del plan Taller acaba en 3 días. No se te va a cobrar nada: no diste ninguna tarjeta.\n\nDespués podrás seguir viendo y exportando lo que guardaste en tu cuenta, y la calculadora sigue siendo gratis.\n\nPara seguir con el plan:\n${url}` },
    fr: { subject: 'Votre essai layercents se termine dans 3 jours', text: `Votre essai de l’offre Atelier se termine dans 3 jours. Rien ne sera débité : vous n’avez donné aucune carte.\n\nEnsuite, vous pourrez toujours consulter et exporter ce que vous avez enregistré, et le calculateur reste gratuit.\n\nPour continuer :\n${url}` },
  }[l]
}
