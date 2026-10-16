/**
 * SVG filters referenced by `backdrop-filter: url(#km-refract)` in glass.css. The displacement map is
 * neutral (128) in the middle and ramps toward the edges, so the backdrop bends near the rim like a lens:
 * the look of Apple's Liquid Glass without any blur stacks drawn by hand.
 */
function edgeMap(edge: number): string {
  const lo = edge
  const hi = 100 - edge
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256' viewBox='0 0 256 256' preserveAspectRatio='none'>
<defs>
<linearGradient id='r' x1='0' x2='1' y1='0' y2='0'><stop offset='0%' stop-color='#000'/><stop offset='${lo}%' stop-color='#800000'/><stop offset='${hi}%' stop-color='#800000'/><stop offset='100%' stop-color='#f00'/></linearGradient>
<linearGradient id='g' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stop-color='#000'/><stop offset='${lo}%' stop-color='#008000'/><stop offset='${hi}%' stop-color='#008000'/><stop offset='100%' stop-color='#0f0'/></linearGradient>
</defs>
<rect width='256' height='256' fill='url(#r)'/>
<rect width='256' height='256' fill='url(#g)' style='mix-blend-mode:screen'/>
</svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

function Refract({ id, edge, scale }: { id: string; edge: number; scale: number }) {
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feImage href={edgeMap(edge)} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
      <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" />
    </filter>
  )
}

export function GlassFilters() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <Refract id="km-refract" edge={18} scale={28} />
      <Refract id="km-refract-strong" edge={12} scale={44} />
    </svg>
  )
}

/** Moves the interactive glass highlight with the pointer (Apple's touch bloom). */
export function trackGlassPointer(e: React.PointerEvent<HTMLElement>): void {
  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`)
  e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`)
}
