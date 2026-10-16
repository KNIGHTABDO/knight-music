import { useToasts } from '@/core/support/toasts'

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast glass capsule ${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>
  )
}
