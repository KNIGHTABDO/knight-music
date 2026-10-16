import { useEffect } from 'react'
import { boot, useApp } from './app/appModel'
import { useSettings } from './core/support/settings'
import { GlassFilters } from './ui/design/GlassFilters'
import { Toasts } from './ui/design/Toasts'
import { Login } from './ui/screens/Login'
import { Shell } from './ui/shell/Shell'

export function App() {
  const phase = useApp((s) => s.phase)
  const { accentColorHex, glassLite } = useSettings()
  useEffect(() => void boot(), [])
  useEffect(() => {
    const hex = accentColorHex.replace('#', '')
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
    if (rgb.some(Number.isNaN)) return
    document.documentElement.style.setProperty('--accent', `#${hex}`)
    document.documentElement.style.setProperty('--accent-rgb', rgb.join(', '))
  }, [accentColorHex])
  useEffect(() => void document.documentElement.classList.toggle('glass-lite', glassLite), [glassLite])
  return (
    <>
      <GlassFilters />
      {phase === 'login' && <Login />}
      {phase === 'ready' && <Shell />}
      <Toasts />
    </>
  )
}
