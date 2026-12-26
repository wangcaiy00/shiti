import { validatedTableStyle } from '../src/table-style.mjs'
import { requireThat as check } from './deepseek.mjs'

export const transcriptionGuide = `你是试卷排版员。完整录入整页原印刷内容，按原格式重建一张【无阴影、无倾斜、无手写笔迹】的全新空白试卷。不要解答、修正错选项、改动数据或题号、推断缺失内容。排除全部学生手写作答、涂改废稿、批改痕迹、学生连线、演算和书缝外相邻另一页露出的残字。输入图片四周若带有 0-1000 蓝色横向与纵向坐标刻度，请严格参照刻度定位插图坐标。只返回 JSON {"blocks":[...]}，按原卷从上到下真实阅读顺序排列。
块含 type 及适用字段。纯文本保留汉字、单位、标点、题号、分数、小数点；中文句中使用全角标点（，；：。！？），小数点、算式符号与英文单位保持半角。填空括号只写（　　）（若该空需要填写多个月份或较长文字，用长括号（　　　　　　）留足书写宽度）、□ 或 ______（横线填空保留至少6个下划线并保留紧跟的印刷单位或提示词，如“______元  读作：__________元”），等号后要作答的只写到等号。判断题每小题为 question，末尾保留（　　）（去掉学生写的√/×），绝不可把判断题题干本身用于判断正误的等式数字（如“2. 3角7分＝3.7元”“3. 8.4－3.2＝52”）误当成学生作答删掉！页底装订页码不必作为正文块输出。残缺页眉只录清晰可读的字（如“小学数学练习”或“三年级·上册”）。不添加原图没有的内容。
title 整卷大标题，section 大题标题，sub 小节标题，text 印刷段落（如“时间：90分钟  满分：100分”副标题、页眉或说明）：用 text 字段保留原文，包括题型、序号、说明和分值。务必保留从中间开始的原编号（如页首直接从“(3)”开始的跨页子题）。
question 单道题：text 为完整原题干（包括印刷题号，题号后空一格）。选项另放在 choices 字符串数组，每项保留 A. 等原标号，cols 为每行选项数；题内表格另填 table 二维字符串数组，逐行逐格原样抄（需要学生手写填写的空白单元格填 ""，绝不可把学生手写的“正”字、“√”或得数抄进空白卷表格！原印刷自带的数据如正字统计才原样保留）。
grid 无边框多栏如口算、比大小、脱式计算、竖式、插图下方的并排填空横线、成组小题：rows 二维字符串数组，按原图从左到右、从上到下逐格抄。极其重要：① 凡是“在○里填上＞、＜或＝”“比一比”“直接写得数”“用竖式计算”等题，输出完题干后必须紧接着输出 grid 块列出其下方全部印刷算式（比大小填符号处必须用 ○ 表示，如 [["3.15 ○ 3.51", "2.76 ○ 4.03", "2.18 ○ 1.82", "4.33 ○ 4.3"]]），绝不可只输出题干而漏掉下面的算式！② 看图填空题（如人民币“1. 读一读，写一写。”）输出插图 figure 块后，必须紧接着用 grid 块输出插图下方的印刷填空行（如 [["______元  读作：__________元", "______元  读作：__________元"]]），去掉学生手写答案与左侧涂改，绝不可漏掉填空横线与“元/读作”！③“用竖式计算”若原卷印的是横式（如“2.7+3.8=”）下方留白让学生列竖式，则 grid 每格只写印刷横式“2.7+3.8=”并设 space 为 4；仅当原卷本身印好了竖式格式时才按三行写竖式。脱式计算设 space 为 3 到 4，普通口算设 1。table 有框表格（含卷首“题号/得分”表、题目已知数据表、学生待填空白表）均用 rows（学生待填格填 ""）。match 左右列文字连线题用 rows，逐行左右各一项，保持原顺序，不配对。
figure 插图、人民币纸币硬币图、人物运动场景统计图、商品价格与促销牌插图、文具价格图、几何图、路线图、看图连线整组图：务必按原卷真实上下位置输出，绝不可漏掉任何插图，也绝不可把插图简化成纯文字价格行！对于原卷上任何没有被学生手写连线横穿破坏的印刷插图（包括人民币图、运动人物统计图、文具价格图、购物商品及“促销满30元立减2.4元”爆炸贴整组图等），必须在 figure 块上提供准确的 sourceBox:[左,上,右,下]（0-1000 刻度，紧贴整组印刷插图及图内印刷价格框/促销贴外缘，严禁把上方题干文字或下方小题题干/学生手写算式框入 sourceBox！），系统将直接从原卷高清提取、水平纠偏并白底化该原版插图！同时也可填写 height 与 items 作为矢量备选（或仅提供 sourceBox）。若为看图连线题且学生手写连线横穿插图中间，则不填 sourceBox，改用 items 矢量图元重建：height 为图高相对版心宽的千分数，items 列全独立部件，每项 {"icon":"图元名","box":[左,上,右,下]}。box 相对本图块横纵各0至1000，左上为原点。可用图元 cat,bird,snail,rabbit,fish,apple,star,tree,house,cube,cylinder,circle,triangle,rect,square,dot,clock,label。house 指定 view 为 perspective、front、side 或 top，door 为 left、right、front 或 none，chimney 为 left、right 或 none。动物用 facing 为 left、right 或 back。label 用 text 写原标注。clock 用 text 写时分。可用常见实物 pear,orange,banana,watermelon,strawberry,dog,butterfly,panda,flower,pencil,eraser,ruler,book,backpack,pencilcase,cup,umbrella,car,bus,train,bike,plane,boat,ball,sun,cloud,snow,shirt,shoe,person,music,football,basketball,rope,chicken,duck,grapes,carrot,tomato,table,chair,bottle,hat,moon,cone,banknote,coin,fractionCircle。其他图形用 icon 为 lines 的折线，paths 为多条折线数组 [x1,y1,x2,y2,...]。不得返回代码、SVG、图片链接。
通常单栏，不填写 column；若确实左右独立分栏，左栏各块 column=1 右栏 column=2。应用题/解决问题务必在每道小题 question 上指定 space 为 4 到 5 行留足答题空间。模糊难辨在块上填 uncertain:true。没有习题或正文返回 {"blocks":[]}。完成后逐项核对：插图有无全部给 sourceBox、比大小 ○ 算式有无漏录、插图下方的填空横线有无漏录、表格待填格是否已清空。`

const kinds = new Set([
  'title',
  'section',
  'sub',
  'text',
  'question',
  'grid',
  'table',
  'match',
  'figure',
])
const icons = new Set(
  'cat bird snail rabbit fish apple star tree house cube cylinder circle triangle rect square dot clock label lines pear orange banana watermelon strawberry dog butterfly panda flower pencil eraser ruler book backpack pencilcase cup umbrella car bus train bike plane boat ball sun cloud snow shirt shoe person music football basketball rope chicken duck grapes carrot tomato table chair bottle hat moon cone banknote coin fractionCircle'.split(
    ' ',
  ),
)
function assert(value) {
  check(value, 502, '原卷内容不完整，请重试或换用清晰的整页照片。')
}
function plain(value, max = 1600) {
  assert(typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
  const s = String(value).trim()
  assert(s.length <= max)
  return s
}
function rows(value) {
  assert(Array.isArray(value) && value.length > 0 && value.length <= 60)
  const matrix = value.map((row) => {
    assert(Array.isArray(row) && row.length > 0 && row.length <= 24)
    return row.map((s) => plain(s ?? '', 400))
  })
  assert(matrix.some((row) => row.some(Boolean)))
  return matrix
}
function drawing(item) {
  assert(item && icons.has(item.icon) && Array.isArray(item.box) && item.box.length === 4)
  const valid = (v) => Number.isFinite(v) && v >= 0 && v <= 1000
  const [l, t, r, b] = item.box
  assert(item.box.every(valid) && l < r && t < b)
  const shape = { icon: item.icon, box: item.box }
  if (item.icon === 'lines') {
    assert(Array.isArray(item.paths) && item.paths.length > 0 && item.paths.length <= 100)
    shape.paths = item.paths.map((line) => {
      assert(Array.isArray(line))
      const coords = line.flat()
      assert(
        coords.length >= 4 && coords.length <= 400 && coords.length % 2 === 0 && coords.every(valid),
      )
      return coords
    })
  }
  if (['label','clock','banknote','coin','fractionCircle'].includes(item.icon)) {
    shape.text = plain(item.text, 120)
    assert(shape.text)
    if(item.icon==='banknote'||item.icon==='coin') assert(/^(?:\d{1,3})(?:元|角|分)$/.test(shape.text))
    if(item.icon==='fractionCircle'){ const [n,d]=shape.text.split('/').map(Number);assert(/^\d+\/\d+$/.test(shape.text)&&Number.isInteger(n)&&Number.isInteger(d)&&n>=0&&n<=d&&d>=2&&d<=24) }
  }
  for (const [key, values] of Object.entries({
    view: ['perspective', 'front', 'side', 'top'],
    door: ['left', 'right', 'front', 'none'],
    chimney: ['left', 'right', 'none'],
    facing: ['left', 'right', 'back'],
  }))
    if (values.includes(item[key])) shape[key] = item[key]
  return shape
}
export function readPaper(input) {
  assert(Array.isArray(input?.blocks) && input.blocks.length > 0 && input.blocks.length <= 180)
  const blocks = input.blocks.map((b) => {
    assert(b && kinds.has(b.type))
    const out = { type: b.type }
    if (b.text != null) out.text = plain(b.text, 3200)
    if(b.position && typeof b.position==='object'){
      const {x,y,w,h}=b.position
      if([x,y,w,h].every(Number.isFinite)&&x>=0&&y>=0&&w>0&&h>0&&x+w<=1.001&&y+h<=1.001)out.position={x,y,w,h}
    }
    if (b.uncertain === true) out.uncertain = true
    if (b.column === 1 || b.column === 2) out.column = b.column
    if (Number.isFinite(b.space)) out.space = Math.min(18, Math.max(0, Math.round(b.space)))
    if (['grid', 'table', 'match'].includes(b.type)) out.rows = rows(b.rows)
    else if (b.type === 'figure') {
      let hasSourceBox = false
      if (Array.isArray(b.sourceBox) && b.sourceBox.length === 4) {
        const sb = b.sourceBox.map(Number)
        if (
          sb.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000) &&
          sb[2] - sb[0] >= 25 &&
          sb[3] - sb[1] >= 16
        ) {
          out.sourceBox = sb.map((v) => Math.round(v))
          hasSourceBox = true
        }
      }
      if (Number.isInteger(b.cropVersion) && b.cropVersion > 0 && b.cropVersion <= 100) out.cropVersion = b.cropVersion
      if (
        typeof b.imageUrl === 'string' &&
        /^data:image\/(?:png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(b.imageUrl) &&
        b.imageUrl.length < 2800000
      ) {
        out.imageUrl = b.imageUrl
        if (Number.isFinite(b.imageAspect) && b.imageAspect > 0.03 && b.imageAspect < 12) {
          out.imageAspect = Number(b.imageAspect)
        }
        if (Number.isFinite(b.widthFrac) && b.widthFrac >= 0.15 && b.widthFrac <= 1) {
          out.widthFrac = Number(b.widthFrac)
        }
      }
      if (Array.isArray(b.figureCaptions) && b.figureCaptions.length >= 2 && b.figureCaptions.length <= 24 && b.figureCaptions.every((v) => typeof v === 'string' && /^\d+(?:\.\d+)?元(?:\/[\p{L}]+)?$/u.test(v)))
        out.figureCaptions = b.figureCaptions.slice()
      const hasItems = Array.isArray(b.items) && b.items.length > 0
      if (Array.isArray(b.items)) {
        // When items is explicitly passed without a valid sourceBox, enforce strict item validation!
        if (!hasSourceBox || hasItems) {
          assert(b.items.length > 0 && b.items.length <= 120)
          try {
            out.items = b.items.map(drawing)
          } catch (err) {
            if (!hasSourceBox) throw err
          }
        }
      }
      assert(hasSourceBox || Boolean(out.imageUrl) || Boolean(out.items?.length))
      out.height = Math.max(60, Math.min(1600, Number(b.height) || 260))
    } else assert(out.text)
    if (b.table?.length) out.table = rows(b.table)
    const tableStyle = validatedTableStyle(b.tableStyle, out.table || (b.type === 'table' ? out.rows : undefined))
    if (tableStyle) out.tableStyle = tableStyle
    if (b.choices?.length) {
      assert(Array.isArray(b.choices) && b.choices.length <= 20)
      out.choices = b.choices.map((v) => plain(v, 800))
      assert(out.choices.every(Boolean))
      out.cols = Math.min(
        out.choices.length,
        Math.max(1, Math.round(+b.cols || Math.min(4, out.choices.length))),
      )
      out.text = out.text?.replace(
        /(?<![点角边线面图段])[（(]\s*[A-HＡ-Ｈ]\s*[)）]/gu,
        '（　　）',
      )
    }
    return out
  })
  assert(JSON.stringify(blocks.map(({ imageUrl: _img, ...rest }) => rest)).length < 90000)
  return { schema: 1, blocks }
}
