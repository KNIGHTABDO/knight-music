import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Page } from '@/ui/design/Page'
import { DEFAULT_HERMES_BASE_URL, useHermesSettings } from '@/core/hermes/hermesSettings'
import { hermesClient, HermesError } from '@/core/hermes/hermesClient'
import { toast } from '@/core/support/toasts'
import '../screens/settings/settings.css'

interface TestOutcome {
  success: boolean
  version?: string
  error?: string
}

export function KnightSettingsPage() {
  const baseURL = useHermesSettings((s) => s.baseURL)
  const apiKey = useHermesSettings((s) => s.apiKey)
  const save = useHermesSettings((s) => s.save)
  const resetURL = useHermesSettings((s) => s.resetURL)

  const [urlInput, setUrlInput] = useState(baseURL)
  const [keyInput, setKeyInput] = useState(apiKey)
  const [isTesting, setIsTesting] = useState(false)
  const [outcome, setOutcome] = useState<TestOutcome | null>(null)

  useEffect(() => {
    setUrlInput(baseURL)
  }, [baseURL])

  useEffect(() => {
    setKeyInput(apiKey)
  }, [apiKey])

  const handleUrlBlur = async () => {
    try {
      await save(urlInput, keyInput)
    } catch {
      toast('Failed to save Server URL', 'error')
    }
  }

  const handleKeyBlur = async () => {
    try {
      await save(urlInput, keyInput)
    } catch {
      toast('Failed to save API key', 'error')
    }
  }

  const handleReset = async () => {
    await resetURL()
    setUrlInput(DEFAULT_HERMES_BASE_URL)
    toast('Server URL reset to default', 'info')
  }

  const handleTestConnection = async () => {
    // Save current values first
    try {
      await save(urlInput, keyInput)
    } catch {
      // ignore
    }

    setIsTesting(true)
    setOutcome(null)

    try {
      hermesClient.update(urlInput.trim(), keyInput.trim())
      const health = await hermesClient.health()
      await hermesClient.checkAuth()
      const ver = health.version ?? '0.21.3'
      setOutcome({ success: true, version: ver })
    } catch (err: unknown) {
      let msg = 'Connection failed'
      if (err instanceof HermesError) {
        msg = err.message
      } else if (err instanceof Error) {
        msg = err.message
      }
      setOutcome({ success: false, error: msg })
    } finally {
      setIsTesting(false)
    }
  }

  return (
    <Page title="Knight AI">
      <div className="settings-container">
        {/* Connection Section */}
        <div className="settings-section">
          <div className="settings-section-title">Connection</div>
          <div className="settings-group">
            <div
              className="settings-row"
              style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 6,
                padding: '12px 16px'
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--label-2)' }}>Server URL</span>
              <input
                className="settings-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onBlur={handleUrlBlur}
                placeholder="https://..."
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            <div
              className="settings-row"
              style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 6,
                padding: '12px 16px'
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--label-2)' }}>API Key</span>
              <input
                className="settings-input"
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                onBlur={handleKeyBlur}
                placeholder="Bearer token"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            <button
              type="button"
              className="settings-row destructive interactive"
              onClick={handleReset}
            >
              <span>Reset to Default URL</span>
            </button>
          </div>
          <div className="settings-section-footer">
            For security, Hermes agent should run on your private Tailscale network. Your API key is
            stored encrypted on this computer.
          </div>
        </div>

        {/* Diagnostics Section */}
        <div className="settings-section">
          <div className="settings-section-title">Diagnostics</div>
          <div className="settings-group">
            <button
              type="button"
              className="settings-row interactive"
              onClick={handleTestConnection}
              disabled={isTesting}
            >
              <span>Test Connection</span>
              <div className="settings-row-right">
                {isTesting && <div className="settings-spinner" />}
              </div>
            </button>

            {outcome && (
              <div
                className="settings-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 16px'
                }}
              >
                {outcome.success ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      color: '#34c759',
                      fontWeight: 500,
                      fontSize: 14
                    }}
                  >
                    <CheckCircle2 size={18} style={{ color: '#34c759', flexShrink: 0 }} />
                    <span>Connected · hermes-agent {outcome.version}</span>
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      color: '#ff3b30',
                      fontWeight: 500,
                      fontSize: 14
                    }}
                  >
                    <AlertTriangle size={18} style={{ color: '#ff3b30', flexShrink: 0 }} />
                    <span>{outcome.error}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Page>
  )
}
