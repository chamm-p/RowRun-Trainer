import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const proxy = {
  // xfwd: X-Forwarded-For weiterreichen, damit das Backend Heimnetz und extern unterscheiden kann.
  // changeOrigin: false lässt den Host stehen (Erkennung der öffentlichen Adresse).
  // ws: auch den WebSocket /api/ws (Live-Daten der Bridges) weiterleiten.
  '/api': { target: process.env.BACKEND_URL ?? 'http://localhost:8000', changeOrigin: false, xfwd: true, ws: true },
  // MQTT über WebSocket für die Bridges (Pi → https://<domain>/mqtt → Mosquitto).
  '/mqtt': { target: process.env.MQTT_WS_URL ?? 'http://localhost:9001', ws: true },
}

// VITE_POLL=1 im Container: Dateiänderungen per Polling erkennen (Bind-Mount unter Docker Desktop).
// BACKEND_URL: Ziel für /api (im Compose-Stack der Backend-Container).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    // Erreichbar auch unter der eigenen Adresse (Reverse-Proxy), die in den Einstellungen eingetragen wird.
    allowedHosts: true,
    watch: process.env.VITE_POLL ? { usePolling: true, interval: 300 } : undefined,
    proxy,
  },
  // Betrieb: fertig gebaute App ohne Entwicklungs-Client. Der lädt die Seite nach jedem
  // Verbindungsabriss neu, und ein laufendes Training wäre weg.
  preview: { host: true, port: 5173, allowedHosts: true, proxy },
})
