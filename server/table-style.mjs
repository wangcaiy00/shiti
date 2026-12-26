import { structured } from './vision.mjs'
import { hasTable, isLegacyTable, validatedTableStyle } from '../src/table-style.mjs'
import { snapTableGeometry } from './table-boundary.mjs'

export const tableStyleGuide = '表格保持原卷的行列结构，包括合并格。所有被跨行或跨列覆盖的格留空字符串，不把学生作答抄入表格。保持可独立编辑的文本与空白答题格，不用表格截图。'

const validBox = box => Array.isArray(box)&&box.length===4&&box.every(v=>Number.isFinite(v)&&v>=0&&v<=1000)&&box[2]>box[0]&&box[3]>box[1]
export async function refineTableStyles(model, paper, prepared, url, force=false) {
  const targets=paper.blocks.flatMap((b,index)=>hasTable(b)&&(force||isLegacyTable(b))?[{index, rows:b.table||b.rows, preceding:paper.blocks.slice(Math.max(0,index-2),index).map(x=>x.text||'').filter(Boolean)}]:[])
  if (!targets.length || !prepared) return paper
  try {
    const result=await structured(model, tableStyleGuide+'\n现在只测量原卷几何坐标，不修改表格内容。严格读取图四周蓝色 0-1000 刻度。返回 {"content":[版心左坐标,版心右坐标],"tables":[{"index":提供的序号,"box":[左,上,右,下],"xLines":[每条竖边框从左到右的X刻度],"yLines":[每条横边框从上到下的Y刻度],"merges":[[起始行,起始列,跨行数,跨列数]]}]}。content 是正常印刷正文最左和最右边界，不含相邻页面和页边批改。box 紧贴该表格的四条最外边框。xLines/yLines 包含外边框，分别比列数/行数多1，坐标严格递增；在表中间测量，合并格内缺失的边框仍填写对应理论位置。不要用标准比例猜测。不同表格的坐标必须各自测量。', {tables:targets}, r=>{
      if(!Array.isArray(r.tables)||!Array.isArray(r.content)||r.content.length!==2||!r.content.every(Number.isFinite)||r.content[1]-r.content[0]<250) throw Error('无表格坐标')
      const map=new Map()
      const [cl,cr]=r.content.map(v=>Math.max(0,Math.min(1000,v)))
      for(const t of targets){
        const value=r.tables.find(x=>x.index===t.index)
        if(!validBox(value?.box))continue
        const geo=snapTableGeometry(prepared,value, t.rows)
        const [l,top,right,bottom]=geo.box
        const left=Math.max(0,(l-cl)/(cr-cl))
        const width=Math.min(1-left,(right-l)/(cr-cl))
        const style=validatedTableStyle({left,width,aspect:(bottom-top)*prepared.height/((right-l)*prepared.width),columns:geo.columns,heights:geo.heights,merges:value.merges},t.rows)
        if(style)map.set(t.index,style)
      }
      if(!map.size) throw Error('无有效表格样式')
      return map
    },prepared.rulerUrl||url)
    return {...paper,blocks:paper.blocks.map((b,i)=>result.has(i)?{...b,tableStyle:result.get(i)}:b)}
  } catch { return paper }
}
