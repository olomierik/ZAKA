import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    proxy: {
      '/desk/fx': {
        target: 'https://query1.finance.yahoo.com',
        changeOrigin: true,
        rewrite: (p) => {
          const pair = new URL(p, 'http://desk.local').searchParams.get('pair') ?? 'EURUSD'
          const yahoo = pair.toUpperCase() === 'XAUUSD' ? 'XAUUSD=X' : `${pair.toUpperCase()}=X`
          return `/v8/finance/chart/${yahoo}?interval=1m&range=1d`
        },
        headers: { 'User-Agent': 'Mozilla/5.0 SOLSENSE desk' },
      },
    },
  },
})
