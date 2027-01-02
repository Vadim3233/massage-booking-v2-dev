import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui.css'
import App from './App.jsx'
import { listenForCrashes } from './shared/reportCrash.js'
import TestCopyBanner from './shared/TestCopyBanner.jsx'

listenForCrashes()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TestCopyBanner />
    <App />
  </StrictMode>,
)
