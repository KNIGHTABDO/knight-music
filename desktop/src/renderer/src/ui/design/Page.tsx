import { ChevronLeft } from 'lucide-react'
import { createContext, useContext, useRef, type ReactNode, type RefObject } from 'react'
import { router, useCurrentRoute } from '@/app/router'

const ScrollContext = createContext<RefObject<HTMLDivElement | null> | null>(null)

/** The page's scroll container, for virtualized lists. */
export const usePageScroll = () => useContext(ScrollContext)!

/** Scrolling page with a large title and the soft top scroll edge (NavigationStack + large title). */
export function Page({ title, toolbar, children }: { title?: string; toolbar?: ReactNode; children: ReactNode }) {
  const { depth } = useCurrentRoute()
  const scroll = useRef<HTMLDivElement>(null)
  return (
    <div className="page">
      <div className="page-bar drag">
        {depth > 0 && (
          <button className="glass-button icon no-drag" onClick={() => router.pop()} aria-label="Back">
            <ChevronLeft size={20} />
          </button>
        )}
        <div className="page-toolbar no-drag">{toolbar}</div>
      </div>
      <div className="page-scroll" ref={scroll}>
        <ScrollContext.Provider value={scroll}>
        {title && <h1 className="large-title page-title">{title}</h1>}
        {children}
        </ScrollContext.Provider>
      </div>
    </div>
  )
}
