/* ==================================================================
   MOCK API — the same functions as api.js, in memory, with a sample
   workshop. Only with ?cloud=mock: to see and test every screen without a
   backend. ?cloud=mock&role=operator shows what an operator sees.
================================================================== */
import { CloudError } from './session.js'

const DAY = 86_400_000
const at = days => new Date(Date.now() + days * DAY).toISOString()
export const MOCK_QUOTE = {
  v: 1, lang: 'es', currency: 'EUR', number: '2026-014', date: at(-1), brand: true,
  business: { name: 'Taller Mediterráneo 3D', contact: 'hola@taller.example\nVila-real', logo: '', notes: 'Entrega en 5 días laborables desde la aceptación.' },
  look: { accent: '#1F3A5F', style: 'line', font: 'sans' }, client: 'Bar Pepe',
  lines: [{ name: 'Llavero con logo', qty: 25, unit: 250 }, { name: 'Expositor de barra', qty: 2, unit: 1890 }],
  subtotal: 10030, shipping: 495, taxRate: 21, tax: 2210, total: 12735,
}

export function createMockApi(role = 'owner') {
  const ws = { id: 'a1000000-0000-4000-8000-000000000001', name: 'Taller Mediterráneo 3D', role }
  let members = [
    { user_id: 'me', email: 'julen@taller.example', role: 'owner', since: at(-60) },
    { user_id: 'm', email: 'marta@taller.example', role: 'manager', since: at(-40) },
    { user_id: 'o', email: 'luis@taller.example', role: 'operator', since: at(-12) },
  ]
  let invitations = [{ id: 'i1', email: 'ines@taller.example', role: 'operator', expires_at: at(5) }]
  let agents = [{ id: 'g1', name: 'PC del taller', last_seen_at: at(0) }]
  let links = [
    { id: 'l1', token: 'demo', number: '2026-014', customer_name: 'Bar Pepe', quote_ids: [], status: 'accepted', answer_name: 'Pepe Ruiz', answer_note: 'En azul, por favor', viewed_at: at(-1), answered_at: at(-0.2), expires_at: at(29), created_at: at(-1) },
    { id: 'l2', token: 'demo2', number: '2026-013', customer_name: 'Clínica Sol', quote_ids: [], status: 'sent', viewed_at: at(-2), expires_at: at(24), created_at: at(-6) },
    { id: 'l3', token: 'demo3', number: '2026-012', customer_name: 'Ana', quote_ids: [], status: 'sent', viewed_at: null, expires_at: at(20), created_at: at(-10) },
  ]
  const base = { brand: 'bambu', temps: { nozzle: 220, bed: 60 }, error: null, printMessage: null, updatedAt: at(0), connection: 'online' }
  const fleet = [
    { ...base, id: 'p1', name: 'P1S', model: 'P1S', state: 'printing', job: { name: 'Llavero ×12', progress: 0.62, remainingMinutes: 48, layer: 93, totalLayers: 150 } },
    { ...base, id: 'p2', name: 'K2 Plus', model: 'K2 Plus', state: 'idle', job: null, temps: { nozzle: 26, bed: 24 } },
    { ...base, id: 'p3', name: 'Core One', model: 'Core One', connection: 'offline', state: 'unknown', job: null },
  ]
  const jobs = Array.from({ length: 24 }, (_, i) => ({
    id: `j${i}`, printerId: `p${1 + (i % 2)}`, printerName: i % 2 ? 'K2 Plus' : 'P1S', name: ['Llavero ×12', 'Expositor', 'Soporte'][i % 3],
    startedAt: at(-1 - i), startedApprox: false, endedAt: at(-0.9 - i), outcome: i % 9 === 4 ? 'failed' : 'finished', estimatedMinutes: 130, realMinutes: 138 + i,
  }))
  const no = code => async () => { throw new CloudError(code) }
  // Enough of supabase-js for the cloud orders store: an empty workshop.
  const empty = { data: [], error: null }
  const query = () => { const q = { select: () => q, eq: () => q, order: () => q, range: () => q, upsert: () => q, delete: () => q, then: (ok, ko) => Promise.resolve(empty).then(ok, ko) }; return q }
  let number = 0
  return {
    db: { from: query, rpc: async name => ({ data: name === 'next_order_number' ? ++number : null, error: null }) },
    workspaces: async () => [ws], createWorkspace: async () => ws.id,
    renameWorkspace: async (_ws, name) => { ws.name = name },
    status: async () => ({ hasPlan: true, status: null, trialEndsAt: at(9), periodEnd: null, cancelAtPeriodEnd: false }),
    members: async () => members, invitations: async () => invitations,
    invite: async (_ws, email, r) => { invitations = [...invitations, { id: email, email, role: r, expires_at: at(7) }]; return { token: 'a'.repeat(64), emailed: false } },
    revokeInvitation: async id => { invitations = invitations.filter(i => i.id !== id) },
    acceptInvitation: no('invalid'),
    removeMember: async (_ws, id) => { members = members.filter(m => m.user_id !== id) },
    setRole: async (_ws, id, r) => { members = members.map(m => (m.user_id === id ? { ...m, role: r } : m)) },
    agents: async () => agents, confirmAgent: async () => { agents = [...agents, { id: 'g2', name: 'Raspberry', last_seen_at: null }]; return 'Raspberry' },
    revokeAgent: async id => { agents = agents.filter(a => a.id !== id) },
    fleet: async () => fleet, jobs: async () => jobs, watchFleet: () => () => {},
    links: async () => links,
    createLink: async () => 'b'.repeat(64),
    cancelLink: async id => { links = links.map(l => (l.id === id ? { ...l, status: 'cancelled' } : l)) },
    openQuote: async () => ({ payload: MOCK_QUOTE, status: 'sent', expiresAt: at(29), expired: false, answeredAt: null }),
    answerQuote: async (_t, accept) => (accept ? 'accepted' : 'declined'),
    quotes: async () => [], pushQuotes: async () => {}, business: async () => null, pushBusiness: async () => {},
    checkout: no('network'), portal: no('network'),
  }
}
