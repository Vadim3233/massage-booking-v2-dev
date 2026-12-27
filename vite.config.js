import process from 'node:process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Preview links are the test copy (docs/TEST_COPY.md). If their settings ever point at the live database again, the preview is not built at all.
const LIVE_PROJECT = 'jxmnfwoeqglnhruadbhp'
if (process.env.VERCEL_ENV === 'preview' && String(process.env.VITE_SUPABASE_URL).includes(LIVE_PROJECT)) {
  throw new Error('This preview would use the live database. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for Preview to the test copy (docs/TEST_COPY.md).')
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Integration suites share local Supabase; its Windows CLI telemetry file is not concurrency-safe.
  test: { include: ['src/**/*.test.{js,jsx}', 'server/**/*.test.js', 'scripts/**/*.test.mjs'], fileParallelism: false },
})
