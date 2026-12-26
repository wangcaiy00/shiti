import { useState } from 'react'
import { api } from './Account'
import { splitNumber } from './questionLayout'
import { Lesson } from './Lesson'
import { Popup, Crop, ImageLightbox } from './common'
import type { Item } from './model'

function formatPracticeLabel(label: string) {
  const clean = label.trim()
  if (/第\s*\S+\s*题/.test(clean)) return clean.replace(/\s+第\s*/, ' · 第 ')
  return `第 ${clean} 题`
}

export function Practice({
  items,
  labels,
  isChild = false,
  close,
}: {
  items: Item[]
  labels: string[]
  isChild?: boolean
  close: () => void
}) {
  const [saved, setSaved] = useState<Record<string, string>>({})
  const [lesson, teach] = useState<Item>()
  const [previewItem, setPreviewItem] = useState<{ item: Item; label: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function record({ q, exam }: Item, action: string) {
    setBusy(true)
    setError('')
    try {
      await api('practice', 'POST', {
        ids: [q.sourceId || q.ai?.id],
        action,
        title: exam.settings?.title || exam.name,
      })
      setSaved((prev) => ({ ...prev, [q.id]: action }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popup wide title="记录本次练习" close={close}>
      <p className="info">对照答案记录结果。答错会让已掌握的题目回到待复习列表。</p>
      {items.map((item, i) => {
        const { q, exam } = item
        return (
          <section key={q.id} className="practice-item">
            <div className="bar">
              <b>{formatPracticeLabel(labels[i])}</b>
              {saved[q.id] ? (
                <strong className={saved[q.id] === '练习答错' ? 'is-wrong' : 'is-right'}>
                  已记录 · {saved[q.id]}
                </strong>
              ) : (
                <div className="practice-btns">
                  <button
                    className="secondary small practice-btn-wrong"
                    disabled={busy}
                    onClick={() => record(item, '练习答错')}
                  >
                    答错了
                  </button>
                  <button
                    className="secondary small practice-btn-right"
                    disabled={busy}
                    onClick={() => record(item, '练习答对')}
                  >
                    答对了
                  </button>
                </div>
              )}
            </div>
            {q.text ? (
              <p>{splitNumber(q.text).body}</p>
            ) : (
              <button
                type="button"
                className="img-zoom-btn"
                title="点击查看大图"
                onClick={() => setPreviewItem({ item, label: labels[i] })}
              >
                <Crop q={q} pages={exam.pages} />
              </button>
            )}
            <button className="text" onClick={() => teach(item)}>
              分步讲解
            </button>
            {isChild ? (
              <details className="practice-answer-fold" open={Boolean(saved[q.id])}>
                <summary>查看参考答案</summary>
                <p>{q.answer ? '参考答案　' + q.answer : '暂无已核验的参考答案'}</p>
              </details>
            ) : (
              <p>{q.answer ? '参考答案　' + q.answer : '暂无已核验的参考答案'}</p>
            )}
          </section>
        )
      })}
      {previewItem && (
        <ImageLightbox
          crop={{ pages: previewItem.item.exam.pages, q: previewItem.item.q }}
          title={formatPracticeLabel(previewItem.label) + '原图'}
          close={() => setPreviewItem(undefined)}
        />
      )}
      {lesson && (
        <Lesson
          prompt={lesson.q.text || ''}
          pages={lesson.exam.pages}
          rect={lesson.q}
          close={() => teach(undefined)}
        />
      )}
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
      <div className="actions end">
        <button className="primary" onClick={close}>
          完成记录
        </button>
      </div>
    </Popup>
  )
}
