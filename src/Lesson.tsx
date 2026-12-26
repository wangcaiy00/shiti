import { useEffect, useRef, useState } from 'react'
import { Play, Pause, ChevronRight, ChevronLeft, RotateCcw, LoaderCircle, Lightbulb } from 'lucide-react'
import { api, useAccount } from './Account'
import { ImageLightbox, Popup } from './common'
import { imageOf, questionCanvas } from './image'
import type { Page, Question } from './model'
import { mathSteps, type Explanation } from './mathSteps'

function NumberLine({ values, step }: { values: number[]; step: number }) {
  const lo = Math.min(...values),
    hi = Math.max(...values),
    span = hi - lo
  const x = (n: number) => (span ? 54 + (492 * (n - lo)) / span : 300)
  const shown = values.slice(0, step + 1)
  const ticks = span <= 30 ? Array.from({ length: span + 1 }, (_, i) => lo + i) : values
  return (
    <svg className="number-line" viewBox="0 0 600 176" aria-label="数线演示">
      <path d="M20 114 H580 l-10 -6 M580 114 l-10 6" stroke="#859ab9" strokeWidth={2} fill="none" />
      {ticks.map((n, i) => (
        <path key={i} d={'M' + x(n) + ' 106 v16'} stroke="#859ab9" strokeWidth={1.6} />
      ))}
      {shown.slice(1).map((n, i) => {
        const a = shown[i],
          b = n,
          mid = (x(a) + x(b)) / 2,
          dir = b > a ? 1 : -1
        if (a === b) return null
        return (
          <g key={i}>
            <path
              className="jump-path"
              d={'M' + x(a) + ' 103 Q' + mid + ' -5 ' + x(b) + ' 103'}
              pathLength={1}
              fill="none"
              stroke="#316afa"
              strokeWidth={3.5}
              strokeLinecap="round"
            />
            <path
              className="jump-end"
              d={'M' + x(b) + ' 103 l' + -dir * 10 + ' -6 l' + dir * 13 + ' -4 Z'}
              fill="#316afa"
            />
            <text x={mid} y={33} textAnchor="middle" fontSize="21" fill="#2555cc">
              {b > a ? '+' : ''}
              {b - a}
            </text>
          </g>
        )
      })}
      {shown.map((n, i) => (
        <g key={i}>
          <circle cx={x(n)} cy={114} r="6" fill={shown.length - 1 === i ? '#05a681' : '#316afa'} />
          <text
            x={x(n)}
            y={
              i === 1 && (Math.abs(x(n) - x(shown[0])) < 50 || Math.abs(x(n) - x(values[2])) < 50)
                ? 169
                : 146
            }
            fontSize="21"
            textAnchor="middle"
            fill="#162d5c"
          >
            {n}
          </text>
        </g>
      ))}
    </svg>
  )
}
function Groups({ numbers, step }: { numbers: [number, number]; step: number }) {
  const [n, count] = numbers
  return (
    <div className="demo-groups" aria-label="分组演示">
      {Array.from({ length: n }, (_, i) => (
        <div className="demo-group" key={i}>
          {Array.from({ length: count }, (_, k) => (
            <i
              key={k}
              className={step || !i ? 'filled' : ''}
              style={{ animationDelay: (i * count + k) * 16 + 'ms' }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
function Matching({ pairs, step, last }: { pairs: [string, string][]; step: number; last: number }) {
  const n = pairs.length,
    visible = step === last ? n : Math.min(step + 1, n)
  const right = pairs.map((p) => p[1]).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  const order = pairs.map(
    (p, i) => right.indexOf(p[1]) + pairs.slice(0, i).filter((q) => q[1] === p[1]).length,
  )
  return (
    <div
      className="demo-match"
      aria-label="配对连线演示"
      style={{ gridTemplateRows: 'repeat(' + n + ', minmax(42px, auto))' }}
    >
      {pairs.map((p, i) => (
        <span key={i} style={{ gridColumn: 1, gridRow: i + 1 }}>
          {p[0]}
        </span>
      ))}
      <svg
        viewBox={'0 0 200 ' + 50 * n}
        preserveAspectRatio="none"
        style={{ gridRow: '1 / ' + (n + 1) }}
      >
        {pairs.map((_, i) => (
          <g key={i}>
            <circle cx={5} cy={25 + i * 50} r={4} fill="#285ecc" />
            <circle cx={195} cy={25 + i * 50} r={4} fill="#285ecc" />
            {i < visible && (
              <path
                className="jump-path"
                d={'M5 ' + (25 + 50 * i) + ' L195 ' + (25 + 50 * order[i])}
                stroke={['#316afa', '#0b9578', '#b7730a'][i % 3]}
                strokeWidth="2.8"
                pathLength={1}
              />
            )}
          </g>
        ))}
      </svg>
      {right.map((s, i) => (
        <span key={i} style={{ gridColumn: 3, gridRow: i + 1 }}>
          {s}
        </span>
      ))}
    </div>
  )
}
function Player({ data, local }: { data: Explanation; local: boolean }) {
  const [step, select] = useState(0),
    [play, toggle] = useState(false)
  const last = data.steps.length - 1,
    part = data.steps[step]
  const activeStepRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeStepRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [step])
  useEffect(() => {
    if (!play) return
    if (step === last) {
      toggle(false)
      return
    }
    const t = setTimeout(() => select(step + 1), Math.max(3300, part.body.length * 210))
    return () => clearTimeout(t)
  }, [step, play])
  function seek(n: number) {
    toggle(false)
    select(n)
  }
  return (
    <div className="lesson-player">
      <div className="bar lesson-header">
        <h3>
          <Lightbulb />
          {data.title}
        </h3>
        <small>{local ? '本机计算' : '模型解答 · 已二次核验'}</small>
      </div>
      <div className="lesson-track">
        {data.steps.map((p, i) => (
          <button
            ref={step === i ? activeStepRef : undefined}
            className={step === i ? 'current-step' : step > i ? 'past-step' : ''}
            key={i}
            onClick={() => seek(i)}
            aria-current={step === i ? 'step' : undefined}
          >
            <b>{i + 1}</b>
            {p.title}
          </button>
        ))}
      </div>
      <div className="lesson-board">
        {data.jumps && <NumberLine values={data.jumps} step={step} />}
        {data.groups && <Groups numbers={data.groups} step={step} />}
        {!!data.pairs.length && <Matching pairs={data.pairs} step={step} last={last} />}
        <section key={step} aria-live="polite">
          {part.formula && <div className="lesson-formula">{part.formula}</div>}
          <p>{part.body}</p>
          {step === last && <div className="lesson-final">参考答案　{data.answer}</div>}
        </section>
      </div>
      <div className="lesson-nav">
        <button className="secondary small" disabled={!step} onClick={() => seek(step - 1)}>
          <ChevronLeft />
          上一步
        </button>
        <button
          className="primary small"
          onClick={() => {
            if (step === last) select(0)
            toggle(!play)
          }}
        >
          {step === last ? <RotateCcw /> : play ? <Pause /> : <Play />}
          {step === last ? '重播' : play ? '暂停' : '播放讲解'}
        </button>
        <button className="secondary small" disabled={step === last} onClick={() => seek(step + 1)}>
          下一步
          <ChevronRight />
        </button>
      </div>
      <p className="lesson-tip">
        第 {step + 1} / {data.steps.length} 步 ·{' '}
        {local ? '请对照原题确认算式。' : '模型可能出错，遇到疑问请核对原题。'}
      </p>
    </div>
  )
}
export function Lesson({
  image,
  prompt,
  pages,
  rect,
  entryUrl,
  close,
}: {
  image?: string
  entryUrl?: string
  prompt: string
  pages?: Page[]
  rect?: Question
  close: () => void
}) {
  const session = useAccount()
  const [src, setSrc] = useState(image)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [explain, setExplain] = useState<Explanation | undefined>(() => mathSteps(prompt))
  const [err, setError] = useState(''),
    [turn, retry] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    async function load() {
      let url =
        image ||
        (pages && rect
          ? (await questionCanvas(pages, rect, true)).toDataURL('image/jpeg', 0.96)
          : undefined)
      if (entryUrl) {
        const img = await imageOf(entryUrl)
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        c.getContext('2d')!.drawImage(img, 0, 0)
        url = c.toDataURL('image/jpeg', 0.96)
      }
      setSrc(url)
      if (explain || ctrl.signal.aborted) return
      if (!session?.ai?.vision || !url) {
        setError('这道题需要已配置的视觉模型。简单四则算式可直接在本机讲解。')
        return
      }
      setExplain(await api<Explanation>('ai/lesson', 'POST', { url, prompt }, ctrl.signal))
    }
    load().catch((e) => {
      if (!ctrl.signal.aborted) setError(e.message)
    })
    return () => ctrl.abort()
  }, [turn])
  return (
    <Popup title="分步讲解" close={close} wide>
      {src && (
        <button
          type="button"
          className="img-zoom-btn"
          title="点击放大查看题图"
          onClick={() => setPreviewOpen(true)}
        >
          <img className="lesson-image" alt="本题题图" src={src} />
        </button>
      )}
      {explain ? (
        <Player data={explain} local={!!mathSteps(prompt)} />
      ) : err ? (
        <div role="alert" className="warning">
          {err}{' '}
          <button
            onClick={() => {
              setError('')
              retry(turn + 1)
            }}
          >
            重试
          </button>
        </div>
      ) : (
        <div className="blank-progress" role="status">
          <LoaderCircle className="spin" />
          正在读题、解答并核验步骤…
        </div>
      )}
      {previewOpen && src && (
        <ImageLightbox src={src} title="本题原图" close={() => setPreviewOpen(false)} />
      )}
    </Popup>
  )
}
