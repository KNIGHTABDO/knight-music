import { useEffect } from 'react'
import { boot, useApp } from './app/appModel'
import { GlassFilters } from './ui/design/GlassFilters'
import { Toasts } from './ui/design/Toasts'
import { Login } from './ui/screens/Login'
import { Shell } from './ui/shell/Shell'

export function App() {
  const phase = useApp((s) => s.phase)
  useEffect(() => void boot(), [])
  return (
    <>
      <GlassFilters />
      {phase === 'login' && <Login />}
      {phase === 'ready' && <Shell />}
      <Toasts />
    </>
  )
}
