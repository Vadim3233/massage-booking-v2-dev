// Shown only on the test copy of the app (Vercel's preview links), so nobody mistakes it for the real one (ADR-131).
export default function TestCopyBanner() {
  if (import.meta.env.VITE_TEST_COPY !== '1') return null
  return <p role="note" className="test-copy-banner">TEST COPY: made-up clients, nothing here is real</p>
}
