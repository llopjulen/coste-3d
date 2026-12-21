/* What every function shares: CORS, JSON answers and calls to our own database. */
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response> | Response): void }

const ORIGINS = ['https://layercents.com', 'http://localhost:5173', 'http://localhost:4173']
export const env = (k: string) => Deno.env.get(k) ?? ''

export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  return ORIGINS.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', Vary: 'Origin' }
    : {}
}

export const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })

/* Wraps a function called from the web: preflight, POST only, session needed. */
export function serveUser(handler: (req: Request, user: { id: string; email: string }, auth: string) => Promise<Response>) {
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
    if (req.method !== 'POST') return json(req, 405, { error: 'method' })
    const auth = req.headers.get('authorization') ?? ''
    // Supabase itself says who this token belongs to: it is never decoded here by hand.
    const who = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: auth, apikey: env('SUPABASE_ANON_KEY') } })
    if (!who.ok) return json(req, 401, { error: 'session' })
    const user = await who.json()
    try {
      return await handler(req, { id: user.id, email: user.email }, auth)
    } catch (err) {
      console.error(err)
      return json(req, 500, { error: 'server' })
    }
  })
}

/* Calls a database function. With the person's `auth`, RLS and their role
   apply; with none, it runs as service_role (only the webhook does that). */
export function rpc(name: string, args: unknown, auth?: string) {
  const key = auth ? env('SUPABASE_ANON_KEY') : env('SUPABASE_SERVICE_ROLE_KEY')
  return fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: auth ?? `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
}
export { Deno }
