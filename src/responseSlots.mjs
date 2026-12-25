// Only a single, closed arithmetic exercise or a unit conversion can
// have an inferred numeric answer slot. Never split identities in prose,
// equations with variables, chains, choices, comparisons or judgement items.
const units='千米|厘米|分米|毫米|公里|平方米|平方厘米|平方分米|千克|毫升|分钟|小时|米|元|角|分|克|吨|升|时|秒|天|km|cm|mm|dm|m|kg|g'
const quantity=new RegExp('^(?:\\d+(?:\\.\\d+)?(?:'+units+'))+$','i')
const valuePattern=new RegExp('^(?:\\(?([-+]?\\d+(?:\\.\\d+)?)\\)?|\\(\\)|_+|□|\\?)?('+units+')?$','i')
const compact=s=>String(s||'').normalize('NFKC').replace(/\s/g,'').replace(/[−–]/g,'-').replaceAll('*','×').replaceAll('/','÷')
export function expressionSlot(raw){
  const text=String(raw||'').trim()
  const prefix=text.match(/^(?:[（(]\d+[）)](?=\s*\d)|\d{1,3}[、．](?=\s*\d)|\d{1,3}\.(?!\d))\s*/)?.[0]||''
  const body=text.slice(prefix.length)
  const sides=body.split(/[=＝]/)
  if(sides.length!==2)return
  const left=compact(sides[0]),right=compact(sides[1])
  const value=right.match(valuePattern)
  if(!value)return
  const conversion=quantity.test(left)&&!!value[2]
  if(!conversion && !/^[\d().]+(?:[+\-×÷][\d().]+)+$/.test(left))return
  const unit=value[2]||''
  return {left,prefix,conversion,unit,value:value[1]||'',stem:prefix+sides[0].trim()+' =',empty:prefix+sides[0].trim()+' = '+(unit?'（　　）'+unit:'______')}
}
export function normalizePromptSlot(prompt){
  const slot=expressionSlot(prompt)
  if(slot?.conversion && !slot.value)return slot.empty
  return prompt
}
export function splitResponse(prompt,student) {
  const slot=expressionSlot(prompt)
  const tail=compact(student).split('=').at(-1)
  if(!slot || !slot.value || !tail || ![slot.value,slot.value+slot.unit].includes(tail))return
  return {prompt:slot.unit?slot.empty:slot.stem,student:tail}
}
export function moneyConversion(prompt){
  const slot=expressionSlot(prompt)
  if(!slot?.conversion||slot.unit!=='元'||!/^(?:\d{1,6}元)?(?:\d{1,6}角)?(?:\d{1,6}分)?$/.test(slot.left))return
  let n=0
  for(const [,v,u] of slot.left.matchAll(/(\d+)(元|角|分)/g))n+=Number(v)*({元:100,角:10,分:1})[u]
  const value=String(n/100)
  return {value,unit:'元',display:value+'元'}
}

function eligible(b) {
  return ['question','grid','text','sub'].includes(b.type)&&!b.choices?.length&&!b.table?.length&&!b.items?.length
}
export function needsReadings(paper){
  return paper.blocks.some(b=>eligible(b)&&[b.text,...(b.rows?.flat()||[])].some(s=>expressionSlot(s?.replace(/[√✓✔✕✗✘×]\s*$/u,''))?.value))
}
export function rebuildPaper(paper,readings=[]){
  if(paper.reviewed || paper.rebuilt || !paper.blocks.length)return paper
  const used=new Set()
  const candidates=readings.filter(q=>!q.diagram).map(q=>({q,slot:expressionSlot(q.prompt)}))
  let judge=false
  const expanded=paper.blocks.flatMap(b=>{
    if(b.type!=='grid'||b.text||b.column||b.space||!b.rows?.length||b.rows.some(row=>row.length!==1)) return [b]
    const anchors=b.rows.map(([s])=>candidates.find(({slot})=>slot&&slot.left===expressionSlot(s)?.left)?.q.rect)
    if(anchors.some((r,i)=>!r||r.w<.4||(i>0&&r.y<anchors[i-1].y+.08)))return [b]
    return b.rows.map(([text])=>({type:'question',text,uncertain:b.uncertain}))
  })
  const blocks=expanded.map(block=>{
    const b={...block}
    if(b.type==='section')judge=/判断|对错|正确.{0,8}错误/.test(b.text||'')
    if(!eligible(b)||judge)return b
    function process(s,standalone){
      // Marks may appear as separate trailing glyphs on an arithmetic response.
      const stripped=s.replace(/\s*[√✓✔✕✗✘×]\s*$/u,'')
      const slot=expressionSlot(stripped)
      if(!slot)return s
      const number=slot.prefix.match(/\d+/)?.[0]
      const hits=candidates.filter(({q,slot:a})=>!used.has(q)&&a?.left===slot.left&&
        (!number||!q.sourceNumber||number===q.sourceNumber))
      const match=hits.length===1?hits[0]:undefined
      const q=match?.q
      if(q?.rect && standalone && !b.column && !b.rows && (!b.text?.includes('\n'))) {
        const {x,y,w,h}=q.rect
        if([x,y,w,h].every(Number.isFinite)&&x>=0&&y>=0&&w>0&&h>0&&x+w<=1.001&&y+h<=1.001)
          b.position={x,y,w,h}
      }
      if(!slot.value){
        if(slot.unit)return slot.empty
        // An OCR pass can miss an existing unit or number even on empty lines.
        if(match?.slot?.unit)return slot.stem+' （　　）'+match.slot.unit
        if(q && /[=＝]\s*$/.test(stripped))return slot.empty
        return stripped
      }
      const answer=compact(q?.student).split('=').at(-1)
      const corroborated=answer && [slot.value,slot.value+slot.unit].includes(answer)
      const evidence=q && (['cross','tick'].includes(q.mark) || !match.slot.value)
      if(!corroborated || !evidence || q.confidence<.8 || /判断|对错/.test(q.topic||'')){
        b.uncertain=true
        return s
      }
      used.add(q)
      // Keep a unit printed after the answer even if absent from the grading transcription.
      const serial=!slot.prefix&&q.sourceNumber?String(q.sourceNumber)+'. ':''
      return serial+slot.empty
    }
    if(b.text)b.text=process(b.text,true)
    if(b.type==='grid'&&b.rows)b.rows=b.rows.map(row=>row.map(cell=>process(cell,false)))
    return b
  })
  // Never let a successful HTTP response disguise an empty/header-only transcription.
  if(!blocks.some(b=>['question','grid','match','table','figure'].includes(b.type)||
    (b.type==='text'&&/[=＝？?()（）_□]/.test(b.text||'')))){
    throw Error('未读到可排版的完整题目，请对照原卷后重试。')
  }
  return {...paper,blocks,rebuilt:true}
}
