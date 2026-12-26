const digit='零一二三四五六七八九',digitMap=new Map([...digit].map((d,i)=>[d,i]))
for(const [a,b]of Object.entries({'〇':'零','两':'二','壹':'一','贰':'二','叁':'三','肆':'四','伍':'五','陆':'六','柒':'七','捌':'八','玖':'九','拾':'十','佰':'百','仟':'千'}))digitMap.set(a,b)
const normalize=s=>[...String(s||'').normalize('NFKC')].map(ch=>typeof digitMap.get(ch)==='string'?digitMap.get(ch):ch).join('')
export const wantsCurrencyFacts=q=>!!q?.diagram && /人民币|纸币|硬币/.test(String(q.prompt||'')+' '+String(q.topic||'')) && /金额|读作|多少元|写一写|几元/.test(q.prompt||'')
function integerText(n){
  if(!Number.isInteger(n)||n<0||n>9999)return String(n)
  if(n===0)return '零'
  const parts=[],units=['','十','百','千']
  const all=String(n).split('').reverse().map(Number)
  let zero=false
  for(let i=all.length-1;i>=0;i--){
    if(!all[i]){zero=parts.length>0;continue}
    if(zero){parts.push('零');zero=false}
    if(!(i===1&&all[i]===1&&!parts.length))parts.push(digit[all[i]])
    parts.push(units[i])
  }
  return parts.join('')
}
export function amountReading(cents){
  if(!Number.isInteger(cents)||cents<0)return ''
  const whole=Math.floor(cents/100),fraction=String(cents%100).padStart(2,'0')
  return integerText(whole)+'点'+[...fraction].map(n=>digit[Number(n)]).join('')
}
function readChineseNumber(s){
  const text=normalize(s)
  const [whole,dec]=text.split('点')
  if(!whole||dec===undefined||!/^[零一二三四五六七八九]+$/.test(dec)||dec.length>2)return null
  let n=0,pending=0
  const units={十:10,百:100,千:1000}
  for(const c of whole){
    if(digit.includes(c)){pending=digit.indexOf(c);continue}
    if(units[c]) {n+=(pending||1)*units[c];pending=0}
    else return null
  }
  n+=pending
  const frac=Number([...dec].map(c=>digit.indexOf(c)).join('').padEnd(2,'0'))
  return n*100+frac
}
export function gradeCurrencyPanels(panels,student,needReading=true){
  if(!Array.isArray(panels)||!panels.length||panels.some(p=>p?.certain!==true||!Number.isInteger(p.cents)))return null
  const values=(String(student||'').normalize('NFKC').match(/\d+(?:\.\d+)?/g)||[]).map(v=>Math.round(Number(v)*100))
  const reads=normalize(student).match(/[零一二三四五六七八九十百千]+点[零一二三四五六七八九]+/g)||[]
  const answers=panels.map(p=>p.amount+'元'+(needReading?'，读作：'+amountReading(p.cents)+'元':''))
  const answer=answers.map((a,i)=>panels.length>1?(i===0?'左图：':i===1?'右图：':'第'+(i+1)+'图：')+a:a).join('；')
  // If the student's two blanks are not both read independently, return the
  // reference answer but do not guess whether the child wrote it correctly.
  const match=values.length===panels.length&&(!needReading||reads.length===panels.length)?
    panels.every((p,i)=>p.cents===values[i]&&(!needReading||p.cents===readChineseNumber(reads[i]))):null
  return {answer,match,explanation:panels.map((p,i)=>(panels.length>1?'第'+(i+1)+'图：':'')+p.explanation).join('；')}
}
