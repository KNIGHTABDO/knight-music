import { ArrowDownCircle, X } from 'lucide-react'
import { useUpdateChecker } from '@/core/support/updateChecker'
import { trackGlassPointer } from '../design/GlassFilters'
import './shellExtras.css'

export function UpdateBanner() {
  const status = useUpdateChecker((s) => s.status)
  const release = useUpdateChecker((s) => s.release)
  const dismissedVersion = useUpdateChecker((s) => s.dismissedVersion)
  const dismissBanner = useUpdateChecker((s) => s.dismissBanner)

  if (status !== 'available' || !release) {
    return null
  }

  // Hidden if user previously dismissed this version
  if (dismissedVersion === release.version) {
    return null
  }

  return (
    <div className="update-banner glass capsule interactive" onPointerMove={trackGlassPointer}>
      <div className="update-banner-left">
        <ArrowDownCircle size={18} className="update-banner-icon" />
        <span className="update-banner-text">Knight Music {release.version} available</span>
      </div>
      <div className="update-banner-actions">
        <button
          type="button"
          className="glass-button small prominent"
          onClick={() => window.open(release.pageURL, '_blank')}
        >
          Update
        </button>
        <button
          type="button"
          className="update-banner-dismiss"
          onClick={dismissBanner}
          aria-label="Dismiss update"
          title="Dismiss update"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}
