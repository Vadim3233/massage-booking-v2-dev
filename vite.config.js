import process from 'node:process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Preview links are the test copy (docs/TEST_COPY.md). If their settings ever point at the live database again, the preview is not built at all.
const LIVE_PROJECT = 'jxmnfwoeqglnhruadbhp'
const usesLive = [process.env.VITE_SUPABASE_URL, process.env.SUPABASE_URL].some(address => String(address).includes(LIVE_PROJECT))
if (process.env.VERCEL_ENV === 'preview' && (usesLive || process.env.VITE_TEST_COPY !== '1')) {
  throw new Error('This preview is not set up as the test copy. For Preview, set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the test copy and VITE_TEST_COPY to 1 (docs/TEST_COPY.md).')
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Integration suites share local Supabase; its Windows CLI telemetry file is not concurrency-safe.
  test: { include: ['src/**/*.test.{js,jsx}', 'server/**/*.test.js', 'scripts/**/*.test.mjs'], fileParallelism: false },
})
