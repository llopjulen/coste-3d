/* Creates an invitation and emails it. Body: { workspaceId, email, role, lang }.
   Answers { token, emailed }. The database decides if this person may invite
   (create_invitation); this only adds the email. Without RESEND_API_KEY it
   still works: the web shows the link to copy. Secrets: RESEND_API_KEY, MAIL_FROM. */
import { env, json, rpc, serveUser } from '../_shared/http.ts'

const TEXT: Record<string, { subject: (w: string) => string; body: (w: string, url: string) => string }> = {
  en: { subject: w => `Join ${w} on layercents`, body: (w, url) => `You've been invited to ${w} on layercents.\n\nOpen this link and sign in with this same email address:\n${url}\n\nIt works for 7 days. If you weren't expecting it, ignore it.` },
  es: { subject: w => `Únete a ${w} en layercents`, body: (w, url) => `Te han invitado a ${w} en layercents.\n\nAbre este enlace y entra con este mismo correo:\n${url}\n\nVale 7 días. Si no lo esperabas, no hagas nada.` },
  fr: { subject: w => `Rejoignez ${w} sur layercents`, body: (w, url) => `Vous êtes invité à rejoindre ${w} sur layercents.\n\nOuvrez ce lien et connectez-vous avec cette même adresse :\n${url}\n\nIl est valable 7 jours. Si vous ne l'attendiez pas, ignorez-le.` },
}

serveUser(async (req, _user, auth) => {
  const { workspaceId, email, role, lang } = await req.json()
  const made = await rpc('create_invitation', { p_workspace_id: workspaceId, p_email: email, p_role: role }, auth)
  if (!made.ok) return json(req, 400, { code: (await made.json()).code })
  const token = await made.json()

  if (!env('RESEND_API_KEY')) return json(req, 200, { token, emailed: false })
  const ws = await fetch(`${env('SUPABASE_URL')}/rest/v1/workspaces?id=eq.${encodeURIComponent(workspaceId)}&select=name`, { headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: auth } })
  // One line, no control characters: the name goes into the subject.
  const name = String((await ws.json())[0]?.name ?? 'layercents').replace(/[\r\n\t]+/g, ' ')
  const code = lang in TEXT ? lang : 'en'
  const url = `https://layercents.com/${code === 'en' ? '' : `${code}/`}#invite=${token}`
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to: [String(email).trim()], subject: TEXT[code].subject(name), text: TEXT[code].body(name, url) }),
  })
  if (!sent.ok) console.error('resend', sent.status, await sent.text())
  return json(req, 200, { token, emailed: sent.ok })
})
