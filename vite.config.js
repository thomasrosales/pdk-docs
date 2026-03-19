import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'

export default defineConfig({
  plugins: [solid()],
  server: {
    proxy: {
      '/pdks': 'http://localhost:5000',
      '/images': 'http://localhost:5000',
      '/downloads': 'http://localhost:5000',
    },
  },
})
