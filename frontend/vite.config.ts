import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// VITE_POLL=1 im Dev-Container: Dateiänderungen per Polling erkennen (Bind-Mount unter Docker Desktop).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    watch: process.env.VITE_POLL ? { usePolling: true, interval: 300 } : undefined,
  },
})
