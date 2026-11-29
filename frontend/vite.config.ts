import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The Host header is passed on unchanged: the backend refuses form requests whose Origin and Host differ.
    proxy: Object.fromEntries(['/api', '/portal', '/widget'].map((path) => [path, { target: 'http://localhost:8001', changeOrigin: false }])),
  },
})
