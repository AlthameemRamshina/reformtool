import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { hosted } from './vite.hosted';

// On Vercel, with Supabase connected to the project, this is the database-backed build.
Object.assign(process.env, hosted(process.env));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 4400, strictPort: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // The screen tests render the whole app and click through it. Run alone they take a second or two;
    // with every file running at once on a busy machine the default five seconds is not enough.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
