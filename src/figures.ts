import type { Illustration } from './paperTypes'

// Reusable line art. Positions, viewing angles, contents and labels belong to the
// transcription. Only these local paths and validated numeric points are drawn.
const art: Record<string, string> = {
  kickBall:'M38 5a11 11 0 1 0 .1 0 M38 29l-8 28-18 33 M31 57l20 9 15-11 M12 39l23-5 22 15 M80 61a14 14 0 1 0 .1 0 M77 71l7 1 2 7-6 4-6-4Z',
  swimmer:'M68 29a12 12 0 1 0 .1 0 M6 57l37-17 16 14 M20 50l16-32 19 9 M5 65q11-11 22 0t22 0t22 0t22 0 M5 81q11-11 22 0t22 0t22 0t22 0',
  skipping:'M50 12a10 10 0 1 0 .1 0 M50 33v25l-14 12 8 10 M50 58l14 12-7 10 M20 50l30-11 30 11 M20 50C-25 114 125 114 80 50',
  kickShuttle:'M38 4a11 11 0 1 0 .1 0 M38 28l8 30-11 35 M46 58l17-5 18 9 M10 40l31-6 24 5 M78 41l-8-20 10 7 8-11-4 24z M78 44h6',
  pear:'M50 24 Q65 16 70 40 Q74 51 85 62 Q102 94 52 97 Q2 97 15 65 Q28 49 31 34 Q35 17 50 24 Z M50 23 L55 5 Q75 3 77 16 L55 16',
  orange:'M50 14 Q97 14 97 57 Q97 99 50 99 Q3 99 3 57 Q3 14 50 14 Z M50 14 L56 2 M55 12 Q80 0 83 16 Z',
  banana:'M13 13 Q30 76 68 65 Q90 54 94 21 L100 25 Q98 80 60 94 Q20 100 4 19 Z M14 32 Q30 84 63 77',
  watermelon:'M5 20 H95 Q90 86 50 93 Q10 86 5 20 Z M10 36 H90 M25 50 l3 8 M50 51 l3 8 M75 50 l-3 8',
  strawberry:'M15 32 Q50 15 85 32 Q91 60 50 95 Q9 60 15 32 Z M15 29 L37 30 L43 6 L54 29 L74 15 L85 32 M35 50 l3 6 M62 49 l3 6 M50 70 l3 6',
  dog:'M24 23 Q9 18 7 44 Q10 64 27 52 M76 23 Q91 18 93 44 Q90 64 73 52 M25 21 Q50 1 75 21 L79 54 Q66 86 50 86 Q34 86 21 54 Z M37 42 h1 M63 42 h1 M45 56 h10 L50 61 Z M50 61 v8 M39 72 Q50 78 61 72',
  butterfly:'M49 35 Q10 1 4 28 Q-1 52 41 58 Q4 54 9 80 Q16 100 49 70 L49 35 M51 35 Q90 1 96 28 Q101 52 59 58 Q96 54 91 80 Q84 100 51 70 Z M50 28 V84 M50 30 L39 12 M50 30 L61 12',
  panda:'M21 25 A15 15 0 1 1 39 13 M61 13 A15 15 0 1 1 79 25 M50 10 A45 45 0 1 1 49 100 A45 45 0 1 1 50 10 M24 33 Q15 48 30 57 Q48 57 45 39 Q39 27 24 33 M76 33 Q85 48 70 57 Q52 57 55 39 Q61 27 76 33 M45 64 h10 L50 70 Z M38 77 Q50 85 62 77',
  flower:'M50 30 C27 0 11 26 34 43 C-3 45 11 78 42 59 C26 94 67 96 61 63 C92 80 106 44 68 43 C91 15 65 4 50 30 Z M50 37 A14 14 0 1 0 51 65 A14 14 0 1 0 50 37 M50 65 V99 M50 85 Q26 65 21 86 Q35 98 50 85',
  pencil:'M12 77 L72 8 L92 28 L30 95 L5 99 Z M12 77 L30 95 M63 18 L82 37 M5 99 L15 87',
  eraser:'M12 50 L45 12 L90 53 L56 92 H31 L5 66 Z M25 35 L69 76 M31 92 H97',
  ruler:'M3 30 H97 V70 H3 Z M12 30 V50 M24 30 V45 M36 30 V55 M48 30 V45 M60 30 V55 M72 30 V45 M84 30 V50',
  book:'M50 23 Q23 3 3 12 V85 Q28 77 50 93 Q72 77 97 85 V12 Q77 3 50 23 Z M50 23 V93 M12 32 Q29 28 43 40 M57 40 Q72 28 88 32',
  backpack:'M34 20 V12 Q34 3 50 3 Q66 3 66 12 V20 M12 32 Q12 18 50 18 Q88 18 88 32 V97 H12 Z M24 57 H76 V86 H24 Z M32 28 V49 M68 28 V49',
  pencilcase:'M6 35 Q6 27 20 27 H80 Q94 27 94 35 V75 Q94 83 80 83 H20 Q6 83 6 75 Z M6 45 H94 M20 45 V54',
  cup:'M15 22 H75 L68 91 H22 Z M75 34 Q100 28 97 51 Q95 73 71 68',
  umbrella:'M3 50 Q12 9 50 9 Q88 9 97 50 Q74 35 50 50 Q26 35 3 50 Z M50 9 V3 M50 50 V83 Q50 99 64 92',
  car:'M7 62 L15 44 L30 24 H70 L87 44 L97 62 V80 H3 V62 Z M16 45 H86 M21 80 A12 12 0 1 0 21 81 M78 80 A12 12 0 1 0 78 81 M50 25 V44',
  bus:'M5 13 H93 V80 H5 Z M5 58 H93 M17 23 H35 V49 H17 Z M46 23 H64 V49 H46 Z M74 23 H88 V49 H74 Z M22 80 A10 10 0 1 0 22 81 M76 80 A10 10 0 1 0 76 81',
  train:'M3 31 H70 V75 H3 Z M70 47 H88 L97 60 V75 H70 M12 42 H30 V57 H12 Z M42 42 H60 V57 H42 Z M19 76 A9 9 0 1 0 19 77 M53 76 A9 9 0 1 0 53 77 M83 76 A9 9 0 1 0 83 77 M2 90 H98',
  bike:'M23 65 A20 20 0 1 0 23 66 M79 65 A20 20 0 1 0 79 66 M23 65 L43 27 L58 65 L23 65 L48 42 L76 42 L79 65 M34 27 H51 M76 42 L67 15 H80',
  plane:'M48 5 Q55 2 57 12 L59 37 L98 60 V71 L59 60 L56 82 L72 91 V98 L50 90 L28 98 V91 L44 82 L41 60 L2 71 V60 L41 37 L43 12 Z',
  boat:'M5 66 H95 L78 91 H22 Z M49 65 V5 M49 8 L12 58 H49 M55 18 L88 58 H55 M2 98 Q12 92 22 98 Q32 92 42 98 Q52 92 62 98 Q72 92 82 98 Q92 92 98 98',
  ball:'M50 3 A47 47 0 1 0 50 97 A47 47 0 1 0 50 3 M14 18 Q53 47 86 82 M14 82 Q53 53 86 18',
  sun:'M50 26 A24 24 0 1 0 50 74 A24 24 0 1 0 50 26 M50 2 V18 M50 82 V98 M2 50 H18 M82 50 H98 M16 16 L28 28 M72 72 L84 84 M84 16 L72 28 M28 72 L16 84',
  cloud:'M20 82 Q-4 80 7 61 Q10 47 27 49 Q24 20 47 19 Q66 13 73 38 Q97 31 98 57 Q103 82 80 82 Z',
  snow:'M50 3 V97 M9 26 L91 74 M9 74 L91 26 M36 14 L50 30 L64 14 M36 86 L50 70 L64 86 M10 44 L29 38 L29 18 M90 56 L71 62 L71 82 M10 56 L29 62 L29 82 M90 44 L71 38 L71 18',
  shirt:'M30 10 L10 20 L2 48 L25 55 L30 42 V93 H70 V42 L75 55 L98 48 L90 20 L70 10 Q50 36 30 10 Z',
  shoe:'M5 55 Q25 61 38 13 H61 L66 53 Q76 65 92 67 Q99 70 99 90 H4 Z M5 80 H99 M40 30 H62 M36 41 H64',
  person:'M50 2 A14 14 0 1 0 50 30 A14 14 0 1 0 50 2 M50 30 V64 M50 39 L19 52 M50 39 L81 52 M50 64 L26 97 M50 64 L74 97',
  music:'M28 14 L83 3 V69 Q83 87 65 87 Q49 87 54 74 Q57 66 77 65 V25 L34 36 V86 Q34 99 18 99 Q3 99 8 86 Q12 78 28 79 Z',
  football:'M50 3 A47 47 0 1 0 50 97 A47 47 0 1 0 50 3 M50 32 L67 43 L61 64 H39 L33 43 Z M50 32 V5 M67 43 L94 32 M61 64 L78 88 M39 64 L22 88 M33 43 L6 32',
  basketball:'M50 3 A47 47 0 1 0 50 97 A47 47 0 1 0 50 3 M50 3 V97 M3 50 H97 M14 20 Q65 50 14 80 M86 20 Q35 50 86 80',
  rope:'M8 9 L22 19 L13 32 L1 22 Z M78 19 L92 9 L99 22 L87 32 Z M13 32 Q2 94 50 94 Q98 94 87 32',
  chicken:'M70 47 Q78 11 60 9 L56 3 L49 10 Q36 10 40 28 Q5 30 8 60 Q8 83 46 86 Q75 85 83 64 Z M70 28 L94 38 L70 43 M48 22 h1 M34 86 L30 98 M57 86 L61 98',
  duck:'M21 48 Q34 42 45 55 Q62 49 59 32 Q56 12 76 9 Q97 9 97 25 L99 35 L82 38 Q98 70 75 84 Q19 97 4 68 Z M78 21 h1 M85 26 H99',
  grapes:'M50 18 V2 Q72 2 75 16 M30 22 A14 14 0 1 0 30 50 A14 14 0 1 0 30 22 M59 22 A14 14 0 1 0 59 50 A14 14 0 1 0 59 22 M45 45 A14 14 0 1 0 45 73 A14 14 0 1 0 45 45 M66 49 A13 13 0 1 0 66 75 A13 13 0 1 0 66 49 M52 73 A12 12 0 1 0 52 97 A12 12 0 1 0 52 73',
  carrot:'M31 24 Q57 13 82 38 Q72 60 11 96 Q20 52 31 24 Z M52 23 L51 3 M62 26 L79 5 M69 32 L98 20 M28 53 L40 58 M48 47 L59 51',
  tomato:'M50 24 Q70 7 92 34 Q110 80 50 95 Q-10 80 8 34 Q30 7 50 24 Z M50 24 L50 5 M50 24 L26 16 M50 24 L76 16 M50 24 L37 42 M50 24 L63 42',
  table:'M5 18 H95 V34 H5 Z M14 34 V96 H23 V34 M77 34 V96 H86 V34',
  chair:'M20 5 H72 V52 H87 V66 H18 V5 Z M26 66 V98 M76 66 V98 M26 52 H72',
  bottle:'M38 5 H62 V19 H38 Z M40 19 V32 Q21 39 21 58 V95 H79 V58 Q79 39 60 32 V19 M21 55 H79 M21 78 H79',
  hat:'M15 58 Q15 15 50 15 Q85 15 85 58 M3 58 H97 Q92 82 50 82 Q8 82 3 58 Z M18 47 H82',
  moon:'M68 7 Q23 17 35 62 Q49 93 90 70 Q72 100 38 96 Q1 87 4 51 Q6 10 68 7 Z',
  cone:'M50 4 L4 82 M50 4 L96 82 M4 82 C4 105 96 105 96 82 C96 62 4 62 4 82 Z',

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
  fractionCircle: 1,
  coin: 1,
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
    if (icon === 'fractionCircle') {
      const [n,d]=(item.text||'').split('/').map(Number)
      if(Number.isInteger(n)&&Number.isInteger(d)&&n>=0&&n<=d&&d>=2&&d<=24) {
        ctx.save()
        for(let i=0;i<d;i++){
          const start=-Math.PI/2 + i*2*Math.PI/d,end=start+2*Math.PI/d
          ctx.beginPath();ctx.moveTo(50,50);ctx.arc(50,50,47,start,end);ctx.closePath()
          if(i<n){ctx.fillStyle='#b5b5b5';ctx.fill()}
          ctx.stroke()
        }
        ctx.restore()
      }
    } else if (icon === 'banknote' || icon === 'coin') {
      if (icon === 'banknote') {
        ctx.strokeRect(2, 2, 96, 96)
        ctx.strokeRect(7, 8, 86, 84)
        ctx.font = '10px sans-serif'
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText('学习示意', 50, 24)
      } else dot(50,50,46,false)
      ctx.font = 'bold 33px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(item.text || '', 50, icon === 'banknote' ? 62 : 50, 82)
    } else if (icon === 'house') house(ctx, item)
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
      if (['kickBall','swimmer','skipping','kickShuttle'].includes(icon)) ctx.lineWidth=4.1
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
  preserveOrder = false,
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

  if (isRouteMap && !preserveOrder) {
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
  const renderList = preserveOrder ? items : [...lineItems, ...shapeItems, ...labelItems]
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
