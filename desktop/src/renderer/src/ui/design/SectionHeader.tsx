import { ChevronRight } from 'lucide-react'

export function SectionHeader({ title, onMore }: { title: string; onMore?: () => void }) {
  return (
    <button className="section-header" onClick={onMore} disabled={!onMore}>
      <span className="section-title">{title}</span>
      {onMore && <ChevronRight size={20} strokeWidth={2.5} className="secondary" />}
    </button>
  )
}
