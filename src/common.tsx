import { useRef, useEffect, useState, type ReactNode, type PointerEvent } from 'react'
import { X, ChevronRight, ArrowLeft, ZoomIn, ZoomOut } from 'lucide-react'
import { subjects, type Rect, type Page, type Question, clamp } from './model'
import { drawCrop, imageOf } from './image'

export function Popup({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
      className={wide ? 'wide' : ''}
    >
      <div className="modal-body">
        <div className="bar">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Steps({
  step,
  back,
  title,
  hideSteps = false,
}: {
  step: number
  back?: () => void
  title?: string
  hideSteps?: boolean
}) {
  const labels = ['上传原卷', '核对错题', '存入错题本']
  const heading = title || ['整理试卷与错题', '核对错题', '生成练习卷'][step]
  return (
    <div className="page-head">
      <h1>
        {back && (
          <button className="icon back" onClick={back} title="返回">
            <ArrowLeft />
          </button>
        )}
        {heading}
      </h1>
      {!hideSteps && step < 2 && (
        <ol className="steps">
          {labels.map((s, i) => (
            <li
              key={s}
              className={i <= step ? 'active' : ''}
              aria-current={i === step ? 'step' : undefined}
            >
              <b>{i + 1}</b>
              {s}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
export function Subject({
  value,
  onChange,
  all = false,
}: {
  value: string
  onChange: (s: string) => void
  all?: boolean
}) {
  return (
    <select aria-label="学科" value={value} onChange={(e) => onChange(e.target.value)}>
      {(all
        ? ['全部学科', ...subjects]
        : subjects.includes(value)
          ? subjects
          : [value, ...subjects]
      ).map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  )
}
export function Crop({
  page,
  q,
  clean = false,
  masks = q.masks,
}: {
  page: Page
  q: Question
  clean?: boolean
  masks?: Rect[]
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let stale = false
    imageOf(page.url).then((img) => {
      if (stale) return
      const ctx = canvas.current!.getContext('2d')!
      drawCrop(ctx, img, q, clean, masks)
    })
    return () => {
      stale = true
    }
  }, [page, q, clean, masks])
  return (
    <canvas
      ref={canvas}
      width={Math.max(1, Math.round(page.width * q.w))}
      height={Math.max(1, Math.round(page.height * q.h))}
    />
  )
}
export function Help({ close }: { close: () => void }) {
  return (
    <Popup title="使用帮助" close={close}>
      <div className="tips">
        <h3>1　收卷整理与智能合并</h3>
        <p>
          支持一次上传多张照片或 PDF，也支持几分钟内连续分批上传。启用视觉模型后，系统会根据卷头标题、小学三科（数学/语文/英语）与页码自动合并同一套试卷、排好页序；识别出多套或拿不准时会先弹出预览让你微调。
        </p>
        <h3>2　核对错题并存入错题本</h3>
        <p>
          打开原始试卷后，可拖动选框微调范围、遮盖手写作答、使用「AI 解析」「分步讲解」或「校对文字」。确认无误后点击「存入错题本」，将错题按数学、语文、英语归档积累。
        </p>
        <h3>3　错题本按学科挑题组卷</h3>
        <p>
          进入「错题本」后，顶部按「数学 / 语文 / 英语」独立分栏，杜绝不同学科混在同一张试卷中。可按时间段（近 7 天、近 30 天、本学期或自定义）、知识点与关键词筛选，自由勾选一批错题或一键智能组卷、生成变式小卷，整套导出 A4 PDF 或多页图片包。
        </p>
        <h3>4　三类试卷归档与空白卷</h3>
        <p>
          「试卷归档」按「原始试卷」「错题组卷」「空白试卷」三类清晰存放，每套支持多页管理、调页序、拆分与手动合并。从工作台或任意原始试卷均可生成独立的整套空白试卷。
        </p>
        <p className="info">
          试卷先保存在浏览器，登录后会尝试同步到当前账号服务。错题本按账号保存。可在右上角头像中手动备份和恢复，跨设备查看需要连接同一服务并成功同步。删除原卷不会删除已存入错题本的记录。
        </p>
      </div>
    </Popup>
  )
}
export function ImageLightbox({
  src,
  crop,
  title = '查看原题图片',
  action,
  close,
}: {
  src?: string
  crop?: { page: Page; q: Question; clean?: boolean; masks?: Rect[] }
  title?: string
  action?: { label: string; onClick: () => void }
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(100)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="lightbox-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          e.stopPropagation()
          close()
        }
      }}
    >
      <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <div className="bar lightbox-bar">
          <h2 title={title}>{title}</h2>
          <div className="lightbox-controls">
            <div className="tool-group lightbox-zoom" role="group" aria-label="缩放图片">
              <button
                type="button"
                className="icon"
                title="缩小"
                disabled={zoom <= 100}
                onClick={() => setZoom(Math.max(100, zoom - 50))}
              >
                <ZoomOut />
              </button>
              <button
                type="button"
                className="text zoom"
                title="适合宽度"
                onClick={() => setZoom(100)}
              >
                {zoom === 100 ? '适宽' : zoom + '%'}
              </button>
              <button
                type="button"
                className="icon"
                title="放大"
                disabled={zoom >= 300}
                onClick={() => setZoom(Math.min(300, zoom + 50))}
              >
                <ZoomIn />
              </button>
            </div>
            {action && (
              <button type="button" className="secondary small lightbox-action" onClick={action.onClick}>
                {action.label}
              </button>
            )}
            <button type="button" className="icon lightbox-close" aria-label="关闭预览" onClick={close}>
              <X />
            </button>
          </div>
        </div>
        <div
          className="lightbox-stage"
          onClick={(e) => {
            if (e.target === e.currentTarget) close()
          }}
        >
          <div className="lightbox-frame" style={{ width: zoom + '%' }}>
            {crop ? (
              <Crop page={crop.page} q={crop.q} clean={crop.clean} masks={crop.masks} />
            ) : src ? (
              <img src={src} alt={title} />
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  )
}
export const more = <ChevronRight size={16} />
export function rectStyle(r: Rect) {
  return { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }
}
export function pos(e: PointerEvent, box: DOMRect) {
  return {
    x: clamp((e.clientX - box.left) / box.width, 0, 1),
    y: clamp((e.clientY - box.top) / box.height, 0, 1),
  }
}
export function rectangle(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}
