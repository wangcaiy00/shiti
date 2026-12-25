import type { Entry } from './bank'
import type { Exam } from './model'
import { archiveCategory } from './model'
import { questionKey } from './questionLayout'
import { normalizePromptSlot, splitResponse } from './responseSlots.mjs'

export interface LinkedEntry extends Entry {
  linkedQuestionId?: string
}

// The immutable entry is the evidence of the initial scan. Its currently
// displayed source follows the page through renames, merge and split.
export function linkEntries(entries: Entry[], exams: Exam[]): LinkedEntry[] {
  const originals = exams.filter((e) => archiveCategory(e) === 'original')
  return entries.map((row) => {
    const rowKey = questionKey(row.prompt)
    let best = 0,
      match: Exam | undefined,
      at = -1,
      linkedQuestionId: string | undefined
    for (const exam of originals) {
      const exactQ = exam.questions.find(
        (q) => q.sourceId === row.id || q.ai?.id === row.id || q.id === row.id,
      )
      const digest = row.scan ? exam.pages.findIndex((p) => p.scanDigest === row.scan) : -1
      const file = row.original
        ? exam.pages.findIndex(
            (p) =>
              p.fileId === row.original &&
              (!p.pdfPage || p.pdfPage === row.pageNo),
          )
        : -1
      const pos = exactQ ? exactQ.page : digest >= 0 ? digest : file
      const same = exam.id === row.sourceId
      const score = (exactQ ? 8 : digest >= 0 ? 6 : file >= 0 ? 4 : 0) + (same ? 1 : 0)
      if (score > best && (pos >= 0 || same)) {
        best = score
        match = exam
        at = pos
        if (exactQ) {
          linkedQuestionId = exactQ.id
        } else if (pos >= 0 && rowKey) {
          const byPrompt = exam.questions.find(
            (q) =>
              q.page === pos &&
              (questionKey(q.text) === rowKey || questionKey(q.ai?.prompt) === rowKey),
          )
          linkedQuestionId = byPrompt?.id
        } else {
          linkedQuestionId = undefined
        }
      }
    }
    const split =
      row.ai &&
      !row.ai.diagram &&
      !/判断|对错/.test(row.ai.topic) &&
      splitResponse(row.prompt, row.ai.student)
    const prompt = normalizePromptSlot(split ? split.prompt : row.prompt)
    return {
      ...row,
      prompt,
      ...(match
        ? {
            sourceId: match.id,
            sourceName: match.name,
            pageNo: at >= 0 ? at + 1 : row.pageNo,
            ...(linkedQuestionId ? { linkedQuestionId } : {}),
          }
        : {}),
    }
  })
}
