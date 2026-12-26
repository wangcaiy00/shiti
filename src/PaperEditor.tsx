import { useState } from 'react'
import { type Block, type Illustration, drawingNames, blockNames } from './paperTypes'
type Props = { value: Block; change: (b: Block) => void; cancel: () => void; apply: () => void }
const names = {
  view: { perspective: '立体图', front: '正面图', side: '侧面图', top: '俯视图' },
  door: { none: '无门', front: '正面', left: '左面', right: '右面' },
  chimney: { none: '无烟囱', left: '左侧', right: '右侧' },
  facing: { left: '朝左', right: '朝右', back: '背面' },
}
function FigureEditor({ value: b, change }: Pick<Props, 'value' | 'change'>) {
  const [idx, select] = useState(0)
  const items = b.items!,
    item = items[idx]
  const [l, t, r, bottom] = item.box
  const update = (patch: Partial<Illustration>) =>
    change({ ...b, items: items.map((a, i) => (i === idx ? { ...a, ...patch } : a)) })
  function field(key: keyof typeof names, title: string, initial: string) {
    return (
      <label>
        {title}
        <select value={item[key] || initial} onChange={(e) => update({ [key]: e.target.value })}>
          {Object.entries(names[key]).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <div className="diagram-editor">
      <label>
        图形
        <select aria-label="选择图形" value={idx} onChange={(e) => select(+e.target.value)}>
          {items.map((d, i) => (
            <option key={i} value={i}>
              {i + 1} · {drawingNames[d.icon]}
              {d.text ? ' ' + d.text : ''}
            </option>
          ))}
        </select>
      </label>
      {item.icon === 'house' && (
        <>
          {field('view', '视角', 'perspective')}
          {field('door', '门', 'none')}
          {field('chimney', '烟囱', 'left')}
        </>
      )}
      {['bird', 'cat', 'snail', 'rabbit', 'fish'].includes(item.icon) &&
        field('facing', '朝向', item.icon === 'bird' ? 'right' : 'left')}
      {item.text != null && (
        <label>
          文字
          <input value={item.text} onChange={(e) => update({ text: e.target.value })} />
        </label>
      )}
      <p>位置与尺寸（占插图区的百分比）</p>
      <div className="fig-coords">
        {[l, t, r - l, bottom - t].map((v, i) => (
          <label key={i}>
            {['左距', '上距', '宽度', '高度'][i]}
            <input
              key={idx + '-' + i}
              type="number"
              min={i > 1 ? 1 : 0}
              max={100}
              step=".1"
              value={v / 10}
              onChange={(e) => {
                const val = Math.round(+e.target.value * 10)
                const x = i === 0 ? Math.max(0, Math.min(1000 - r + l, val)) : l,
                  y = i === 1 ? Math.max(0, Math.min(1000 - bottom + t, val)) : t
                const w = i === 2 ? Math.min(1000 - x, Math.max(10, val)) : r - l,
                  h = i === 3 ? Math.min(1000 - y, Math.max(10, val)) : bottom - t
                update({ box: [x, y, x + w, y + h] })
              }}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
export function PaperEditor({ value: b, change, cancel, apply }: Props) {
  const field = (key: 'rows' | 'table') =>
    b[key]?.map((row, j) => (
      <div className="edit-cells" key={j}>
        {row.map((s, k) => (
          <input
            key={k}
            aria-label={'第' + (j + 1) + '行第' + (k + 1) + '列'}
            value={s}
            title={s}
            onChange={(e) =>
              change({
                ...b,
                [key]: b[key]!.map((r, a) =>
                  a === j ? r.map((v, m) => (m === k ? e.target.value : v)) : r,
                ),
              })
            }
          />
        ))}
      </div>
    ))
  return (
    <div className="paper-editor">
      <b>校对{blockNames[b.type]}</b>
      {b.text != null && (
        <textarea
          aria-label="校对文字"
          rows={4}
          value={b.text}
          onChange={(e) => change({ ...b, text: e.target.value })}
        />
      )}
      {b.table && (
        <>
          <p>表格数据</p>
          {field('table')}
        </>
      )}
      {b.choices?.map((s, i) => (
        <input
          aria-label={'选项' + (i + 1)}
          key={i}
          value={s}
          onChange={(e) =>
            change({ ...b, choices: b.choices!.map((v, k) => (k === i ? e.target.value : v)) })
          }
        />
      ))}
      {b.choices && (
        <label>
          每行选项数
          <select value={b.cols} onChange={(e) => change({ ...b, cols: +e.target.value })}>
            {b.choices.map((_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
      )}
      {field('rows')}
      {b.imageUrl && (
        <label>
          插图宽度比例（%）
          <input
            type="number"
            min="25"
            max="95"
            step="5"
            value={Math.round((b.widthFrac || 0.78) * 100)}
            onChange={(e) =>
              change({
                ...b,
                widthFrac: Math.min(0.95, Math.max(0.25, (+e.target.value || 78) / 100)),
              })
            }
          />
        </label>
      )}
      {Boolean(b.items?.length) && !b.imageUrl && <FigureEditor value={b} change={change} />}
      {['question', 'grid'].includes(b.type) && (
        <label>
          答题留白（行）
          <input
            type="number"
            min="0"
            max="18"
            value={b.space || 0}
            onChange={(e) => change({ ...b, space: Math.min(18, Math.max(0, +e.target.value)) })}
          />
        </label>
      )}
      <div className="edit-actions">
        <button className="secondary" onClick={cancel}>
          取消
        </button>
        <button
          className="primary"
          disabled={(b.text != null && !b.text.trim()) || b.choices?.some((s) => !s.trim())}
          onClick={apply}
        >
          保存校对
        </button>
      </div>
    </div>
  )
}
