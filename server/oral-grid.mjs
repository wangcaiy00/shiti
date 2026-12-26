import sharp from 'sharp'
import { structured } from './vision.mjs'

// Printed arithmetic and handwriting are different evidence. Do not use the
// expected answer to choose between ambiguous handwritten digits.
const normalize = s => String(s || '').normalize('NFKC').replace(/[−－]/g,'-').replace(/[＋]/g,'+').replace(/×/g,'*').replace(/(?<=\d)[xX](?=\d)/g,'*').replace(/÷/g,'/').replace(/\s/g,'')
const expression = s => {
  const m=normalize(s).match(/^\(?(\d{1,7}(?:\.\d{1,3})?)([+*/-])(\d{1,7}(?:\.\d{1,3})?)=(.*)$/)
  return m?[m[0],String(Number(m[1]))+m[2]+String(Number(m[3])),m[4]]:null
}
const number = s => /^-?\d+(?:\.\d{1,3})?$/.test(normalize(s)) ? normalize(s) : ''
const label = s => s.replace('*','×').replace('/','÷')+'='
const center = b => (b[1]+b[3])/2
function extractItems(q) {
  return String(q.prompt||'').split(/[\n；;]+/).flatMap(s=>{
    const line=s.replace(/^(?:\d+[.、．]\s*)?(?:直接写出得数|直接写得数|口算|计算)[：:。.\s]*(?:[（(]\d+分[）)])?\s*/,'').trim()
    const m=expression(line)||expression(line+'=')
    return m?[m[1]]:[]
  })
}
function firstReading(q, keys, k) {
  const parts=String(q.student||'').split(/[\n；;]+/).map(s=>s.trim())
  // Prefer explicitly paired equations; positional assignment only if every
  // original expression has a corresponding answer (including empty ones).
  for(const p of parts){const m=expression(p);if(m?.[1]===k)return number(m[2])}
  if(keys.length===1)return number(q.student)
  if(parts.length===keys.length)return number(parts[keys.indexOf(k)])
  return ''
}
export function findOralGrid(page, spans) {
  if(page.subject!=='数学'||!Array.isArray(spans))return null
  const header=spans.find(s=>s.l<500&&/^\s*\d{1,2}[.、．]\s*(?:口算|直接写出得数|直接写得数)/.test(s.text))
  if(!header)return null
  const num=header.text.match(/^\s*(\d+)/)?.[1]
  const following=spans.filter(s=>s.t>header.b+10&&s.l<header.l+100&&/^\s*(?:\d{1,2}[.、．]\s*(?:脱式|竖式|计算|比一比|列式|解决|填一填)|[一二三四五六七八九十]+[、.．]\s*)/.test(s.text))
  const bottom=following.length?Math.min(...following.map(s=>s.t)):Math.min(985,header.b+350)
  const candidates=page.items.filter(q=>{
    const explicit=/^(?:\d+[.、．]\s*)?(?:口算|直接写出得数|直接写得数)/.test(q.prompt)
    const sameNumber=String(q.sourceNumber||'').split('-')[0]===num
    return extractItems(q).length && (explicit || sameNumber || !q.sourceNumber) && center(q.box)>header.b-70&&center(q.box)<bottom+190
  })
  const proposed=[...new Set(candidates.flatMap(extractItems))].sort((a,b)=>b.length-a.length)
  const cells=spans.filter(s=>s.t>=header.b-3&&s.b<bottom&&s.l>30&&s.r<950&&s.b-s.t<65)
    .flatMap(s=>{
      const m=expression(s.text)
      if(m)return [{k:m[1],ocr:number(m[2]),s,box:[s.l,s.t,s.r,s.b]}]
      // The print OCR may miss '=' or confuse S/5. Recover the *location*
      // only when a page-model expression matches this specific OCR span;
      // a second visual reading must confirm the printed expression and answer.
      const normalized=normalize(s.text).replace(/^\(/,'')
      const eq=normalized.indexOf('=')
      let k
      if(eq>=0){const repaired=normalized.slice(0,eq).replace(/S/g,'5').replace(/O/g,'0').replace(/[lI]/g,'1');const parsed=expression(repaired+'=');if(parsed&&proposed.includes(parsed[1]))k=parsed[1]}
      else k=proposed.find(v=>normalized.startsWith(v)&&normalized.length>v.length&&/^[\dOoDdEeZzSs]+$/.test(normalized.slice(v.length)))
      return k?[{k,ocr:'',s,box:[s.l,s.t,s.r,s.b],inferred:true}]:[]
    })
  if(cells.length<4||cells.length>36||new Set(cells.map(x=>x.k)).size!==cells.length)return null
  // Cluster on x to identify columns, then order each one down the page.
  const columns=[]
  for(const c of [...cells].sort((a,b)=>a.s.l-b.s.l)){
    const col=columns.find(x=>Math.abs(x[0].s.l-c.s.l)<38)
    if(col)col.push(c);else columns.push([c])
  }
  if(columns.length<2||columns.some(col=>col.length<2))return null
  const keys=new Set(cells.map(c=>c.k))
  const group=page.items.filter(q=>{
    const found=extractItems(q)
    if(!found.length)return false
    const explicit=/^(?:\d+[.、．]\s*)?(?:口算|直接写出得数|直接写得数)/.test(q.prompt)
    const sameNumber=String(q.sourceNumber||'').split('-')[0]===num
    return explicit || ((sameNumber||!q.sourceNumber&&found.every(k=>keys.has(k)))&&center(q.box)>header.b-50&&center(q.box)<bottom+190) ||
      (found.some(k=>keys.has(k))&&center(q.box)>header.b-30&&center(q.box)<bottom+10)
  })
  const modelKeys=group.flatMap(extractItems)
  if(!group.length||new Set(modelKeys.filter(k=>keys.has(k))).size<2)return null
  for(const col of columns)col.sort((a,b)=>a.s.t-b.s.t)
  const missing=[...new Set(modelKeys.filter(k=>!keys.has(k)))]
  if(missing.length){
    // Repair only an unambiguous internal row gap corroborated by an independent
    // printed expression from the page model. The crop must confirm it again.
    const n=Math.max(...columns.map(c=>c.length)),short=columns.filter(c=>c.length===n-1)
    if(missing.length!==1||short.length!==1||columns.some(c=>c.length<n-1)||n<3)return null
    const col=short[0],q=group.find(q=>extractItems(q).includes(missing[0]))
    if(!q||q.box[2]<col[0].s.l-45||q.box[0]>col[0].s.r+45)return null
    const cy=s=>(s.t+s.b)/2
    const gaps=columns.filter(c=>c.length===n).flatMap(c=>c.slice(1).map((x,i)=>cy(x.s)-cy(c[i].s))).sort((a,b)=>a-b)
    const spacing=gaps[Math.floor(gaps.length/2)]
    const holes=col.slice(1).map((x,i)=>({i:i+1,gap:cy(x.s)-cy(col[i].s)})).filter(x=>x.gap>spacing*1.55&&x.gap<spacing*2.55)
    if(!spacing||holes.length!==1)return null
    const i=holes[0].i,a=col[i-1].s,b=col[i].s
    const s={l:Math.min(a.l,b.l),r:Math.max(a.r,b.r),t:(a.t+b.t)/2,b:(a.b+b.b)/2}
    col.splice(i,0,{k:missing[0],ocr:'',s,box:[s.l,s.t,s.r,s.b],inferred:true})
  }
  const result=columns.flat()
  for(let i=0;i<result.length;i++){
    const c=result[i],col=columns.find(g=>g.includes(c)),index=col.indexOf(c)
    const previous=col[index-1],next=col[index+1],after=columns[columns.indexOf(col)+1]
    c.box=[Math.max(0,c.s.l-9),Math.max(header.b,previous?(previous.s.b+c.s.t)/2:c.s.t-6),
      Math.min(after?after[0].s.l-10:975,c.s.r+19),Math.min(bottom,next?(c.s.b+next.s.t)/2:c.s.b+6)].map(Math.round)
    // Bounding text detectors can overlap slightly. Split adjacent rows
    // at the midpoint of their centers to keep each answer on its own row.
    if(previous)c.box[1]=Math.round(((previous.s.t+previous.s.b)/2+(c.s.t+c.s.b)/2)/2)
    else if(next)c.box[1]=Math.max(header.b,Math.round((3*center([c.s.l,c.s.t,c.s.r,c.s.b])-center([next.s.l,next.s.t,next.s.r,next.s.b]))/2))
    if(next)c.box[3]=Math.round((center([c.s.l,c.s.t,c.s.r,c.s.b])+center([next.s.l,next.s.t,next.s.r,next.s.b]))/2)
    else if(previous)c.box[3]=Math.min(bottom,Math.round((3*center([c.s.l,c.s.t,c.s.r,c.s.b])-center([previous.s.l,previous.s.t,previous.s.r,previous.s.b]))/2))
    if(c.box[3]<=c.box[1]||c.box[2]<=c.box[0])return null
    const originals=group.filter(q=>extractItems(q).includes(c.k))
    const first=originals.length===1?firstReading(originals[0],extractItems(originals[0]),c.k):''
    c.first=first
    c.id=i+1
    c.sourceNumber=num+'-'+(i+1)
  }
  return {cells:result,group}
}

async function cellSheet(prepared,cells) {
  const w=360,h=105,cols=3,rows=Math.ceil(cells.length/cols),layers=[]
  for(const [i,c] of cells.entries()){
    const [l,t,r,b]=c.box
    const left=Math.max(0,Math.floor(l/1000*prepared.width)),top=Math.max(0,Math.floor(t/1000*prepared.height))
    const width=Math.max(1,Math.min(prepared.width-left,Math.ceil((r-l)/1000*prepared.width)))
    const height=Math.max(1,Math.min(prepared.height-top,Math.ceil((b-t)/1000*prepared.height)))
    const crop=await sharp(prepared.levelRgb,{raw:{width:prepared.width,height:prepared.height,channels:3}})
      .extract({left,top,width,height}).resize(w-16,h-27,{fit:'contain',background:'white'}).jpeg().toBuffer()
    const x=i%cols*w,y=Math.floor(i/cols)*h
    layers.push({input:crop,left:x+8,top:y+23})
    const svg=Buffer.from('<svg width="'+w+'" height="22"><rect width="'+w+'" height="22" fill="#eee"/><text x="8" y="17" font-size="15" font-family="Arial" fill="black">#'+c.id+'</text></svg>')
    layers.push({input:svg,left:x,top:y})
  }
  return sharp({create:{width:w*cols,height:h*rows,channels:3,background:'white'}}).composite(layers).jpeg({quality:94}).toBuffer()
}
export async function rebuildOralGrid(config,prepared,page,spans) {
  const grid=findOralGrid(page,spans)
  if(!grid)return false
  const {cells,group}=grid
  const checkCells=cells.filter(c=>c.inferred||!c.first||c.first!==c.ocr)
  let audits=[]
  try{if(checkCells.length){
    const jpg=await cellSheet(prepared,checkCells)
    audits=await structured(config,
      '这是依次编号的独立小学口算小题裁片。逐格转录印刷的等号左边算式 printed（包含等号但不包含答案）及等号右边学生最后有效的手写答案 student，不要求解；如果旧数字划掉、覆盖或旁边另写数字，忽略废稿并记录最终数字。红色老师批改不要算学生答案。看不清写 unclear，确实空白写 blank。每个编号只返回一次，纯JSON {"items":[{"id":1,"printed":"印刷算式=","student":"数字字符串","status":"written|blank|unclear","confidence":0.95}]}。',
      {cells:checkCells.map(c=>({id:c.id}))},
      r=>Array.isArray(r?.items)?r.items:[],
      'data:image/jpeg;base64,'+jpg.toString('base64'))
  }}catch{}
  const repaired=cells.map(c=>{
    const found=audits.filter(a=>Number(a?.id)===c.id)
    const a=found.length===1?found[0]:null
    const matching=expression(a?.printed)?.[1]===c.k
    const audit=matching?a:null
    const fresh=audit?.status==='written'?number(audit.student):''
    const agreed=c.first&&c.ocr&&c.first===c.ocr?c.first:''
    let student='',confidence=.55
    if(fresh&&audit.confidence>=.86) {
      if((c.first&&c.first===fresh)||(c.ocr&&c.ocr===fresh)||(!agreed&&audit.confidence>=.92)){
        student=fresh;confidence=Math.max(.92,Math.min(.99,audit.confidence))
      }
    }else if(agreed&&!c.inferred){student=agreed;confidence=.94}
    const blank=audit?.status==='blank'&&audit.confidence>=.95&&!c.first&&!c.ocr
    if(blank)confidence=.96
    return {box:c.box,sourceNumber:c.sourceNumber,prompt:label(c.k),student,answer:'',explanation:'',topic:'口算',reason:'',
      mark:'none',confidence,diagram:false,_oralGrid:true,_oralUncertain:!student&&!blank,_initialCorrect:undefined}
  })
  // Replace the whole detected section atomically, including grouped parents.
  const insert=page.items.findIndex(q=>group.includes(q))
  const retained=page.items.filter(q=>!group.includes(q))
  retained.splice(insert,0,...repaired)
  page.items=retained
  return true
}
