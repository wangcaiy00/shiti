// Page-local recognition stays reusable. Only a resolved question can reference
// another page, and those references are relative to its main answer box.
const circled = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

export function numberOf(value) {
  const raw = String(value ?? '').normalize('NFKC').trim()
  if (raw.length === 1) {
    const idx = circled.indexOf(raw)
    if (idx >= 0) return String(idx + 1)
  }
  const number = raw
    .replace(/^(?:第|\()\s*/, '')
    .replace(/\s*(?:题|[).、])$/, '')
  return /^(?:[1-9]\d{0,2}|[一二三四五六七八九十百]{1,4})$/.test(number) ? number : undefined
}

function subNumberFromPrompt(prompt) {
  const s = String(prompt ?? '').trim()
  const m = s.match(/^[（(]\s*([1-9]\d?)\s*[)）]/)
  if (m) return m[1]
  if (s.length && circled.includes(s[0])) return String(circled.indexOf(s[0]) + 1)
  return undefined
}

function subMarkerIndex(row) {
  const sn = String(row?.sourceNumber ?? '').normalize('NFKC').trim()
  const mSn = sn.match(/^[（(]\s*([1-9]\d?)\s*[)）]$/)
  if (mSn) return Number(mSn[1])
  if (sn.length === 1 && circled.includes(sn)) return circled.indexOf(sn) + 1
  const fromPrompt = subNumberFromPrompt(row?.prompt)
  return fromPrompt ? Number(fromPrompt) : undefined
}

const isArabicNumber = (v) => /^\d+$/.test(String(v ?? '').trim())

function hasSubMarker(row) {
  const sn = String(row?.sourceNumber ?? '').trim()
  const pr = String(row?.prompt ?? '').trim()
  return (
    /^[（(]\s*[1-9]\d?\s*[)）]$/.test(sn) ||
    (sn.length === 1 && circled.includes(sn)) ||
    /^[（(]\s*[1-9]\d?\s*[)）]/.test(pr) ||
    (pr.length > 0 && circled.includes(pr[0]))
  )
}

function splitEmbeddedParent(prompt) {
  const s = String(prompt ?? '').trim()
  // Match a non-empty shared parent stem followed by subquestion (1) / （1） / ①
  const m = s.match(
    /^([\s\S]{6,}?)(?:\n|\s+|(?<=[。：:；;！!？?]))([（(]\s*1\s*[)）]|①)(?!\s*[+＋−\-×*÷/=＝])\s*([\s\S]+)$/,
  )
  if (!m) return null
  const stem = m[1].trim()
  if (!stem || /^[（(]\s*1\s*[)）]|^①/.test(stem)) return null
  return { stem, marker: m[2], body: m[3].trim() }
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
  const nextChild = numberOf(following.sourceNumber) || subNumberFromPrompt(following.prompt)
  return (
    /(?:下面|下表|下图|如图|如下|调查情况|统计表|统计图|阅读材料|调查结果|里程表|价目表|时刻表)/.test(
      row.prompt,
    ) &&
    nextChild === '1' &&
    following.box?.[1] >= row.box?.[3] - 25
  )
}

function flowOf(row, index = -1, allRows = [], materials = []) {
  if (row.flow === 'previous' || row.flow === 'next') return row.flow
  const text = [row.prompt, row.reason].join(' ')
  if (nextPage.test(text)) return 'next'
  if (row.box[1] < 320 && prevPage.test(text)) return 'previous'
  if (row.box[1] < 240 && (lacksContext.test(text) || (!row.prompt && row.student))) return 'previous'
  // Top-of-page orphan subquestion starting at (2), (3), ②, ③... with no material above it on this page,
  // or a top item numbered k >= 2 followed on the same page by a top-level item/material numbered <= k
  // (e.g. "(3) 请提出其他数学问题并解答" at top of P150 followed by "2. 购物").
  if (index === 0 && row.box[1] < 245 && !row.parentNumber) {
    const hasAboveMat = materials.some((m) => m.box[1] < row.box[1])
    if (!hasAboveMat) {
      const subIdx = subMarkerIndex(row)
      if (subIdx && subIdx >= 2) return 'previous'
      const rawN = Number(numberOf(row.sourceNumber))
      if (Number.isInteger(rawN) && rawN >= 2) {
        const nextMatNum = Number(
          materials.find((m) => m.box[1] > row.box[1] && isArabicNumber(m.number))?.number,
        )
        const nextRow = allRows[1]
        const nextRowNum =
          nextRow && !hasSubMarker(nextRow) && !nextRow.parentNumber
            ? Number(numberOf(nextRow.sourceNumber))
            : NaN
        if (
          (Number.isInteger(nextMatNum) && nextMatNum <= rawN) ||
          (Number.isInteger(nextRowNum) && nextRowNum >= 1 && nextRowNum <= rawN)
        ) {
          return 'previous'
        }
      }
    }
  }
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
    const rawText = String(m.text || m.prompt || '').trim().slice(0, 2000)
    const number =
      numberOf(m.number ?? m.sourceNumber) ||
      numberOf(
        rawText.match(/^(?:第\s*)?([1-9]\d{0,2}|[一二三四五六七八九十百]{1,4})\s*[、.．)）:：]/)?.[1],
      )
    if (materials.some((x) => x.number === number && x.box.join() === m.box.join())) return
    materials.push({
      number,
      box: m.box,
      text: rawText,
      kind: ['table', 'figure', 'text'].includes(m.kind) ? m.kind : 'figure',
      continues: m.continues === true || nextPage.test(rawText),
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
  const items = rows.map((row, rowIdx) => {
    if (!row || !validBox(row.box)) return row
    const split = String(row.sourceNumber ?? '')
      .normalize('NFKC')
      .match(/^(.+?)\s*[-—(]\s*(\d{1,3})\)?$/)
    let parent = numberOf(row.parentNumber ?? split?.[1])
    const promptChild = subNumberFromPrompt(row.prompt)
    const rawNum = numberOf(split?.[2] ?? row.sourceNumber)
    const subMarked = hasSubMarker(row)
    const flow = flowOf(row, rowIdx, rows, materials)
    const [l, t, r, b] = row.box
    const aboveList = materials
      .filter((m) => m.box[1] < t)
      .sort((a, b) => b.box[1] - a.box[1])
    // Handle VLM putting parent number (e.g. "4") in sourceNumber while prompt starts with "(1)"
    if (!parent && promptChild && rawNum && aboveList[0]?.number === rawNum) {
      parent = rawNum
    }
    // Guard against VLM mistakenly tagging top-level question "3. ..." with parentNumber "2"
    // right after an Arabic-numbered material "2. 购物" whose real subquestions used (1)/(2).
    if (
      parent &&
      isArabicNumber(parent) &&
      !subMarked &&
      !/^[（(]/.test(String(row.prompt ?? '').trim()) &&
      /^([1-9]\d?)\s*[.．、]/.test(String(row.prompt ?? '').trim())
    ) {
      const leadTop = Number(String(row.prompt).trim().match(/^([1-9]\d?)\s*[.．、]/)[1])
      if (leadTop > Number(parent)) {
        parent = undefined
      }
    }
    const child = (parent && promptChild && rawNum === parent ? promptChild : rawNum) || promptChild
    const above = parent
      ? aboveList.find((m) => m.number === parent) || aboveList.find((m) => !m.number)
      : aboveList[0]
    let material
    if (parent && above) {
      material = above
    } else if (above && child && !parent && flow !== 'previous') {
      const overlapsX = Math.min(r, above.box[2]) > Math.max(l, above.box[0])
      const minChildTop = Math.min(above.box[3] - 25, (above.box[1] + above.box[3]) / 2)
      const first =
        overlapsX &&
        t >= minChildTop &&
        b > above.box[3] - 10 &&
        t - above.box[3] < 160 &&
        (child === '1' || subMarked)
      const sameRowAsPrior =
        prior?.material === above &&
        Math.abs(t - prior.box[1]) < 95 &&
        (+child === +prior.child + 1 || (subMarked && +child > +prior.child && +child <= +prior.child + 2))
      // Under an Arabic-numbered material (e.g. "2. 购物", "4. 里程表"), stacked vertical subquestions
      // must carry a sub-marker like (2) / ②; an un-parenthesized "3." is the next top-level question!
      const arabicParentRequiresSub = isArabicNumber(above.number)
      const stackedSibling =
        prior?.material === above &&
        (!arabicParentRequiresSub || subMarked) &&
        t >= prior.box[1] - 25 &&
        t - prior.box[3] < 280 &&
        (+child === +prior.child + 1 || (subMarked && +child > +prior.child && +child <= +prior.child + 2))
      if (first || sameRowAsPrior || stackedSibling) {
        material = above
        parent = above.number || prior?.parent
      }
    }
    const inheritedPending =
      !material &&
      !parent &&
      prior?.pendingParent &&
      child &&
      (+child === +prior.child + 1 || (subMarked && +child > +prior.child)) &&
      (Math.abs(t - prior.box[1]) < 95 || t - prior.box[3] < 280)
    if (inheritedPending) parent = prior.parent
    const pendingParent =
      parent &&
      !material &&
      (t < 260 ||
        row.studentCorrect === null ||
        (prior?.pendingParent && prior.parent === parent))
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

  // Fallback for real-world VLM outputs where the shared parent stem was embedded
  // directly into subquestion (1)'s prompt instead of materials[], leaving (2), (3)...
  // without the parent stem. Propagate the shared parent stem to all subsequent siblings!
  let embedded
  for (let i = 0; i < items.length; i++) {
    const q = items[i]
    if (!q || !validBox(q.box)) continue
    if (q.material) {
      embedded = undefined
      continue
    }
    const emb = splitEmbeddedParent(q.prompt)
    if (emb) {
      const parentNum =
        q.parentNumber ||
        numberOf(
          emb.stem.match(/^(?:第\s*)?([1-9]\d{0,2}|[一二三四五六七八九十百]{1,4})\s*[、.．)）:：]/)?.[1],
        ) ||
        (q.sourceNumber && q.sourceNumber !== '1' ? q.sourceNumber : undefined)
      embedded = {
        stem: emb.stem,
        parentNum,
        firstBox: q.box,
        lastBox: q.box,
        lastChild: 1,
        diagram: !!q.diagram,
      }
      continue
    }
    if (!embedded) continue
    const promptChild = subNumberFromPrompt(q.prompt)
    const rawChild =
      (q.sourceNumber && q.sourceNumber.includes('-')
        ? q.sourceNumber.split('-').at(-1)
        : q.sourceNumber) || promptChild
    const childNum = Number(rawChild)
    const subMarked = hasSubMarker(q)
    const sameParent = Boolean(
      embedded.parentNum && q.parentNumber && q.parentNumber === embedded.parentNum,
    )
    const sequential =
      Number.isInteger(childNum) &&
      childNum > embedded.lastChild &&
      childNum <= embedded.lastChild + 2 &&
      (subMarked || sameParent || (!q.parentNumber && childNum === embedded.lastChild + 1))
    const nearPrev =
      Math.abs(q.box[1] - embedded.lastBox[1]) < 95 ||
      (q.box[1] >= embedded.lastBox[1] - 25 && q.box[1] - embedded.lastBox[3] < 280)
    if (sequential && nearPrev && !String(q.prompt || '').startsWith(embedded.stem)) {
      const [fl, ft, fr, fb] = embedded.firstBox
      const [cl, ct, cr] = q.box
      // Reuse the already-isolated shared material for subsequent siblings (3), (4)...
      let m = embedded.material
      if (!m && embedded.diagram) {
        const sharedBox =
          ct - ft >= 45 && ct < fb
            ? [Math.min(fl, cl), ft, Math.max(fr, cr), Math.max(ft + 25, ct - 4)]
            : embedded.firstBox
        if (validBox(sharedBox)) {
          m =
            materials.find((x) => x.text === embedded.stem && x.box.join() === sharedBox.join()) ||
            (() => {
              const created = {
                number: embedded.parentNum,
                box: sharedBox,
                text: embedded.stem,
                kind: 'figure',
                continues: false,
              }
              materials.push(created)
              return created
            })()
          embedded.material = m
        }
      }
      if (m) {
        q.material = m
        if (embedded.parentNum) {
          q.parentNumber = embedded.parentNum
          if (rawChild && !String(q.sourceNumber || '').startsWith(embedded.parentNum + '-')) {
            q.sourceNumber = embedded.parentNum + '-' + rawChild
          }
        }
      } else {
        // Pure text shared parent stem: prepend cleanly without duplicating subquestion (1)'s crop.
        q.prompt = (embedded.stem + '\n' + q.prompt).slice(0, 5000)
        if (embedded.parentNum) {
          q.parentNumber = embedded.parentNum
          if (rawChild && !String(q.sourceNumber || '').startsWith(embedded.parentNum + '-')) {
            q.sourceNumber = embedded.parentNum + '-' + rawChild
          }
        }
      }
      embedded.lastChild = childNum
      embedded.lastBox = q.box
    } else if (!sequential || !nearPrev) {
      embedded = undefined
    }
  }

  for (const m of materials) {
    if (m.number && !items.some((q) => q.material === m) && (m.box[3] > 700 || !items.length))
      m.continues = true
  }
  return { items, materials }
}

// Printed instructions can be visible to OCR even if the vision model
// omitted a bare continuation at the top of a page. Also use OCR prefixes
// to detach independent top-level questions ("3. ...") that VLM over-attached
// to an earlier Arabic-numbered material ("2. 购物"), and detect top-of-page
// parenthesized continuations like "(3) 请提出其他数学问题...".
export function locatePageEdges(page, spans) {
  if (!spans?.length || !page.items.length) return
  // Recover the printed parent number when the whole-page model omitted it
  // or borrowed the previous section number. Match the actual heading text,
  // not a nearby unrelated number.
  for (const m of page.materials || []) {
    if (m.number && isArabicNumber(m.number)) continue
    const norm = s => String(s || '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')
    const title = norm(m.text)
    const hit = spans.find(s => {
      const match = s.text.normalize('NFKC').trim().match(/^([1-9]\d?)\s*[.、．]\s*(.{2,})/)
      const label = match && norm(match[2])
      return label && title.includes(label) && s.r > m.box[0] && s.l < m.box[2] && Math.abs(s.t-m.box[1]) <= 80
    })
    if (!hit) continue
    m.number = hit.text.normalize('NFKC').trim().match(/^([1-9]\d?)/)[1]
    for (const q of page.items) {
      if (q.material !== m) continue
      const child = String(q.sourceNumber || '').split('-').at(-1)
      q.parentNumber = m.number
      if (child) q.sourceNumber = m.number + '-' + child
    }
  }
  // 1. Detach top-level numbered questions ("3. ...", "4. ...", "5. ...") that were
  // over-attached by the VLM to an Arabic-numbered material ("2. 购物") whose real
  // subquestions are parenthesized ("(1)", "(2)").
  const matHasParenChild = new Set()
  for (const q of page.items) {
    if (!q.material) continue
    const [l, t, r, b] = q.box
    const hit = spans.find(
      (s) => s.r > l && s.l < r && Math.abs(s.t - t) < 65 && /^[（(]\s*[1-9]\d?\s*[)）]/.test(s.text.trim()),
    )
    if (hit || hasSubMarker(q)) matHasParenChild.add(q.material)
  }
  let detachedAfter = null
  for (const q of page.items) {
    if (!q.material) continue
    if (detachedAfter && q.material === detachedAfter) {
      delete q.material
      delete q.parentNumber
      if (q.sourceNumber?.includes('-')) q.sourceNumber = q.sourceNumber.split('-').at(-1)
      q.diagram = false
      continue
    }
    if (!isArabicNumber(q.material.number) && !matHasParenChild.has(q.material)) continue
    const [l, t, r] = q.box
    const topSpan = spans.find(
      (s) =>
        s.r > l &&
        s.l < r &&
        Math.abs(s.t - t) < 55 &&
        /^([1-9]\d?)\s*[.．、](?!\d)/.test(s.text.normalize('NFKC').trim()),
    )
    if (topSpan) {
      const topNum = topSpan.text.normalize('NFKC').trim().match(/^([1-9]\d?)\s*[.．、]/)[1]
      if (
        matHasParenChild.has(q.material) ||
        (isArabicNumber(q.material.number) && Number(topNum) > Number(q.material.number))
      ) {
        detachedAfter = q.material
        delete q.material
        delete q.parentNumber
        q.sourceNumber = topNum
        q.diagram = false
      }
    }
  }

  const first = page.items.toSorted((a, b) => a.box[1] - b.box[1])[0]
  const last = page.items.toSorted((a, b) => b.box[3] - a.box[3])[0]
  const end = spans.find(
    (s) => s.t >= Math.max(680, last.box[1]) && s.t <= last.box[3] + 50 && nextPage.test(s.text),
  )
  if (end && !last.flow) last.flow = 'next'

  // Check if OCR sees a parenthesized subquestion >= (2) right at the top of the page (e.g. "(3)请提出...")
  if (!first.flow && first.box[1] < 245 && !first.material) {
    const firstSpan = spans.find(
      (s) =>
        s.r > first.box[0] &&
        s.l < first.box[2] &&
        Math.abs(s.t - first.box[1]) < 55 &&
        /^[（(]\s*([2-9]|\d{2})\s*[)）]/.test(s.text.normalize('NFKC').trim()),
    )
    if (firstSpan && !page.materials?.some((m) => m.box[1] < first.box[1])) {
      first.flow = 'previous'
    }
  }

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
  if (q.sourceNumber && m.number) {
    const child = String(q.sourceNumber).split('-').at(-1)
    q.sourceNumber = m.number + '-' + child
  }
  if (m.text && !q.prompt.startsWith(m.text)) q.prompt = (m.text + '\n' + q.prompt).slice(0, 5000)
  q.parts = [{ role: 'material', kind: m.kind, delta, rect: m.rect }, ...(q.parts || [])]
  q.diagram = true
}

export function boundaryPlans(a, b) {
  if (a.subject !== b.subject) return []
  const tail = a.items.toSorted((x, y) => y.box[3] - x.box[3])[0]
  const head = b.items.toSorted((x, y) => x.box[1] - y.box[1])[0]
  if (!head || head.flow === 'next') return []
  const headChildNum = Number(
    (head.sourceNumber?.includes('-') ? head.sourceNumber.split('-').at(-1) : head.sourceNumber) ||
      subNumberFromPrompt(head.prompt),
  )
  const tailChildNum = tail
    ? Number(
        (tail.sourceNumber?.includes('-') ? tail.sourceNumber.split('-').at(-1) : tail.sourceNumber) ||
          subNumberFromPrompt(tail.prompt),
      )
    : NaN
  const sharedTail = tail?.parts?.find(p => p.role === 'material' && p.delta === 0)
  const sameMaterialRect = (m,p) => m.rect && p?.rect &&
    ['x','y','w','h'].every(k => Math.abs(m.rect[k]-p.rect[k]) < .012)
  const group = a.materials?.find(
    (m) =>
      (m.continues || head.flow === 'previous') &&
      ((m.number && (m.number === head.parentNumber ||
        (!head.parentNumber &&
          m.continues &&
          (head.sourceNumber === '1' || /^[（(]?\d+[)）]/.test(head.prompt))) ||
        (!head.parentNumber &&
          head.flow === 'previous' &&
          tail?.parentNumber === m.number &&
          Number.isInteger(headChildNum) &&
          Number.isInteger(tailChildNum) &&
          headChildNum === tailChildNum + 1))) ||
        (!head.parentNumber && head.flow === 'previous' && head.box[1] < 260 &&
          tail?.box[3] >= 780 && sameMaterialRect(m, sharedTail) &&
          Number.isInteger(headChildNum) && Number.isInteger(tailChildNum) &&
          headChildNum === tailChildNum + 1)),
  )
  if (
    group &&
    !head.parts?.length &&
    !(tail?.flow === 'next' && tail.sourceNumber && tail.sourceNumber === head.sourceNumber)
  ) {
    const children = []
    for (const item of b.items) {
      const prevMain = children.at(-1)?.main
      const itemChild = Number(
        (item.sourceNumber?.includes('-') ? item.sourceNumber.split('-').at(-1) : item.sourceNumber) ||
          subNumberFromPrompt(item.prompt),
      )
      const prevChild = prevMain
        ? Number(
            (prevMain.sourceNumber?.includes('-')
              ? prevMain.sourceNumber.split('-').at(-1)
              : prevMain.sourceNumber) || subNumberFromPrompt(prevMain.prompt),
          )
        : 0
      const isSiblingChild =
        item !== head &&
        prevMain &&
        ((group.number && item.parentNumber === group.number) ||
          (!item.parentNumber &&
            Number.isInteger(itemChild) &&
            itemChild === prevChild + 1 &&
            (item.flow === 'previous' ||
              hasSubMarker(item) ||
              Math.abs(item.box[1] - prevMain.box[1]) < 95 ||
              item.box[1] - prevMain.box[3] < 280)))
      if (
        item.saved ||
        item.parts?.length ||
        (item === head ? item.flow !== 'previous' : item.flow !== 'previous' && !isSiblingChild) ||
        (item.parentNumber && item.parentNumber !== group.number) ||
        (item !== head && !isSiblingChild)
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
