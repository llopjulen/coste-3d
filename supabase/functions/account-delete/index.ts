/* Deletes the account. First the workshops (the database refuses if there are
   other people or a live subscription), then the user, which needs the
   service key: that is why this can't be done from the web. */
import { env, json, rpc, serveUser } from '../_shared/http.ts'

serveUser(async (req, user, auth) => {
  const gone = await rpc('delete_my_workspaces', {}, auth)
  if (!gone.ok) return json(req, 409, { error: (await gone.json()).message })
  const key = env('SUPABASE_SERVICE_ROLE_KEY')
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}` } })
  return res.ok ? json(req, 200, { ok: true }) : json(req, 500, { error: 'auth' })
})
