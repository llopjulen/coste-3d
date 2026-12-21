/* ==================================================================
   BUILD-AGENT — the local agent as ONE file, dist/layercents-agent.mjs,
   to download from layercents.com and run with `node`.

   Why: `npm run agent` needs the project cloned and installed, which is
   fine for a programmer and a wall for a print shop. Node is still needed;
   a program with its own icon would have to be signed with a paid Apple or
   Microsoft account (docs/IMPRESORAS.md).

   Uses Vite's own bundler, so there is no new dependency. The texts say
   "npm run agent"; in the single file the command is another one, and it is
   replaced here so there is one text to maintain.
================================================================== */
import { readFileSync } from 'node:fs'
import { build } from 'vite'

const FILE = 'layercents-agent.mjs'
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  plugins: [{
    name: 'agent-command',
    transform: code => ({ code: code.replaceAll('npm run agent -- ', `node ${FILE} `).replaceAll('npm run agent', `node ${FILE}`), map: null }),
  }],
  ssr: { noExternal: true },
  build: { ssr: 'agent/server.js', outDir: 'dist', emptyOutDir: false, target: 'node20', minify: false, rolldownOptions: { output: { entryFileNames: FILE, codeSplitting: false } } },
})
// Someone is going to run this: a bundle that still imports a loose file would fail on their computer.
const loose = [...readFileSync(`dist/${FILE}`, 'utf8').matchAll(/(?:from|import\()\s*["'](?!node:)([^"']+)["']/g)].map(m => m[1])
if (loose.length) throw new Error(`${FILE} is not self-contained: ${loose.join(', ')}`)
