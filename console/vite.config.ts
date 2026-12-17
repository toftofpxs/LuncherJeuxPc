// Developer Console : application distincte du launcher, lancée seulement en
// local (npm run console:dev → http://localhost:5190), jamais publiée.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [react()],
  // Adresse fixe (seule origine autorisée par admin-api), invisible du réseau local.
  server: { port: 5190, strictPort: true, host: 'localhost' },
  preview: { port: 5190, strictPort: true, host: 'localhost' },
  build: {
    // Hors de web/ : rien de la console n'est publié avec le site.
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
  },
})
