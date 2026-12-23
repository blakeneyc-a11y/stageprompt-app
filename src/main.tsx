import { createRoot } from 'react-dom/client'
import '@fontsource/caprasimo/latin-400.css'
import '@fontsource/caprasimo/latin-ext-400.css'
import '@fontsource-variable/figtree'
import '@fontsource-variable/literata'
import './ui/styles.css'
import { App } from './ui/app'
import { keepCurrent } from './ui/current'

// For the few things in the dark that need more than another colour. "?theme=dark" shows the dark look on a light device.
const root = document.documentElement, night = matchMedia('(prefers-color-scheme: dark)'), asked = new URLSearchParams(location.search).get('theme')
if (asked) root.dataset.theme = asked
const dusk = () => root.toggleAttribute('data-dark', asked ? asked === 'dark' : night.matches)
dusk(); night.addEventListener?.('change', dusk)

keepCurrent()
createRoot(document.getElementById('root')!).render(<App />)
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}) })
