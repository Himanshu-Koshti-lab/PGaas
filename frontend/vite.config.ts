import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: API calls go to Spring Boot on :8090 (or API_TARGET, e.g. http://localhost:8102 for kind).
const target = process.env.API_TARGET ?? 'http://localhost:8090'

// Build: output lands in the backend's static folder so the jar serves the UI.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { '/api': target, '/actuator': target },
  },
  build: {
    outDir: '../backend/src/main/resources/static',
    emptyOutDir: true,
  },
})
