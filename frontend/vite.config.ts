import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: API calls go to Spring Boot on :8090.
// Build: output lands in the backend's static folder so the jar serves the UI.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { '/api': 'http://localhost:8090', '/actuator': 'http://localhost:8090' },
  },
  build: {
    outDir: '../backend/src/main/resources/static',
    emptyOutDir: true,
  },
})
