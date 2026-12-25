// Page-local recognition stays reusable. Only a resolved question can reference
// another page, and those references are relative to its main answer box.
export function numberOf(value) {
  const number = String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/^(?:第|\()\s*/, '')
    .replace(/\s*(?:题|[).、])$/, '')
  return /^(?:[1-9]\d{0,2}|[一二三四五六七八九十百]{1,4})$/.test(number) ? number : undefined
}

export function validBox(box) {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    box.every((x) => Number.isFinite(x) && x >= 0 && x <= 1000) &&
    box[2] - box[0] >= 20 &&
    box[3] - box[1] >= 8
  )
}

export function toRect([l, t, r, b]) {
  return { x: l / 1000, y: t / 1000, w: (r - l) / 1000, h: (b - t) / 1000 }
}

const nextPage = /(?:下[一]?页|背面).{0,6}(?:作答|答题|继续|接着|续完)|未完待续|转下页|续下页|下页接/
const prevPage = /(?:接|承|续|见|根据|来自|参照)(?:前|上)一?页|上页(?:续|第|的|作答)|继续作答|续答/
const lacksContext =
  /(?:缺少|缺失|未见|没有|看不到|不完整|无法看到).{0,6}(?:题干|上文|材料|条件|数据)|(?:题干|条件|材料).{0,4}(?:不全|缺失|不完整)/
const asks =
  /[?？]|多少|请(?:你|在|把|用|画|算|填)|求出|一共[有几]|填(?:表|空|一填|入)|画出|计算|列式|完成下|[_＿]{2}|[（(]\s*[）)]/

function isMaterial(row, following) {
  if (row.role === 'material' || row.type === 'material') return true
  // Older/flat responses may report a non-answerable data table as an
  // unanswered problem. Require both a descriptive stem and numbered children.
  if (!following || row.student?.trim() || row.answer?.trim() || asks.test(row.prompt)) return false
  return (
    /(?:下面|下表|下图|如图|如下|调查情况|统计表|统计图|阅读材料|调查结果)/.test(row.prompt) &&
    numberOf(following.sourceNumber) === '1' &&
    following.box?.[1] >= row.box?.[3] - 20
  )
}

function flowOf(row) {
  if (row.flow === 'previous' || row.flow === 'next') return row.flow
  const text = [row.prompt, row.reason].join(' ')
  if (nextPage.test(text)) return 'next'
  if (row.box[1] < 320 && prevPage.test(text)) return 'previous'
  if (row.box[1] < 240 && (lacksContext.test(text) || (!row.prompt && row.student))) return 'previous'
  if (
    row.box[3] >= 900 &&
    !row.student &&
    (/[，,:：、…]$/.test(row.prompt) ||
      /截断|题干不完整|下页|未显示完整/.test(text) ||
      (!row.answer && row.confidence < 0.8))
  )
    return 'next'
}

// Process before overlap checks or scoring. Material regions may overlap
// an estimated child box and must never participate in the verdict loop.
export function organize(result) {
  const materials = []
  function addMaterial(m) {
    if (!m || !validBox(m.box)) return
    const number =
      numberOf(m.number ?? m.sourceNumber) ||
      numberOf(m.prompt?.match(/^([一二三四五六七八九十]+)[、.．]/)?.[1])
    const text = String(m.text || m.prompt || '')
      .trim()
      .slice(0, 2000)
    if (materials.some((x) => x.number === number && x.box.join() === m.box.join())) return
    materials.push({
      number,
      box: m.box,
      text,
      kind: ['table', 'figure', 'text'].includes(m.kind) ? m.kind : 'figure',
      continues: m.continues === true || nextPage.test(text),
    })
  }
  if (Array.isArray(result.materials)) result.materials.slice(0, 20).forEach(addMaterial)
  const rows = result.items.filter((row, i) => {
    if (!row || !validBox(row.box)) return true
    if (isMaterial(row, result.items[i + 1])) {
      addMaterial(row)
      return false
    }
    return !materials.some((m) => {
      const [l, t, r, b] = row.box
      const [x, y, z, w] = m.box
      return (
        Math.max(0, Math.min(r, z) - Math.max(l, x)) * Math.max(0, Math.min(b, w) - Math.max(t, y)) >
          0.8 * (r - l) * (b - t) &&
        !row.student &&
        !asks.test(row.prompt)
      )
    })
  })
  let prior
  const items = rows.map((row) => {
    if (!row || !validBox(row.box)) return row
    const split = String(row.sourceNumber ?? '')
      .normalize('NFKC')
      .match(/^(.+?)\s*[-—(]\s*(\d{1,3})\)?$/)
    let parent = numberOf(row.parentNumber ?? split?.[1])
    const child = numberOf(split?.[2] ?? row.sourceNumber)
    const flow = flowOf(row)
    const [l, t, r] = row.box
    const above = materials
      .filter((m) => m.box[1] < t && (!parent || m.number === parent))
      .sort((a, b) => b.box[1] - a.box[1])[0]
    let material
    if (parent && above) material = above
    else if (
      above &&
      child &&
      !parent &&
      flow !== 'previous' &&
      Math.min(r, above.box[2]) > Math.max(l, above.box[0])
    ) {
      const first =
        t >= above.box[3] - 25 &&
        t - above.box[3] < 140 &&
        (child === '1' || /^[（(①-⑳]/.test(row.sourceNumber))
      const sibling = prior?.material === above && +child === +prior.child + 1 && t - prior.box[3] < 160
      if (first || sibling) {
        material = above
        parent = above.number
      }
    }
    const pendingParent =
      parent &&
      !material &&
      (t < 260 || row.studentCorrect === null || (prior?.pendingParent && prior.parent === parent))
    prior = { material, child, box: row.box, parent, pendingParent }
    const sourceNumber = parent && child ? parent + '-' + child : child
    return {
      ...row,
      sourceNumber,
      parentNumber: parent,
      material,
      flow: flow || (pendingParent ? 'previous' : undefined),
    }
  })
  for (const m of materials) {
    if (m.number && !items.some((q) => q.material === m) && (m.box[3] > 700 || !items.length))
      m.continues = true
  }
  return { items, materials }
}

// Printed instructions can be visible to OCR even if the vision model
// omitted a bare continuation at the top of a page.
export function locatePageEdges(page, spans) {
  if (!spans?.length || !page.items.length) return
  const first = page.items.toSorted((a, b) => a.box[1] - b.box[1])[0]
  const last = page.items.toSorted((a, b) => b.box[3] - a.box[3])[0]
  const end = spans.find(
    (s) => s.t >= Math.max(680, last.box[1]) && s.t <= last.box[3] + 50 && nextPage.test(s.text),
  )
  if (end && !last.flow) last.flow = 'next'
  const start = spans.find((s) => s.t < 220 && prevPage.test(s.text) && !nextPage.test(s.text))
  if (!start || first.flow === 'previous') return
  const num = start.text.normalize('NFKC').match(/第\s*([1-9]\d{0,2})\s*题/)?.[1]
  if (start.b >= first.box[1] - 40 || (num && num === first.sourceNumber)) {
    if (!num || num === first.sourceNumber || !first.sourceNumber) first.flow ||= 'previous'
    return
  }
  const answer = spans.filter((s) => s.t >= start.b && s.b < first.box[1] - 6)
  if (!answer.length || page.materials.some((m) => m.box[1] < first.box[1])) return
  const lines = [start, ...answer]
  page.items.unshift({
    flow: 'previous',
    sourceNumber: num,
    prompt: '接上页作答',
    student: '',
    mark: 'none',
    topic: '跨页题',
    confidence: 0,
    diagram: false,
    reason: '',
    answer: '',
    explanation: '',
    box: [
      Math.max(0, Math.min(...lines.map((s) => s.l)) - 18),
      Math.max(0, start.t - 10),
      Math.min(1000, Math.max(...lines.map((s) => s.r)) + 18),
      Math.min(first.box[1] - 2, Math.max(...lines.map((s) => s.b)) + 12),
    ],
  })
}

export function withMaterial(q, m, delta = 0) {
  if (!m) return
  q.parentNumber = m.number
  if (q.sourceNumber && m.number && !q.sourceNumber.startsWith(m.number + '-'))
    q.sourceNumber = m.number + '-' + q.sourceNumber
  if (m.text && !q.prompt.startsWith(m.text)) q.prompt = (m.text + '\n' + q.prompt).slice(0, 5000)
  q.parts = [{ role: 'material', kind: m.kind, delta, rect: m.rect }, ...(q.parts || [])]
  q.diagram = true
}

export function boundaryPlans(a, b) {
  if (a.subject !== b.subject) return []
  const tail = a.items.toSorted((x, y) => y.box[3] - x.box[3])[0]
  const head = b.items.toSorted((x, y) => x.box[1] - y.box[1])[0]
  if (!head || head.flow === 'next') return []
  const group = a.materials?.find(
    (m) =>
      (m.continues || head.flow === 'previous') &&
      m.number &&
      (m.number === head.parentNumber ||
        (!head.parentNumber &&
          m.continues &&
          (head.sourceNumber === '1' || /^[（(]?\d+[)）]/.test(head.prompt)))),
  )
  if (
    group &&
    !head.parts?.length &&
    !(tail?.flow === 'next' && tail.sourceNumber && tail.sourceNumber === head.sourceNumber)
  ) {
    const children = []
    for (const item of b.items) {
      if (
        item.saved ||
        item.parts?.length ||
        item.flow !== 'previous' ||
        (item.parentNumber
          ? item.parentNumber !== group.number
          : item !== head &&
            Number(item.sourceNumber) !== Number(children.at(-1)?.main.sourceNumber) + 1)
      )
        break
      children.push({ main: item, material: group, side: 1 })
    }
    if (children.length) return children
  }
  if (!tail || tail.flow === 'previous' || (tail.flow !== 'next' && head.flow !== 'previous')) return []
  if (
    tail.sourceNumber &&
    head.sourceNumber &&
    tail.sourceNumber !== head.sourceNumber &&
    ((tail.parentNumber && head.parentNumber) ||
      tail.sourceNumber.split('-').at(-1) !== head.sourceNumber.split('-').at(-1))
  )
    return []
  const sameNo = !!tail.sourceNumber && tail.sourceNumber === head.sourceNumber
  const edges = tail.box[3] >= 700 && head.box[1] <= 260
  const explicit = tail.flow === 'next' && head.flow === 'previous'
  if (!explicit && !(edges && (sameNo || (!head.sourceNumber && head.flow === 'previous')))) return []
  if (tail.saved || head.saved || head.parts?.length) return []
  return [{ main: tail, continuation: head, side: 0 }]
}
