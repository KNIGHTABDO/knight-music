import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { signIn } from '@/app/appModel'
import { normalizeAddress } from '@/core/api/accounts'
import { probe } from '@/core/api/addressResolver'
import { errorMessage, toast } from '@/core/support/toasts'

/** First-run sign in (OnboardingView.swift): server addresses in preference order, LAN first. */
export function Login() {
  const [name, setName] = useState('Home')
  const [addresses, setAddresses] = useState<string[]>(['http://localhost:4533'])
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = addresses.map(normalizeAddress).filter((a): a is string => !!a)
    if (!normalized.length) return toast('Enter at least one server address.', 'error')
    if (!username) return toast('Enter your username.', 'error')
    setBusy(true)
    try {
      const results = await Promise.all(normalized.map((a) => probe(a, username, password, 5000)))
      if (!results.some(Boolean)) throw new Error('No address answered with these credentials. Check the address, username and password.')
      await signIn(
        { id: crypto.randomUUID(), name: name.trim() || 'Navidrome', username, addresses: normalized, createdAt: new Date().toISOString() },
        password
      )
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login drag">
      <form className="login-card glass strong no-drag" onSubmit={submit}>
        <img src="/icon.png" alt="" className="login-icon" />
        <h1 className="large-title">Knight Music</h1>
        <p className="secondary">Sign in to your Navidrome server.</p>
        <label>
          <span>Server name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="login-addresses">
          <span>Addresses (tried in order)</span>
          {addresses.map((a, i) => (
            <div key={i} className="login-address">
              <input
                value={a}
                placeholder="http://192.168.1.10:4533"
                onChange={(e) => setAddresses(addresses.map((x, j) => (j === i ? e.target.value : x)))}
              />
              {addresses.length > 1 && (
                <button type="button" className="glass-button small icon" onClick={() => setAddresses(addresses.filter((_, j) => j !== i))} aria-label="Remove">
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
          <button type="button" className="login-add accent" onClick={() => setAddresses([...addresses, ''])}>
            <Plus size={16} /> Add address (e.g. Tailscale)
          </button>
        </div>
        <label>
          <span>Username</span>
          <input value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label>
          <span>Password</span>
          <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="glass-button prominent login-submit" disabled={busy}>
          {busy ? 'Connecting…' : 'Sign In'}
        </button>
      </form>
    </div>
  )
}
