import { useEffect, useRef } from 'react'
import type { PlannedMix, AutoMixTrackSummary } from '@/core/automix/plan'
import { evaluateCurve } from '@/core/automix/mixSession'
import { usePlayer } from '@/core/playback/playerEngine'

interface AutoMixTimelineProps {
  mix: PlannedMix
  summaryA?: AutoMixTrackSummary
  summaryB?: AutoMixTrackSummary
  isVisible: boolean
}

export function AutoMixTimeline({ mix, summaryA, summaryB, isVisible }: AutoMixTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !isVisible) return

    let animationFrameId: number | undefined
    let isCancelled = false

    const render = () => {
      if (isCancelled || document.hidden || !canvas) return

      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        if (!document.hidden && isVisible) {
          animationFrameId = requestAnimationFrame(render)
        }
        return
      }

      const dpr = window.devicePixelRatio || 1
      const width = rect.width
      const height = rect.height

      const targetCanvasWidth = Math.round(width * dpr)
      const targetCanvasHeight = Math.round(height * dpr)
      if (canvas.width !== targetCanvasWidth || canvas.height !== targetCanvasHeight) {
        canvas.width = targetCanvasWidth
        canvas.height = targetCanvasHeight
      }

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, width, height)

      const a = mix.plan.a
      const b = mix.plan.b
      if (!a || !b) {
        ctx.restore()
        return
      }

      const before = 14.0
      const after = 14.0
      const rateA = a.rate ?? 1
      const rateB = b.rate ?? 1
      const overlap = ((a.stop ?? a.start) - a.start) / rateA
      const t0 = -before
      const t1 = overlap + after

      const x = (t: number): number => ((t - t0) / (t1 - t0)) * width
      const base = height - 18

      // 1. Shaded Overlap Band (white 6%)
      const bandX = x(0)
      const bandW = Math.max(x(overlap) - bandX, 1)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
      drawRoundedRect(ctx, bandX, 0, bandW, base, 6)
      ctx.fill()

      // Accent color from CSS var or fallback
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#FA2D48'

      // 2. Outgoing Deck A Envelope
      drawDeckEnvelope({
        ctx,
        width,
        base,
        x,
        realRange: [t0, overlap],
        media: (r) => a.start + r * rateA,
        summary: summaryA,
        gainFrames: a.gain,
        color: accent
      })

      // 3. Incoming Deck B Envelope
      drawDeckEnvelope({
        ctx,
        width,
        base,
        x,
        realRange: [0, t1],
        media: (r) => b.start + r * rateB,
        summary: summaryB,
        gainFrames: b.gain,
        color: '#FFFFFF'
      })

      // 4. Dashed Markers
      const handoff = ((a.handoff ?? a.start) - a.start) / rateA
      drawMarker(ctx, x(0), base, 'Next in')
      if (mix.plan.mode === 'beatmatch') {
        drawMarker(ctx, x(handoff), base, 'Bass swap')
      }
      drawMarker(ctx, x(overlap), base, 'Now out')

      // 5. Playhead
      const s = usePlayer.getState()
      const current = s.queue[s.index]
      let playhead: number | null = null
      if (current?.id === mix.from.id) {
        playhead = (s.currentTime - a.start) / rateA
      } else if (current?.id === mix.to.id) {
        playhead = (s.currentTime - b.start) / rateB
      }

      if (playhead !== null && playhead >= t0 && playhead <= t1) {
        const px = x(playhead)
        ctx.beginPath()
        ctx.moveTo(px, 0)
        ctx.lineTo(px, base)
        ctx.strokeStyle = accent
        ctx.lineWidth = 2
        ctx.setLineDash([])
        ctx.stroke()

        // Circular dot at top of playhead
        ctx.beginPath()
        ctx.arc(px, 3, 4, 0, Math.PI * 2)
        ctx.fillStyle = accent
        ctx.fill()
      }

      ctx.restore()

      // Continue rAF loop only while open and document visible
      if (!isCancelled && isVisible && !document.hidden) {
        animationFrameId = requestAnimationFrame(render)
      }
    }

    const onVisibilityChange = () => {
      if (!document.hidden && isVisible && !animationFrameId) {
        animationFrameId = requestAnimationFrame(render)
      } else if (document.hidden && animationFrameId) {
        cancelAnimationFrame(animationFrameId)
        animationFrameId = undefined
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    animationFrameId = requestAnimationFrame(render)

    return () => {
      isCancelled = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId)
        animationFrameId = undefined
      }
    }
  }, [mix, summaryA, summaryB, isVisible])

  return (
    <div className="automix-timeline-card">
      <div className="automix-section-heading">The transition</div>
      <canvas ref={canvasRef} className="automix-timeline-canvas" />
      <div className="automix-timeline-legend">
        <div>
          <span className="automix-legend-dot" style={{ background: 'var(--accent, #FA2D48)' }} />
          <span>{mix.from.title}</span>
        </div>
        <div>
          <span className="automix-legend-dot" style={{ background: '#FFFFFF' }} />
          <span>{mix.to.title}</span>
        </div>
      </div>
    </div>
  )
}

interface DeckEnvelopeOptions {
  ctx: CanvasRenderingContext2D
  width: number
  base: number
  x: (t: number) => number
  realRange: [number, number]
  media: (real: number) => number
  summary?: AutoMixTrackSummary
  gainFrames: [number, number][]
  color: string
}

function drawDeckEnvelope({
  ctx,
  base,
  x,
  realRange,
  media,
  summary,
  gainFrames,
  color
}: DeckEnvelopeOptions) {
  const steps = 140
  const topPoints: [number, number][] = []
  const ref = summary?.refDb ?? -8

  for (let k = 0; k <= steps; k++) {
    const real = realRange[0] + (realRange[1] - realRange[0]) * (k / steps)
    const m = media(real)
    const loudness = summary ? levelInSummary(summary, m, ref) : 0.6
    const g = evaluateCurve(gainFrames, m, 1.0)
    const px = x(real)
    const py = base - loudness * g * (base - 8)
    topPoints.push([px, py])
  }

  if (topPoints.length < 2) return

  // Filled shaded area
  ctx.beginPath()
  ctx.moveTo(topPoints[0][0], base)
  for (const [px, py] of topPoints) {
    ctx.lineTo(px, py)
  }
  ctx.lineTo(topPoints[topPoints.length - 1][0], base)
  ctx.closePath()

  const grad = ctx.createLinearGradient(0, 0, 0, base)
  grad.addColorStop(0, colorWithAlpha(color, 0.55))
  grad.addColorStop(1, colorWithAlpha(color, 0.08))
  ctx.fillStyle = grad
  ctx.fill()

  // Outline curve
  ctx.beginPath()
  ctx.moveTo(topPoints[0][0], topPoints[0][1])
  for (let i = 1; i < topPoints.length; i++) {
    ctx.lineTo(topPoints[i][0], topPoints[i][1])
  }
  ctx.strokeStyle = colorWithAlpha(color, 0.9)
  ctx.lineWidth = 1.5
  ctx.setLineDash([])
  ctx.stroke()
}

function drawMarker(ctx: CanvasRenderingContext2D, px: number, base: number, label: string) {
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(px, 4)
  ctx.lineTo(px, base)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.stroke()

  ctx.font = '600 10px sans-serif'
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)'
  ctx.textAlign = 'center'
  ctx.fillText(label, px, base + 12)
  ctx.restore()
}

function levelInSummary(summary: AutoMixTrackSummary, t: number, ref: number): number {
  if (t < 0 || t > summary.duration) return 0
  if (!summary.bars || summary.bars.length === 0) return 0.6

  // Find last bar at or before t
  let selected = summary.bars[0]
  for (let i = summary.bars.length - 1; i >= 0; i--) {
    if (summary.bars[i].t <= t) {
      selected = summary.bars[i]
      break
    }
  }

  const db = selected.db
  return Math.min(Math.max((db - (ref - 30)) / 30, 0.03), 1)
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h)
}

function colorWithAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const c = color.slice(1)
    if (c.length === 6) {
      const r = parseInt(c.slice(0, 2), 16)
      const g = parseInt(c.slice(2, 4), 16)
      const b = parseInt(c.slice(4, 6), 16)
      return `rgba(${r}, ${g}, ${b}, ${alpha})`
    }
  }
  if (color.startsWith('rgb')) {
    return color.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`)
  }
  return color
}
