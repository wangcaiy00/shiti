import type { Illustration } from './paperTypes'

// Reusable line art. Positions, viewing angles, contents and labels belong to the
// transcription. Only these local paths and validated numeric points are drawn.
const art: Record<string, string> = {
  bird: 'M58 42 Q64 52 75 49 Q87 48 87 34 C88 18 78 10 67 12 L63 6 Q57 8 58 16 L52 14 Q49 21 55 27 Q47 26 58 42 Z M83 30 Q95 31 98 41 Q89 37 82 44 Q77 38 83 30 Z M57 35 Q45 34 31 23 Q16 10 4 20 Q5 25 29 37 L32 48 Q21 40 23 48 Q26 56 43 59 M10 19 L34 31 M20 20 L39 31 M39 46 C34 53 40 71 44 66 Q47 80 51 72 Q54 87 58 78 Q62 94 65 82 Q70 95 70 78 L68 60 Q65 46 49 45 M68 58 Q77 72 80 68 L76 58 Q88 74 84 61 L75 49',
  snail:
    'M25 72 Q39 23 71 24 C110 24 103 78 71 81 Q42 89 25 72 Z M29 68 Q44 83 55 71 C67 59 50 54 52 65 Q54 70 58 66 M28 69 Q39 43 20 43 Q5 42 6 57 Q8 68 21 60 Q4 72 6 85 Q10 97 36 86 Q44 82 60 87 Q80 92 87 75 M14 43 Q16 30 9 22 M23 43 Q30 30 25 21 M8 56 Q14 58 17 54 M7 80 Q10 82 15 78 M10 87 Q16 88 22 83',
  cat: 'M28 23 Q21 15 29 3 L40 10 Q51 6 61 11 L75 4 Q78 16 72 24 Q79 27 75 33 L80 35 Q77 41 63 43 L67 67 Q81 78 63 78 C61 90 30 89 25 82 Q17 69 31 57 L41 43 Q26 41 25 36 L20 34 L26 31 Q21 26 28 23 Z M28 23 Q30 13 40 10 M61 11 Q70 13 72 24 M26 64 Q14 66 22 79 Q22 94 42 93 Q57 92 64 98 Q61 89 46 89 Q33 89 32 82 M38 70 Q55 59 62 71 L63 78 M52 65 L53 59',
  rabbit:
    'M34 39 C8 2 33 -15 45 33 Q50 31 56 33 C65 -13 94 0 67 40 Q94 68 59 74 Q77 82 69 92 L28 92 Q23 79 39 74 Q9 65 34 39 Z M42 58 Q47 70 52 58 Q56 69 61 58 M45 54 L53 54 L49 58 Z',
  fish: 'M72 49 C60 16 17 19 4 48 C21 77 57 80 72 49 L96 26 Q84 48 96 72 Z M30 29 Q45 50 30 69 M44 46 Q49 53 59 43 M46 26 Q68 11 61 32',
  apple:
    'M50 25 C82 3 110 33 86 74 Q76 100 50 90 Q23 100 12 72 C-3 23 22 10 50 25 Z M50 25 L55 3 M51 16 Q27 21 29 3 Q43 2 51 16 Z',
  tree: 'M41 72 C5 89 -3 50 18 45 Q7 22 33 23 Q49 -10 69 21 Q96 24 82 46 Q110 81 58 71 L62 97 L38 97 Z M41 72 L41 46 M58 71 L58 47',
  star: 'M50 3 L62 36 L97 38 L69 59 L79 94 L50 74 L21 94 L31 59 L3 38 L38 36 Z',
  cube: 'M3 25 H73 V97 H3 Z M3 25 L28 3 H97 V75 L73 97 M73 25 L97 3',
  cylinder: 'M6 16 C6 -2 94 -2 94 16 C94 35 6 35 6 16 Z M6 16 V84 C6 102 94 102 94 84 V16',
  triangle: 'M50 2 L98 98 H2 Z',
}
function house(ctx: CanvasRenderingContext2D, item: Illustration) {
  const { view = 'perspective', chimney = 'left', door = 'none' } = item
  const path = (s: string) => ctx.stroke(new Path2D(s))
  if (view === 'top') {
    path('M2 2 H98 V98 H2 Z M2 2 L98 98 M98 2 L2 98')
    if (chimney !== 'none') {
      const x = chimney === 'right' ? 82 : 18
      ctx.strokeRect(x - 6, 41, 12, 18)
      ctx.beginPath()
      ctx.ellipse(x, 50, 4.6, 6.5, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
    return
  }
  const side = view === 'perspective'
  if (side && door === 'left') {
    ctx.translate(100, 0)
    ctx.scale(-1, 1)
  }
  if (chimney !== 'none') {
    ctx.save()
    const flip = (chimney === 'right') !== (side && door === 'left')
    if (flip) {
      ctx.translate(100, 0)
      ctx.scale(-1, 1)
    }
    path(
      side
        ? 'M23 30 V15 H29 V24 M23 15 L27 12 H33 V20 M29 15 L33 12 M26 12 V3 H29 V12'
        : 'M18 35.7 V16 H28 V26.1 M20 16 V2 H26 V16',
    )
    ctx.restore()
  }
  if (side) {
    path('M2 51 L48 5 L90 51 Z M48 5 L99 37 L90 51 M8 51 V98 H80 V51 M80 98 L95 77 V44 M8 87 H80')
    if (door === 'right' || door === 'left') path('M86 90 V70 L91 63 V83 M80 87 L86 79 M91 72 L95 66')
    else path('M80 87 L95 66')
  } else path('M2 51 L50 5 L98 51 Z M9 51 V98 H91 V51')
  const front = door === 'front' || (!side && door !== 'none')
  if (front) {
    const x = side ? 44 : 50,
      a = side ? 8 : 9,
      b = side ? 80 : 91
    path('M' + (x - 11) + ' 98 V69 h22 V98 M' + a + ' 86 H' + (x - 11) + ' M' + (x + 11) + ' 86 H' + b)
  } else if (!side) path('M9 86 H91')
}

const aspect: Record<string, number> = {
  bird: 1.28,
  cat: 0.69,
  snail: 1.34,
  fish: 1.5,
  rabbit: 0.78,
  star: 1,
  square: 1,
  circle: 1,
  clock: 1,
  dot: 1,
  apple: 1,
  tree: 0.9,
}
export function drawObject(
  ctx: CanvasRenderingContext2D,
  item: Illustration,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number,
  opts?: { fillCircle?: boolean; haloLabel?: boolean },
) {
  const { icon } = item
  const ratio = aspect[icon]
  if (ratio) {
    const width = Math.min(w, h * ratio),
      height = width / ratio
    x += (w - width) / 2
    y += (h - height) / 2
    w = width
    h = height
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(0.65, size * 0.052)
  if (icon === 'lines') {
    for (const coords of item.paths || []) {
      ctx.beginPath()
      for (let i = 0; i < coords.length; i += 2) {
        const px = (coords[i] * w) / 1000,
          py = (coords[i + 1] * h) / 1000
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.stroke()
    }
  } else if (icon === 'label') {
    const fontSize = Math.min(size * 0.96, Math.max(size * 0.68, 0.88 * h))
    ctx.font = fontSize + 'px "Times New Roman","SimSun","Songti SC",serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    if (opts?.haloLabel) {
      ctx.save()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = Math.max(3, fontSize * 0.28)
      ctx.lineJoin = 'round'
      ctx.strokeText(item.text || '', w / 2, h / 2, w * 1.4)
      ctx.restore()
    }
    ctx.fillText(item.text || '', w / 2, h / 2, w * 1.4)
  } else {
    ctx.scale(w / 100, h / 100)
    ctx.lineWidth = Math.max(1.05, Math.min(3.15, (size * 5.4) / Math.sqrt(w * h)))
    function dot(cx: number, cy: number, r: number, fill = true) {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, 2 * Math.PI)
      if (fill) ctx.fill()
      else {
        if (opts?.fillCircle) {
          ctx.save()
          ctx.fillStyle = '#fff'
          ctx.fill()
          ctx.restore()
        }
        ctx.stroke()
      }
    }
    if (icon === 'house') house(ctx, item)
    else if (icon === 'rect' || icon === 'square') ctx.strokeRect(1, 1, 98, 98)
    else if (icon === 'circle' || icon === 'dot') dot(50, 50, 48, icon === 'dot')
    else if (icon === 'clock') {
      dot(50, 50, 48, false)
      ctx.font = '10px Arial'
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      for (let i = 1; i <= 12; i++)
        ctx.fillText(
          String(i),
          50 + Math.sin((i * Math.PI) / 6) * 39,
          50 - Math.cos((i * Math.PI) / 6) * 39,
        )
      const [hrs, mins] = (item.text || '').split(/[:：]/).map(Number)
      if (Number.isFinite(hrs + mins))
        for (const [a, len] of [
          [((hrs + mins / 60) * Math.PI) / 6, 22],
          [(mins * Math.PI) / 30, 32],
        ]) {
          ctx.beginPath()
          ctx.moveTo(50, 50)
          ctx.lineTo(50 + len * Math.sin(a), 50 - len * Math.cos(a))
          ctx.stroke()
        }
    } else if (Object.hasOwn(art, icon)) {
      if (
        (icon === 'bird' && item.facing === 'left') ||
        (['snail', 'fish', 'cat'].includes(icon) && item.facing === 'right')
      ) {
        ctx.translate(100, 0)
        ctx.scale(-1, 1)
      }
      ctx.stroke(new Path2D(art[icon]))
      if (icon === 'bird') dot(73, 28, 4.6)
      if (icon === 'snail') {
        dot(9, 22, 3.8)
        dot(25, 21, 3.8)
      }
      if (icon === 'fish') dot(20, 42, 3.5)
      if (icon === 'rabbit') {
        dot(39, 48, 3)
        dot(62, 48, 3)
      }
      if (icon === 'cat' && item.facing !== 'back') {
        dot(39, 27, 2.8)
        dot(59, 27, 2.8)
        ctx.stroke(new Path2D('M45 33 Q49 37 53 33 M31 32 L16 30 M66 32 L81 30'))
      }
    }
  }
  ctx.restore()
}

/**
 * Render a complete figure block with clean z-ordering (lines -> shapes -> labels),
 * smart vertex snapping for station/route diagrams (connecting hollow circles cleanly
 * without line-through-circle or line-through-label collisions), and white halos on labels.
 */
export function drawFigure(
  ctx: CanvasRenderingContext2D,
  items: Illustration[],
  x: number,
  y: number,
  w: number,
  h: number,
  size: number,
) {
  const hasLines = items.some((it) => it.icon === 'lines')
  const lineItems = items.filter((it) => it.icon === 'lines')
  const shapeItems = items.filter((it) => it.icon !== 'lines' && it.icon !== 'label')
  const labelItems = items.filter((it) => it.icon === 'label')

  // Detect route/station diagrams: >= 3 small hollow circle nodes + lines + labels
  // (e.g. "A市—B市—C市—D市—E市" train route diagrams).
  const smallCircles = shapeItems
    .filter((it) => it.icon === 'circle' && it.box[2] - it.box[0] <= 120 && it.box[3] - it.box[1] <= 240)
    .map((it) => ({
      item: it,
      cx: (it.box[0] + it.box[2]) / 2,
      cy: (it.box[1] + it.box[3]) / 2,
      r: Math.min((w * (it.box[2] - it.box[0])) / 2000, (h * (it.box[3] - it.box[1])) / 2000),
    }))
  const isRouteMap =
    hasLines &&
    smallCircles.length >= 3 &&
    shapeItems.every((it) => it.icon === 'circle' || it.icon === 'dot') &&
    labelItems.length >= smallCircles.length - 1

  if (isRouteMap) {
    const stations = [...smallCircles].sort((a, b) => a.cx - b.cx)
    const nodeRadius = Math.max(size * 0.24, Math.min(size * 0.42, stations[0].r || size * 0.3))
    // 1. Draw a clean double-track/solid route line passing through every station center in order.
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111'
    ctx.lineWidth = Math.max(1.2, size * 0.08)
    ctx.beginPath()
    stations.forEach((st, idx) => {
      const px = x + (w * st.cx) / 1000,
        py = y + (h * st.cy) / 1000
      if (idx === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    })
    ctx.stroke()

    // 2. Draw crisp white-filled hollow circles centered on each station.
    for (const st of stations) {
      const px = x + (w * st.cx) / 1000,
        py = y + (h * st.cy) / 1000
      ctx.beginPath()
      ctx.arc(px, py, nodeRadius, 0, 2 * Math.PI)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.lineWidth = Math.max(1.1, size * 0.075)
      ctx.strokeStyle = '#111'
      ctx.stroke()
    }

    // 3. Draw each label cleanly positioned directly below its nearest station (never crossed by lines).
    const labelSize = size * 0.92
    ctx.font = labelSize + 'px "Times New Roman","SimSun","Songti SC",serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (const lb of labelItems) {
      const lcx = (lb.box[0] + lb.box[2]) / 2,
        lcy = (lb.box[1] + lb.box[3]) / 2
      let nearest = stations[0]
      let best = Infinity
      for (const st of stations) {
        const d = Math.hypot(st.cx - lcx, st.cy - lcy)
        if (d < best) {
          best = d
          nearest = st
        }
      }
      const lx = best < 180 ? x + (w * nearest.cx) / 1000 : x + (w * lcx) / 1000
      const ly =
        best < 180
          ? y + (h * nearest.cy) / 1000 + nodeRadius + size * 0.24
          : y + (h * lb.box[1]) / 1000
      ctx.save()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = Math.max(3, labelSize * 0.26)
      ctx.lineJoin = 'round'
      ctx.strokeText(lb.text || '', lx, ly)
      ctx.restore()
      ctx.fillStyle = '#111'
      ctx.fillText(lb.text || '', lx, ly)
    }
    ctx.restore()
    return
  }

  // General figure rendering: lines first, then shapes (with white-filled circles when lines exist), then labels on top!
  const renderList = [...lineItems, ...shapeItems, ...labelItems]
  for (const item of renderList) {
    const [l, t, r, bottom] = item.box
    const ax = x + (w * l) / 1000,
      ay = y + (h * t) / 1000,
      aw = (w * (r - l)) / 1000,
      ah = (h * (bottom - t)) / 1000
    drawObject(ctx, item, ax, ay, aw, ah, size, {
      fillCircle: hasLines,
      haloLabel: hasLines,
    })
  }
}
