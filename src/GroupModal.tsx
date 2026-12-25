import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Layers, Merge, Split, Sparkles } from 'lucide-react'
import { Popup, Subject } from './common'
import { archiveCategory, normalizeSubject, type Exam } from './model'
import type { GroupItem, UploadedBatch } from './grouping'

interface Props {
  batch: UploadedBatch
  exams: Exam[]
  close: () => void
  confirm: (groups: GroupItem[]) => void
}

export function GroupModal({ batch, exams, close, confirm }: Props) {
  const [groups, setGroups] = useState<GroupItem[]>(() =>
    batch.plan.groups.map((g) => ({ ...g, pageIndices: [...g.pageIndices] })),
  )
  const candidates = exams.filter((e) => !e.sample && archiveCategory(e) === batch.mode && e.pages.length < 20)

  function updateGroup(idx: number, patch: Partial<GroupItem>) {
    setGroups((prev) => prev.map((g, i) => (i === idx ? { ...g, ...patch } : g)))
  }

  function movePage(gi: number, pi: number, dir: -1 | 1) {
    setGroups((prev) =>
      prev.map((g, i) => {
        if (i !== gi) return g
        const next = [...g.pageIndices]
        const target = pi + dir
        if (target < 0 || target >= next.length) return g
        ;[next[pi], next[target]] = [next[target], next[pi]]
        return { ...g, pageIndices: next }
      }),
    )
  }

  function splitOut(gi: number, pi: number) {
    setGroups((prev) => {
      const g = prev[gi]
      if (g.pageIndices.length <= 1) return prev
      const pageIdx = g.pageIndices[pi]
      const meta = batch.plan.pageMetas[pageIdx]
      const nextGroups = prev.map((item, i) =>
        i === gi ? { ...item, pageIndices: item.pageIndices.filter((_, k) => k !== pi) } : item,
      )
      const subject = normalizeSubject(meta?.subject, g.subject)
      nextGroups.splice(gi + 1, 0, {
        action: 'create',
        targetExamId: '',
        title: meta?.paperTitle || `${subject}试卷`,
        subject,
        pageIndices: [pageIdx],
        insertAt: 'end',
        confidence: 1,
        reason: '手动拆出为独立一套',
      })
      return nextGroups
    })
  }

  function mergeWithPrevious(gi: number) {
    if (gi <= 0) return
    setGroups((prev) => {
      const a = prev[gi - 1]
      const b = prev[gi]
      if (a.subject !== b.subject) return prev
      const merged: GroupItem = {
        ...a,
        pageIndices: [...a.pageIndices, ...b.pageIndices],
        reason: '手动合并为同一套试卷',
      }
      return [...prev.slice(0, gi - 1), merged, ...prev.slice(gi + 1)]
    })
  }

  const totalPages = groups.reduce((s, g) => s + g.pageIndices.length, 0)

  return (
    <Popup title="智能整理试卷归档" wide close={close}>
      <div className="group-modal">
        <p className="group-intro">
          <Sparkles />
          已根据卷头标题、学科和页码为本次上传的 <b>{totalPages}</b> 张图片分套并排好页序。你可以微调名称、顺序或拆分，确认后自动入档。
        </p>

        <div className="group-list">
          {groups.map((g, gi) => {
            const matchingCandidates = candidates.filter(
              (c) =>
                normalizeSubject(c.subject) === g.subject &&
                c.pages.length + g.pageIndices.length <= 20,
            )
            const canMergePrev = gi > 0 && groups[gi - 1].subject === g.subject
            return (
              <section key={gi} className="group-card">
                <div className="group-card-head">
                  <span className={'group-mode ' + (g.action === 'append' ? 'is-append' : 'is-create')}>
                    <Layers />
                    {g.action === 'append' ? '并入已有试卷' : `第 ${gi + 1} 套 · 新建试卷`}
                  </span>
                  <span className="group-reason">{g.reason}</span>
                  {canMergePrev && (
                    <button
                      type="button"
                      className="text group-merge-btn"
                      onClick={() => mergeWithPrevious(gi)}
                    >
                      <Merge />
                      并入上一套
                    </button>
                  )}
                </div>

                <div className="group-fields">
                  <Subject
                    value={g.subject}
                    onChange={(subject) =>
                      updateGroup(gi, {
                        subject,
                        action: 'create',
                        targetExamId: '',
                      })
                    }
                  />
                  {g.action === 'append' && matchingCandidates.length > 0 ? (
                    <select
                      aria-label="并入目标试卷"
                      className="group-target"
                      value={g.targetExamId}
                      onChange={(e) => {
                        const target = matchingCandidates.find((c) => c.id === e.target.value)
                        updateGroup(gi, {
                          targetExamId: e.target.value,
                          title: target?.name || g.title,
                        })
                      }}
                    >
                      {matchingCandidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}（已有 {c.pages.length} 页）
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      aria-label="试卷名称"
                      value={g.title}
                      maxLength={45}
                      placeholder="输入试卷名称"
                      onChange={(e) => updateGroup(gi, { title: e.target.value })}
                    />
                  )}
                  {matchingCandidates.length > 0 && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => {
                        if (g.action === 'append') {
                          updateGroup(gi, {
                            action: 'create',
                            targetExamId: '',
                            title:
                              batch.plan.pageMetas[g.pageIndices[0]]?.paperTitle || `${g.subject}试卷`,
                          })
                        } else {
                          const first = matchingCandidates[0]
                          updateGroup(gi, {
                            action: 'append',
                            targetExamId: first.id,
                            title: first.name,
                          })
                        }
                      }}
                    >
                      {g.action === 'append' ? '改为新建一套' : '并入已有试卷'}
                    </button>
                  )}
                </div>

                <div className="group-thumbs">
                  {g.pageIndices.map((pageIdx, pi) => {
                    const page = batch.pages[pageIdx]
                    const meta = batch.plan.pageMetas[pageIdx]
                    return (
                      <div key={pageIdx} className="group-thumb">
                        <div className="thumb-frame">
                          <img src={page.url} alt={'第 ' + (pi + 1) + ' 页'} />
                          <span className="thumb-no">第 {pi + 1} 页</span>
                          {meta?.pageNo && <span className="thumb-print">原P{meta.pageNo}</span>}
                        </div>
                        <div className="thumb-ops">
                          <button
                            type="button"
                            className="icon"
                            title="左移"
                            disabled={pi === 0}
                            onClick={() => movePage(gi, pi, -1)}
                          >
                            <ArrowLeft />
                          </button>
                          <button
                            type="button"
                            className="icon"
                            title="右移"
                            disabled={pi === g.pageIndices.length - 1}
                            onClick={() => movePage(gi, pi, 1)}
                          >
                            <ArrowRight />
                          </button>
                          {g.pageIndices.length > 1 && (
                            <button
                              type="button"
                              className="icon"
                              title="拆出为独立一套"
                              onClick={() => splitOut(gi, pi)}
                            >
                              <Split />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>

        <div className="actions end">
          <button type="button" onClick={close}>
            取消
          </button>
          <button
            type="button"
            className="primary"
            disabled={groups.some((g) => g.action === 'create' && !g.title.trim())}
            onClick={() => confirm(groups)}
          >
            <Check />
            确认归档（共 {groups.length} 套，{totalPages} 页）
          </button>
        </div>
      </div>
    </Popup>
  )
}
