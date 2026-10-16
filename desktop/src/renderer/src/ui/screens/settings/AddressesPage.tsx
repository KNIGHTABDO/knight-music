import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { useApp } from '@/app/appModel'
import { normalizeAddress } from '@/core/api/accounts'
import { errorMessage, toast } from '@/core/support/toasts'
import { Page } from '../../design/Page'
import './settings.css'

export function AddressesPage() {
  const activeAccount = useApp((s) => s.account)
  const currentAddress = useApp((s) => s.address)

  const [addresses, setAddresses] = useState<string[]>(activeAccount?.addresses ?? [])
  const [reachability, setReachability] = useState<Record<string, 'checking' | 'reachable' | 'unreachable'>>({})
  const [showAddModal, setShowAddModal] = useState(false)
  const [newAddressText, setNewAddressText] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)

  useEffect(() => {
    if (activeAccount?.addresses) {
      setAddresses(activeAccount.addresses)
    }
  }, [activeAccount?.addresses])

  // Ping addresses to check reachability
  useEffect(() => {
    if (!addresses.length) return
    let cancelled = false

    const checkAll = async () => {
      const initial: Record<string, 'checking' | 'reachable' | 'unreachable'> = {}
      for (const a of addresses) initial[a] = 'checking'
      setReachability(initial)

      for (const addr of addresses) {
        if (cancelled) break
        try {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 4000)
          const pingUrl = `${addr.replace(/\/+$/, '')}/rest/ping?f=json`
          const res = await fetch(pingUrl, { signal: controller.signal, cache: 'no-store' }).catch(() => null)
          clearTimeout(timer)
          if (!cancelled) {
            setReachability((prev) => ({
              ...prev,
              [addr]: res && res.ok ? 'reachable' : 'unreachable'
            }))
          }
        } catch {
          if (!cancelled) {
            setReachability((prev) => ({ ...prev, [addr]: 'unreachable' }))
          }
        }
      }
    }

    void checkAll()
    return () => {
      cancelled = true
    }
  }, [addresses])

  const saveAddresses = async (newList: string[]) => {
    if (!activeAccount) return
    const updated = { ...activeAccount, addresses: newList }
    setAddresses(newList)
    try {
      await window.km.accounts.save(updated)
      useApp.setState({ account: updated })
    } catch (e) {
      toast(`Failed to save addresses: ${errorMessage(e)}`, 'error')
    }
  }

  const handleMove = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (targetIndex < 0 || targetIndex >= addresses.length) return
    const copy = [...addresses]
    const [moved] = copy.splice(index, 1)
    copy.splice(targetIndex, 0, moved)
    void saveAddresses(copy)
  }

  const handleDelete = (index: number) => {
    if (addresses.length <= 1) {
      toast('Must keep at least one address.', 'error')
      return
    }
    const copy = addresses.filter((_, i) => i !== index)
    void saveAddresses(copy)
  }

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorText(null)
    const normalized = normalizeAddress(newAddressText)
    if (!normalized) {
      setErrorText('Please enter a valid URL or IP address (e.g. https://music.example.com or 192.168.1.5:4533)')
      return
    }
    if (addresses.includes(normalized)) {
      setErrorText('This address is already in the list.')
      return
    }

    const updated = [...addresses, normalized]
    void saveAddresses(updated)
    setNewAddressText('')
    setShowAddModal(false)
  }

  return (
    <Page
      title="Manage Addresses"
      toolbar={
        <button
          className="glass-button icon small"
          onClick={() => setShowAddModal(true)}
          title="Add Address"
          aria-label="Add Address"
        >
          <Plus size={16} />
        </button>
      }
    >
      <div className="settings-container">
        <div className="settings-section">
          <div className="settings-section-title">Ordered Addresses</div>
          <div className="settings-group">
            {addresses.map((addr, idx) => {
              const isInUse = addr === currentAddress
              const status = reachability[addr] ?? 'checking'

              return (
                <div key={addr} className="settings-row" style={{ padding: '8px 16px' }}>
                  <div className="settings-row-left" style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        backgroundColor: isInUse ? '#34c759' : 'rgba(255,255,255,0.2)',
                        flex: 'none'
                      }}
                      title={isInUse ? 'Active address in use' : 'Alternative address'}
                    />
                    <div style={{ minWidth: 0, overflow: 'hidden' }}>
                      <div
                        className="settings-row-title"
                        style={{
                          textOverflow: 'ellipsis',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                          fontSize: 15
                        }}
                      >
                        {addr}
                      </div>
                      <div className="settings-row-subtitle" style={{ display: 'flex', gap: 6 }}>
                        {isInUse && (
                          <span style={{ color: '#34c759', fontWeight: 600 }}>Active</span>
                        )}
                        <span>
                          {status === 'checking'
                            ? 'Checking…'
                            : status === 'reachable'
                              ? 'Reachable'
                              : 'Unreachable'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="settings-row-right" style={{ gap: 6 }}>
                    <button
                      className="downloads-job-cancel"
                      onClick={() => handleMove(idx, 'up')}
                      disabled={idx === 0}
                      title="Move Up"
                      aria-label="Move Up"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      className="downloads-job-cancel"
                      onClick={() => handleMove(idx, 'down')}
                      disabled={idx === addresses.length - 1}
                      title="Move Down"
                      aria-label="Move Down"
                    >
                      <ArrowDown size={14} />
                    </button>
                    {addresses.length > 1 && (
                      <button
                        className="downloads-job-cancel"
                        onClick={() => handleDelete(idx)}
                        title="Delete Address"
                        aria-label="Delete Address"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="settings-section-footer">
            Knight Music tries addresses in this order and connects to the first reachable one (e.g. home LAN first, then Tailscale / public domain).
          </div>
        </div>
      </div>

      {/* Add Address Modal */}
      {showAddModal && (
        <div className="settings-modal-backdrop" onClick={() => setShowAddModal(false)}>
          <div className="settings-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="settings-modal-title">Add Server Address</h3>
            <p className="settings-modal-desc">
              Enter the local IP (e.g. 192.168.1.5:4533) or external domain (e.g. https://music.example.com).
            </p>
            <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="text"
                className="settings-input"
                placeholder="https://music.example.com"
                value={newAddressText}
                onChange={(e) => setNewAddressText(e.target.value)}
                autoFocus
              />
              {errorText && (
                <div style={{ color: '#ff3b30', fontSize: 13, lineHeight: 1.4 }}>
                  {errorText}
                </div>
              )}
              <div className="settings-modal-actions">
                <button
                  type="button"
                  className="settings-btn cancel"
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="settings-btn primary">
                  Add Address
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Page>
  )
}
