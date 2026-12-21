import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

/* /cloud.json: where the database is, for the local agent (agent/cloud.js),
   which has no .env.local of its own. Both values are public by design (they
   are in the web's JavaScript anyway); what protects the data is RLS. Written
   only when the cloud is on. */
const cloudJson = mode => ({
  name: 'cloud-json',
  generateBundle() {
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    if (env.VITE_CLOUD !== 'on') return
    this.emitFile({ type: 'asset', fileName: 'cloud.json', source: JSON.stringify({ url: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_ANON_KEY }) })
  },
})

export default defineConfig(({ mode }) => ({
  base: '/',
  plugins: [react(), cloudJson(mode)],
  build: {
    // The only chunk over Vite's 500 kB warning is the 3D viewer (three.js,
    // ~560 kB minified, ~140 kB compressed). It is already split out and
    // loaded only when someone presses "View in 3D", which is exactly what
    // the warning suggests, so the limit is raised to stop a false alarm.
    // A NEW warning above 600 kB would mean something else grew: look at it.
    chunkSizeWarningLimit: 600,
  },
}))
