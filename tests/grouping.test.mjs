import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import sharp from 'sharp'
import {
  normalizeSubject,
  readPageMeta,
  sortPageIndices,
  validatePlan,
  heuristicPlan,
  groupPages,
} from '../server/grouping.mjs'

test('primary subjects normalize strictly to 数学 / 语文 / 英语', () => {
  assert.equal(normalizeSubject('小学数学'), '数学')
  assert.equal(normalizeSubject('Math'), '数学')
  assert.equal(normalizeSubject('二年级语文'), '语文')
  assert.equal(normalizeSubject('语文'), '语文')
  assert.equal(normalizeSubject('英语'), '英语')
  assert.equal(normalizeSubject('三年级英语'), '英语')
  assert.equal(normalizeSubject('English'), '英语')
  assert.equal(normalizeSubject('物理', '数学'), '数学')
})

test('validatePlan strictly blocks cross-subject merges and cross-subject appends', () => {
  const pages = [
    { fileName: 'a.jpg', pdfGroup: '' },
    { fileName: 'b.jpg', pdfGroup: '' },
  ]
  const metas = [
    readPageMeta({ subject: '数学', paperTitle: '三年级数学期中卷', pageNo: 2, hasHeader: false, confidence: 0.92 }),
    readPageMeta({ subject: '语文', paperTitle: '三年级语文第一单元', pageNo: 1, hasHeader: true, confidence: 0.94 }),
  ]
  const candidates = [
    { id: 'exam-math-1', name: '三年级数学期中卷', subject: '数学', updatedAgoMin: 2, pageCount: 1, pagesMeta: [] },
  ]
  // Simulate an LLM mistakenly bundling both Math and Chinese into one append to the Math candidate.
  const plan = validatePlan(
    {
      groups: [
        {
          action: 'append',
          targetExamId: 'exam-math-1',
          title: '三年级数学期中卷',
          subject: '数学',
          pageIndices: [0, 1],
          insertAt: 'sorted',
          confidence: 0.95,
          reason: '合并测试',
        },
      ],
    },
    pages,
    metas,
    candidates,
  )
  assert.equal(plan.groups.length, 2)
  assert.equal(plan.autoApply, false)
  const mathGroup = plan.groups.find((g) => g.subject === '数学')
  const chineseGroup = plan.groups.find((g) => g.subject === '语文')
  assert.equal(mathGroup.action, 'append')
  assert.equal(mathGroup.targetExamId, 'exam-math-1')
  assert.deepEqual(mathGroup.pageIndices, [0])
  assert.equal(chineseGroup.action, 'create')
  assert.equal(chineseGroup.targetExamId, '')
  assert.deepEqual(chineseGroup.pageIndices, [1])
})

test('sortPageIndices orders out-of-order pages by printed pageNo, header, and question number', () => {
  const metas = [
    readPageMeta({ subject: '数学', pageNo: 3, firstQNum: 11, hasHeader: false }),
    readPageMeta({ subject: '数学', pageNo: 1, firstQNum: 1, hasHeader: true, paperTitle: '数学单元卷' }),
    readPageMeta({ subject: '数学', pageNo: 2, firstQNum: 6, hasHeader: false }),
  ]
  assert.deepEqual(sortPageIndices([0, 1, 2], metas), [1, 2, 0])
})

test('continuous upload continuation auto-applies only when safe and high confidence', () => {
  const pages = [{ fileName: 'wx_02.jpg', pdfGroup: '' }]
  const continuation = [
    readPageMeta({ subject: '数学', pageNo: 2, firstQNum: 7, hasHeader: false, confidence: 0.91 }),
  ]
  const candidates = [
    { id: 'e1', name: '数学第三单元卷', subject: '数学', updatedAgoMin: 3, pageCount: 1, pagesMeta: [] },
  ]
  const auto = heuristicPlan(pages, continuation, candidates)
  assert.equal(auto.groups.length, 1)
  assert.equal(auto.groups[0].action, 'append')
  assert.equal(auto.groups[0].targetExamId, 'e1')
  assert.equal(auto.autoApply, true)

  // If the new upload explicitly has a cover header & pageNo=1, it should NOT silently append!
  const newCover = [
    readPageMeta({ subject: '数学', paperTitle: '数学第四单元卷', pageNo: 1, hasHeader: true, confidence: 0.93 }),
  ]
  const guarded = validatePlan(
    {
      groups: [
        {
          action: 'append',
          targetExamId: 'e1',
          title: '数学第三单元卷',
          subject: '数学',
          pageIndices: [0],
          insertAt: 'end',
          confidence: 0.9,
          reason: '疑似续页',
        },
      ],
    },
    pages,
    newCover,
    candidates,
  )
  assert.equal(guarded.autoApply, false)

  // Re-uploading the same printed page numbers (e.g. p153 & p154) must NEVER append onto the old exam!
  const reuploadPages = [
    { fileName: 'IMG_0511', pdfGroup: '' },
    { fileName: 'IMG_0512', pdfGroup: '' },
  ]
  const reuploadMetas = [
    readPageMeta({ subject: '数学', pageNo: 153, hasHeader: false, confidence: 0.9 }),
    readPageMeta({ subject: '数学', pageNo: 154, hasHeader: false, confidence: 0.9 }),
  ]
  const dupCandidate = [
    {
      id: 'e-old',
      name: '数学练习与测试（第153-154页）',
      subject: '数学',
      updatedAgoMin: 2,
      pageCount: 2,
      pagesMeta: [{ pageNo: 153 }, { pageNo: 154 }],
      fileNames: ['IMG_0511', 'IMG_0512'],
    },
  ]
  const blockedDup = validatePlan(
    {
      groups: [
        {
          action: 'append',
          targetExamId: 'e-old',
          title: '数学练习与测试（第153-154页）',
          subject: '数学',
          pageIndices: [0, 1],
          insertAt: 'end',
          confidence: 0.95,
          reason: '同学科练习册',
        },
      ],
    },
    reuploadPages,
    reuploadMetas,
    dupCandidate,
  )
  assert.equal(blockedDup.groups.length, 1)
  assert.equal(blockedDup.groups[0].action, 'create')
  assert.equal(blockedDup.groups[0].targetExamId, '')
})

test('groupPages integrates two-stage VLM inspection and text grouping end-to-end', async () => {
  const jpeg = await sharp({
    create: { width: 120, height: 160, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .jpeg({ quality: 85 })
    .toBuffer()
  const dataUrl = 'data:image/jpeg;base64,' + jpeg.toString('base64')

  let calls = 0
  const mock = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      calls++
      const parsed = JSON.parse(body)
      const isVision = Array.isArray(parsed.messages[1].content)
      res.setHeader('Content-Type', 'application/json')
      if (isVision) {
        const text = parsed.messages[1].content[0].text
        const isSecond = text.includes('"顺序号":2')
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(
                    isSecond
                      ? {
                          subject: '数学',
                          paperTitle: '',
                          headerFooter: '第2页 共2页',
                          pageNo: 2,
                          pageTotal: 2,
                          sectionStart: '三、解决问题',
                          sectionEnd: '三、解决问题',
                          firstQNum: 8,
                          lastQNum: 12,
                          hasHeader: false,
                          layoutStyle: '单栏A4卷',
                          confidence: 0.93,
                        }
                      : {
                          subject: '数学',
                          paperTitle: '三年级数学期中测试卷',
                          headerFooter: '第1页 共2页',
                          pageNo: 1,
                          pageTotal: 2,
                          sectionStart: '一、填空题',
                          sectionEnd: '二、选择题',
                          firstQNum: 1,
                          lastQNum: 7,
                          hasHeader: true,
                          layoutStyle: '单栏A4卷',
                          confidence: 0.95,
                        },
                  ),
                },
              },
            ],
          }),
        )
      } else {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    groups: [
                      {
                        action: 'create',
                        targetExamId: '',
                        title: '三年级数学期中测试卷',
                        subject: '数学',
                        pageIndices: [0, 1],
                        insertAt: 'end',
                        confidence: 0.94,
                        reason: '同卷第1-2页，题号连续',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        )
      }
    })
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  const endpoint = 'http://127.0.0.1:' + mock.address().port
  try {
    const plan = await groupPages(
      { apiKey: 'test', model: 'test-vlm', vision: true, endpoint, timeoutMs: 5000, maxTokens: 1000 },
      {
        mode: 'original',
        pages: [
          { url: dataUrl, fileName: '微信图片_01.jpg' },
          { url: dataUrl, fileName: '微信图片_02.jpg' },
        ],
        candidates: [],
      },
    )
    assert.equal(calls, 3)
    assert.equal(plan.autoApply, true)
    assert.equal(plan.groups.length, 1)
    assert.equal(plan.groups[0].title, '三年级数学期中测试卷')
    assert.equal(plan.groups[0].subject, '数学')
    assert.deepEqual(plan.groups[0].pageIndices, [0, 1])
  } finally {
    mock.close()
  }
})
