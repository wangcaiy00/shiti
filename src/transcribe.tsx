import { useState, useEffect } from 'react'
import { ScanText, LoaderCircle } from 'lucide-react'
import { api, useAccount } from './Account'
import { cropCanvas, imageOf } from './image'
import { Crop, ImageLightbox, Popup } from './common'
import { imageUrl, type Entry } from './bank'
import type { Item } from './model'

export function Transcribe({
  auto,
  item,
  entry,
  close,
  save,
}: {
  auto?: boolean
  item?: Item
  entry?: Entry
  close: () => void
  save: (s: string) => Promise<void>
}) {
  const session = useAccount()
  const [text, setText] = useState(item?.q.text || entry?.prompt || '')
  const [progress, report] = useState(''),
    [error, setError] = useState(''),
    [feedback, setFeedback] = useState('')
  const [suggestion, suggest] = useState<{ prompt: string; note: string }>()
  const [original, setOriginal] = useState<string>()
  const [previewOpen, setPreviewOpen] = useState(false)
  useEffect(() => {
    if (auto && !text) read()
  }, [])
  async function proofread() {
    report('正在核对题图…')
    setError('')
    try {
      const img = await imageOf(item ? item.exam.pages[item.q.page].url : imageUrl(entry!))
      const crop = item ? cropCanvas(img, item.q, false) : document.createElement('canvas')
      if (!item) {
        crop.width = img.naturalWidth
        crop.height = img.naturalHeight
        crop.getContext('2d')!.drawImage(img, 0, 0)
      }
      const result = await api<{ prompt: string; note: string }>('ai/proofread', 'POST', {
        url: crop.toDataURL('image/jpeg', 0.95),
        prompt: text,
      })
      suggest(result)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      report('')
    }
  }
  async function read() {
    suggest(undefined)
    report('准备识别…')
    setError('')
    setFeedback('')
    try {
      const { recognize } = await import('./ocr')
      const img = await imageOf(item ? item.exam.pages[item.q.page].url : imageUrl(entry!))
      let c
      if (item) c = cropCanvas(img, item.q, true)
      else {
        c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        c.getContext('2d')!.drawImage(img, 0, 0)
      }
      const result = await recognize(c, session?.provider === 'sites', report)
      setOriginal(text)
      setText(result.text)
      setFeedback('已识别，请核对数字、公式和手写符号，尤其是 x 与 ×。')
    } catch (e) {
      setError(
        e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)
          ? e.message
          : '未能识别这道题。请确认网络通畅后重试，或手动录入。',
      )
    } finally {
      report('')
    }
  }
  async function finish() {
    report('正在保存…')
    setError('')
    try {
      await save(text.trim())
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。')
    } finally {
      report('')
    }
  }
  return (
    <Popup title="手写识别与校对" close={close} wide>
      <div className="tutor handwriting">
        <button
          type="button"
          className="img-zoom-btn"
          title="点击放大查看原题图"
          onClick={() => setPreviewOpen(true)}
        >
          {item ? (
            <Crop q={item.q} page={item.exam.pages[item.q.page]} clean />
          ) : (
            <img src={imageUrl(entry!)} alt="原题图" />
          )}
        </button>
        <div className="bar">
          <b>题目文字</b>
          {original !== undefined && (
            <button
              className="text"
              disabled={!!progress}
              onClick={() => {
                setText(original)
                setOriginal(undefined)
                setFeedback('')
              }}
            >
              还原文字
            </button>
          )}
          {session?.ai?.vision && (
            <button className="secondary small" onClick={proofread} disabled={!!progress}>
              模型校对
            </button>
          )}
          <button className="secondary small" onClick={read} disabled={!!progress}>
            {progress ? <LoaderCircle className="spin" /> : <ScanText />}
            {progress || '识别手写'}
          </button>
        </div>
        <textarea
          value={text}
          disabled={!!progress}
          maxLength={5000}
          aria-label="校对题目"
          placeholder="点击「识别手写」读取图中文字，或手动输入题干和选项。"
          onChange={(e) => setText(e.target.value)}
        />
        {suggestion && (
          <section className="suggestion">
            <b>校对建议</b>
            <p>{suggestion.prompt}</p>
            <p>{suggestion.note}</p>
            <button
              className="text"
              disabled={!!progress}
              onClick={() => {
                setOriginal(text)
                setText(suggestion.prompt)
                suggest(undefined)
              }}
            >
              采用建议
            </button>
          </section>
        )}
        {feedback && /×\s*(?:[+-]\s*\d+\s*)?=/.test(text) && (
          <button
            className="text correction"
            disabled={!!progress}
            onClick={() => setText(text.replace(/×(?=\s*(?:[+-]\s*\d+\s*)?=)/g, 'x'))}
          >
            将等式中的 × 修正为 x
          </button>
        )}
        <p className="info">
          {feedback ||
            (session?.ai?.vision
              ? '模型校对将题图与文字发送至已配置模型。采用建议后仍需确认保存，原卷与首份识别记录保留。手写识别使用本机模型。'
              : '每次识别一道题。首次使用需加载约 32 MB 模型，图片在浏览器本地识别。')}
          请去掉作答内容和个人信息后再收录。
        </p>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions end">
          <button onClick={close}>取消</button>
          <button className="primary" disabled={!!progress || !text.trim()} onClick={finish}>
            {item ? '确认文字' : '更新错题'}
          </button>
        </div>
      </div>
      {previewOpen && (
        <ImageLightbox
          crop={item ? { page: item.exam.pages[item.q.page], q: item.q, clean: true } : undefined}
          src={!item && entry ? imageUrl(entry) : undefined}
          title="原题图片"
          close={() => setPreviewOpen(false)}
        />
      )}
    </Popup>
  )
}
