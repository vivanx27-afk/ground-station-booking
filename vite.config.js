import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite configuration for React + Vercel deployment.
export default defineConfig({
  plugins: [react()],
});
