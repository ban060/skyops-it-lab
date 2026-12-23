import { defineConfig } from 'vite'
export default defineConfig({
  base: '/',
  build: { target: 'es2022', reportCompressedSize: false },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
})
