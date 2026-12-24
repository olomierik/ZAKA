import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig, type Plugin } from 'vite'

/** Sign-in opens by itself on the landing page, but its code is asked for only once the page's own code runs, and its
 *  window's code after that: three trips in a row on a first visit. These hints start all of it with the page, at low
 *  priority, so the prices still come first. */
function signInEarly(): Plugin {
  return {
    name: 'sign-in-early',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const chunks = Object.values(bundle ?? {}).filter(c => c.type === 'chunk')
        // PrivyRoot (src/soldex/lib) and Privy's own first window.
        const starts = [/^PrivyRoot$/, /^LandingScreen-/].map(name => {
          const chunk = chunks.find(c => name.test(c.name))
          if (!chunk) throw new Error(`sign-in-early: no built file named ${name}. Privy may have renamed it.`)
          return chunk.fileName
        })
        const files = new Set<string>()
        const add = (f: string) => { if (!files.has(f)) { files.add(f); chunks.find(c => c.fileName === f)?.imports.forEach(add) } }
        starts.forEach(add)
        for (const c of chunks) if (c.isEntry) files.delete(c.fileName)
        return [
          { tag: 'link', attrs: { rel: 'preconnect', href: 'https://auth.privy.io', crossorigin: true }, injectTo: 'head' },
          ...[...files].map(f => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, fetchpriority: 'low', href: `/${f}` }, injectTo: 'head' as const })),
        ]
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), signInEarly()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
    dedupe: ['react', 'react-dom'],
  },
})
