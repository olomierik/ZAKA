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
          const asked = new URL(p, 'http://desk.local').searchParams
          const pair = asked.get('pair') ?? 'EURUSD'
          const key = pair.toUpperCase()
          const fx = key === 'XAUUSD' || key === 'EURUSD' || key === 'GBPUSD' || key === 'USDJPY'
          const yahoo = key === 'XAUUSD' ? 'GC=F' : fx ? `${key}=X` : key
          return `/v8/finance/chart/${yahoo}?${asked.get('days') === '1' ? 'interval=1d&range=2y' : 'interval=1m&range=1d'}`
        },
        headers: { 'User-Agent': 'Mozilla/5.0 SOLSENSE desk' },
      },
    },
  },
})
