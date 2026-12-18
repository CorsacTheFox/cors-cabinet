import React, { useEffect, useRef } from 'react'
import { onTheme } from './api.js'

/* The logo ring as a slow field: open rings turn around one centre, each with its node in the gap, signals run along them. */
const RINGS = [[.16, .05, 1], [.27, -.034, 2], [.39, .026, 2], [.52, -.019, 3], [.67, .014, 3], [.84, -.01, 4]] // radius, rad/s, signals
const GAP = .62
export default function Backdrop() {
  const ref = useRef()
  useEffect(() => {
    const c = ref.current, g = c.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)')
    let w, h, raf = 0, last = 0, rgb
    const draw = t => {
      const R = Math.max(w, h), cx = w * (w > 900 ? .72 : .82), cy = h * .16
      g.clearRect(0, 0, w, h); g.lineCap = 'round'
      RINGS.forEach(([r, v, n], i) => {
        const rad = r * R, a = t * v + i * 1.9, dir = Math.sign(v)
        g.lineWidth = i % 2 ? 1.25 : 2; g.strokeStyle = 'rgba(' + rgb + ',.2)'; g.beginPath(); g.arc(cx, cy, rad, a + GAP, a - GAP + Math.PI * 2); g.stroke()
        g.fillStyle = 'rgba(' + rgb + ',.5)'; g.beginPath(); g.arc(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 4, 0, 7); g.fill()
        for (let k = 0; k < n; k++) {
          const p = (t * (.045 + i * .004) + k / n + i * .13) % 1, span = Math.PI * 2 - GAP * 2, fade = Math.sin(p * Math.PI)
          const b = dir > 0 ? a + GAP + p * span : a - GAP - p * span, tail = 70 / rad
          for (let s = 0; s < 5; s++) { const q = b - dir * tail * s / 5; g.strokeStyle = 'rgba(' + rgb + ',' + (.55 * fade * (1 - s / 5)) + ')'; g.lineWidth = 2.5; g.beginPath(); g.arc(cx, cy, rad, Math.min(q, q - dir * tail / 5), Math.max(q, q - dir * tail / 5)); g.stroke() }
        }
      })
    }
    const loop = ms => { raf = requestAnimationFrame(loop); if (ms - last < 32) return; last = ms; draw(ms / 1000) }
    const start = () => { cancelAnimationFrame(raf); if (still.matches) draw(40); else raf = requestAnimationFrame(loop) }
    const size = () => { const d = Math.min(2, devicePixelRatio || 1); w = innerWidth; h = innerHeight; c.width = w * d; c.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); start() }
    const off = onTheme(t => { rgb = t === 'dark' ? '110,150,255' : '47,107,255'; if (w) start() })
    size(); addEventListener('resize', size); still.addEventListener('change', start)
    return () => { cancelAnimationFrame(raf); off(); removeEventListener('resize', size); still.removeEventListener('change', start) }
  }, [])
  return <canvas ref={ref} className="backdrop" aria-hidden="true" />
}
