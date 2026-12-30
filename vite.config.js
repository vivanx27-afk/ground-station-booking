import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite config with manual vendor chunking so Three.js loads asynchronously
// after the initial UI paints (much faster first load on phones).
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          motion: ['framer-motion'],
          orbital: ['satellite.js'],
        },
      },
    },
  },
});
