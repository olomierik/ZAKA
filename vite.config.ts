import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig, type Plugin } from 'vite'

/** On this computer, prices come from the same code Netlify runs. */
const deskPrices: Plugin = {
  name: 'desk-prices',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/desk/fx')) return next()
      const { default: answer } = await server.ssrLoadModule('/netlify/soldex-edge/desk-fx.ts') as { default: (r: Request) => Promise<Response> }
      const r = await answer(new Request('http://desk.local' + req.url))
      res.statusCode = r.status
      res.setHeader('content-type', 'application/json')
      res.end(await r.text())
    })
  },
}

export default defineConfig({
  plugins: [react(), deskPrices],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
    dedupe: ['react', 'react-dom'],
  },
})
