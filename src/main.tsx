import { createRoot } from 'react-dom/client'
import '@fontsource/caprasimo/latin-400.css'
import '@fontsource/caprasimo/latin-ext-400.css'
import '@fontsource-variable/figtree'
import '@fontsource-variable/literata'
import './ui/styles.css'
import { App } from './ui/app'

createRoot(document.getElementById('root')!).render(<App />)
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}) })
