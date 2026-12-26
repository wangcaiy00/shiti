import type { Exercise } from './bank'
import type { Illustration } from './paperTypes'
import type { VariantPlan } from './variants'

export type DataKind = 'pictograph' | 'surveyTable' | 'tally' | 'shapeCount' | 'shop'
export interface FigureData {
  kind: DataKind
  labels: string[]
  values: number[]
  pair: [number, number]
  // Stable permutation when numerical data are edited.
  order: number[]
}
const range = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1))
const pick = <T>(a: T[]) => a[range(0, a.length - 1)]
export class Figure {
  items: Illustration[] = []
  height: number
  constructor(height = 300) {
    this.height = height
  }
  box(x: number, y: number, w: number, h: number): Illustration['box'] {
    return [x, (y * 1000) / this.height, x + w, ((y + h) * 1000) / this.height]
  }
  add(icon: string, x: number, y: number, w: number, h: number, text?: string) {
    this.items.push({ icon, box: this.box(x, y, w, h), ...(text ? { text } : {}) })
  }
  label(text: string, x: number, y: number, w = 120, h = 36) {
    this.add('label', x, y, w, h, text)
  }
  line(points: number[]) {
    // All points use the same physical units, so angles and lengths remain proportional.
    this.items.push({
      icon: 'lines',
      box: [0, 0, 1000, 1000],
      paths: [points.map((v, i) => (i % 2 === 0 ? v : (v * 1000) / this.height))],
    })
  }
  grid(cols: number, rows: number, step = 42, x = 90, y = 25, dots = false, skipColumn?: number) {
    if (dots)
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < cols; col++)
          this.add('dot', x + col * step - 4, y + row * step - 4, 8, 8)
    else {
      for (let col = 0; col <= cols; col++)
        if (col !== skipColumn) this.line([x + col * step, y, x + col * step, y + rows * step])
      for (let row = 0; row <= rows; row++)
        this.line([x, y + row * step, x + cols * step, y + row * step])
    }
  }
  finish(prompt: string, answer: string, data?: FigureData): Exercise {
    return { prompt, answer, figure: { height: this.height, items: this.items, data } }
  }
}

const people:Record<string,string> = {
  踢足球:'kickBall', 游泳:'swimmer', 跳绳:'skipping', 踢毽子:'kickShuttle',
  打篮球:'person', 跑步:'person', 打羽毛球:'person', 打乒乓球:'person', 跳远:'person',
}
const shapes:Record<string,string> = {正方形:'square',长方形:'rect',三角形:'triangle',圆形:'circle',五角星:'star'}
const goods:Record<string,string> = {铅笔:'pencil',橡皮:'eraser',尺子:'ruler',文具盒:'pencilcase',笔记本:'book',书包:'backpack'}
const objects:Record<string,string> = {苹果:'apple',梨:'pear',香蕉:'banana',橘子:'orange',西瓜:'watermelon',草莓:'strawberry',小猫:'cat',小狗:'dog',兔子:'rabbit',小鸟:'bird',小鱼:'fish',汽车:'car',自行车:'bike',公交车:'bus',火车:'train'}

function shuffle<T>(source:T[]) {
  const a=source.slice()
  for(let i=a.length-1;i>0;i--){
    const j=range(0,i)
    ;[a[i],a[j]]=[a[j],a[i]]
  }
  return a
}

export function categoryOptions(data:FigureData) {
  if(data.kind==='shop')return Object.keys(goods)
  if(data.kind==='shapeCount')return Object.keys(shapes)
  return Object.keys(data.labels.some(n=>people[n])?people:objects)
}

export function rearrange(data:FigureData):FigureData {
  const indexes=shuffle(data.labels.map((_,i)=>i))
  if(indexes.every((j,i)=>i===j))indexes.push(indexes.shift()!)
  return {...data,labels:indexes.map(i=>data.labels[i]),values:indexes.map(i=>data.values[i]),
    pair:[indexes.indexOf(data.pair[0]),indexes.indexOf(data.pair[1])],order:shuffle(data.order)}
}
const byMention=(input:string,names:Record<string,string>)=>Object.keys(names)
  .filter(n=>input.includes(n)).sort((a,b)=>input.indexOf(a)-input.indexOf(b))
const shapeNames=(s:string)=>byMention(s.replace(/圆(?!形|柱|锥|周|心|盘|规)/g,'圆形'),shapes)
const sportNames=(s:string)=>byMention(s.replace(/(?<!踢)足球/g,'踢足球').replace(/(?<!打)(篮球|羽毛球|乒乓球)/g,'打$1').replace(/(?<!踢)毽子/g,'踢毽子'),people)
const hasStatistics=(s:string)=>/最多|最少|统计|人数|各有|数量|调查|分类|记录/.test(s)
export function schoolKind(s:string) {
  if (/平行线|互相平行|互相垂直|平行.{0,15}垂直|垂直.{0,15}平行|画.{0,6}垂线/.test(s)) return 'parallel'
  if (/观察物体|观察.{0,12}体|从.{0,6}(?:面|方)看|正视图|俯视图|侧视图|看到的图形/.test(s) && !/体积|表面积/.test(s)) return 'views'
  if (shapeNames(s).length>=2 && /数一数|各有|几个|有多少|分类|数量|统计/.test(s))return 'shapeCount'
  if (/价签|标价|价目|文具|橡皮|铅笔|尺子|书包/.test(s)&&/买|找回|便宜|贵|价钱|付|花了|多少钱|几元/.test(s))return 'shop'
  if (/条形统计图|折线统计图|扇形统计图/.test(s))return
  if (/统计表|表中|下表/.test(s) && !/里程|价格|正.?字|插图/.test(s))return 'surveyTable'
  if (hasStatistics(s) && (/图中|下图|上图|图示|插图|看图|象形/.test(s)||sportNames(s).length>=2||byMention(s,objects).length>=2) && !/纸币|硬币|人民币|里程表|正字记录/.test(s))
    return 'pictograph'
}

export function figureData(kind:DataKind,s:string,plan?:VariantPlan):FigureData {
  const sports=sportNames(s), items=byMention(s,objects)
  const found=kind==='shapeCount'?shapeNames(s):kind==='shop'?byMention(s,goods):sports.length>=items.length?sports:items
  const defaults=kind==='shop'?Object.keys(goods).slice(0,4):kind==='shapeCount'?Object.keys(shapes).slice(0,4):
    /运动|项目|同学|体育/.test(s)&&!items.length?Object.keys(people).slice(0,4):Object.keys(objects).slice(0,4)
  const suggested=plan?.kind===kind && plan.labels?.length?plan.labels:[]
  const labels=found.length>=2 && kind!=='shop'?found.slice(0,6):[...new Set([...found,...suggested.filter(n=>defaults.includes(n)),...defaults])].slice(0,4)
  const [min,max]=kind==='shop'?[3,96]:kind==='shapeCount'?[1,7]:[3,16]
  const remaining=shuffle(Array.from({length:max-min+1},(_,i)=>i+min))
  const values=labels.map((name,i)=>{
    const proposal=plan?.kind===kind?plan.values?.[suggested.length?suggested.indexOf(name):i]:undefined
    const at=proposal===undefined?-1:remaining.indexOf(proposal)
    return remaining.splice(at>=0?at:0,1)[0]
  })
  const subset=s.match(/([^；。?？，,\n]+?)(?:的)?(?:共有|一共|合计)/)?.[1]||''
  const named=labels.map((label,i)=>subset.includes(label)?i:-1).filter(i=>i>=0)
  const [a,b]=named.length===2?named:shuffle(labels.map((_,i)=>i)).slice(0,2)
  return {kind,labels,values,pair:[a,b],order:shuffle(Array.from({length:labels.length*7},(_,i)=>i))}
}

function priceCards(data:FigureData,source:string) {
  const f=new Figure(245),{labels,values,pair}=data
  const price=(v:number)=>(v/10).toFixed(1)
  const width=968/labels.length
  labels.forEach((name,i)=>{
    const x=16+i*width
    f.add('rect',x+6,10,width-12,220)
    f.add(goods[name],x+width/2-53,24,106,90)
    f.label(name,x+10,123,width-20,34)
    f.line([x+7,166,x+width-7,166])
    f.label(price(values[i])+'元',x+8,175,width-16,42)
  })
  const [a,b]=pair.slice().sort((i,j)=>values[j]-values[i])
  const total=values[a]+values[b],diff=values[a]-values[b]
  const ask:string[]=[],answer:string[]=[]
  if (/贵|便宜|相差|差多少|比.{1,10}多|减法/.test(source) && !/找回|找给|找零/.test(source)){
    ask.push(labels[a]+'比'+labels[b]+'贵多少元？')
    answer.push(price(values[a])+'－'+price(values[b])+'＝'+price(diff)+'（元）')
  }
  if (/一共|合计|共需|总价|共要/.test(source)){
    ask.push('买'+labels[a]+'和'+labels[b]+'各一件，一共要多少元？')
    answer.push(price(values[a])+'＋'+price(values[b])+'＝'+price(total)+'（元）')
  }
  if(!ask.length||/找回|找给|找零|付了|还剩/.test(source)){
    const two=/各一|各买|各买一|两件/.test(source),cost=two?total:values[a]
    const paid=[50,100,200,500].find(v=>v>cost)!
    ask.push('买'+labels[a]+(two?'和'+labels[b]+'各一件':'一件')+'，付了'+paid/10+'元，应找回多少元？')
    answer.push(paid/10+'－'+(two?'（'+price(values[a])+'＋'+price(values[b])+'）':price(cost))+'＝'+price(paid-cost)+'（元）')
  }
  return f.finish('文具店的商品和价签如下。'+'\n'+ask.map((a,i)=>(ask.length>1?'（'+(i+1)+'）':'')+a+'（　　　）元').join('\n'),answer.join('；'),data)
}

function drawTally(f:Figure,x:number,y:number,count:number) {
  const strokes=[[1,2,34,2],[17,2,17,35],[17,17,32,17],[5,18,5,35],[0,35,36,35]]
  const left=x-Math.ceil(count/5)*23
  for(let i=0;i<count;i++){
    const dx=left+Math.floor(i/5)*46
    f.line(strokes[i%5].map((n,k)=>k%2?y+n:dx+n))
  }
}

function classification(data:FigureData) {
  const {labels,values,order}=data
  const list=order.filter(i=>i%7<values[Math.floor(i/7)]).map(i=>labels[Math.floor(i/7)])
  const cols=Math.min(10,Math.ceil(list.length/Math.ceil(list.length/10)))
  const step=Math.min(96,960/cols),rows=Math.ceil(list.length/cols)
  const f=new Figure(rows*83+20)
  list.forEach((label,i)=>{
    const width=label==='长方形'?76:52
    f.add(shapes[label],500+(i%cols-(cols-1)/2)*step-width/2,24+Math.floor(i/cols)*83,width,label==='长方形'?39:52)
  })
  const blanks=labels.map(n=>n+'（　　）个')
  const lines=blanks.length<4?[blanks]:[blanks.slice(0,Math.ceil(blanks.length/2)),blanks.slice(Math.ceil(blanks.length/2))]
  return f.finish('数一数，按形状分类填空。\n'+lines.map(r=>r.join('，')+'。').join('\n'),labels.map((n,i)=>n+values[i]+'个').join('，'),data)
}

function survey(data:FigureData,source:string) {
  const {kind,labels,values,pair:[a,b]}=data, n=labels.length
  const sport=labels.some(l=>people[l]), peopleCount=sport||/同学|喜欢|人数|多少人/.test(source)
  const unit=peopleCount?'人':'个',prefix=peopleCount?'喜欢':'',noun=peopleCount?'的人':'的数量'
  const table=kind==='surveyTable', tally=kind==='tally'
  const record=!table&&!tally&&/画.{0,3}正.{0,3}字|用正字|填写统计表|完成统计表/.test(source)
  const graphHeight=table?162:20+68*n
  const f=new Figure(graphHeight+(record?202:0))
  const cell=940/n
  function grid(top:number,rows:number) {
    for(let i=0;i<=n;i++)f.line([30+i*cell,top,30+i*cell,top+rows*60])
    for(let i=0;i<=rows;i++)f.line([30,top+i*60,970,top+i*60])
    labels.forEach((s,i)=>f.label(s,36+i*cell,top+10,cell-12,40))
  }
  if(table){
    grid(20,2)
    values.forEach((v,i)=>f.label(v+unit,36+i*cell,90,cell-12,40))
  }else{
    const step=Math.min(65,754/Math.max(...values))
    f.line([24,10,976,10,976,graphHeight-10,24,graphHeight-10,24,10])
    f.line([206,10,206,graphHeight-10])
    labels.forEach((name,i)=>{
      const y=10+68*i
      if(i)f.line([24,y,976,y])
      f.label(name,26,y+14,168,39)
      if (tally)drawTally(f,590,y+16,values[i])
      else for(let j=0;j<values[i];j++){
        const size=Math.min(51,step*.82)
        f.add(people[name]||objects[name]||'person',218+j*step+(step-size)/2,y+(68-size)/2,size,size)
      }
    })
    if(record)grid(graphHeight+8,3)
  }
  const most=values.indexOf(Math.max(...values)),least=values.indexOf(Math.min(...values))
  const context=peopleCount?'同学们最喜欢的'+(sport?'运动项目':'物品'):'各类物品的数量'
  const guide=table?'下表是'+context+'。':tally?'下表用“正”字记录了'+context+'，每一画代表1'+unit+'。':
    '下图表示'+context+'，每个小图标代表1'+unit+'。'
  const ask:string[]=[], key:string[]=[]
  if(!record && /各有|分别有|分别是|分别数出/.test(source) && !/最多|最少/.test(source)){
    ask.push(labels.map(n=>n+'（　　）'+unit).join('，')+'。')
    key.push(labels.map((n,i)=>n+values[i]+unit).join('，'))
  }
  if(record){
    ask.push('在表格中间一行画“正”字记录，最后一行填数量。')
    key.push(labels.map((l,i)=>l+'记'+Math.floor(values[i]/5)+'个正'+(values[i]%5?'加'+values[i]%5+'画':'')+'，共'+values[i]+unit).join('，'))
  }
  for(const [tag,i] of [['最多',most],['最少',least]] as const) {
    if (!source.includes(tag)&&source)continue
    ask.push(prefix+'（　　　　）'+noun+tag+'，有（　　）'+unit+'。')
    key.push(labels[i]+'，'+values[i]+unit)
  }
  if (/相差|比.{1,12}(?:多|少)|差几/.test(source)){
    const [hi,lo]=values[a]>values[b]?[a,b]:[b,a]
    ask.push(prefix+labels[hi]+noun+'比'+prefix+labels[lo]+noun+'多（　　）'+unit+'。')
    key.push(values[hi]+'－'+values[lo]+'＝'+(values[hi]-values[lo])+unit)
  }
  if(/(?:和|与).{1,9}(?:共有|一共|合计)|两项|两种/.test(source)||!source){
    ask.push(prefix+labels[a]+'和'+labels[b]+(peopleCount?'的同学':'')+'共有（　　）'+unit+'。')
    key.push(values[a]+'＋'+values[b]+'＝'+(values[a]+values[b])+unit)
  }
  if(/全班|(?:同学|班)共?有|总数|合起来|总共有/.test(source)||!ask.length){
    ask.push((peopleCount?'参加调查的同学':'这些物品')+'共有（　　）'+unit+'。')
    key.push(values.join('＋')+'＝'+values.reduce((s,n)=>s+n,0)+unit)
  }
  return f.finish([guide,...ask].join('\n'),key.join('；'),data)
}

export function renderData(data:FigureData,source:string):Exercise {
  if (data.values.length!==data.labels.length || data.values.some(n=>!Number.isInteger(n)||n<1||
    n>(data.kind==='shop'?99:data.kind==='shapeCount'?7:16))) throw Error('请检查每一组的数值范围。')
  if (/最多|最少/.test(source) && new Set(data.values).size!==data.values.length)
    throw Error('比较最多和最少时，请让各组的数量不同。')
  if (data.kind==='shop')return priceCards(data,source)
  if (data.kind==='shapeCount')return classification(data)
  return survey(data,source)
}

function segments(s:string) {
  const f = new Figure(355)
  if (/画|作一条/.test(s)) {
    const task=/平行/.test(s)?'平行':'垂直'
    f.line([158,253,842,253])
    f.label('a',847,226,47,42)
    const x=range(330,660)
    f.add('dot',x-5,93,10,10)
    f.label('P',x+7,48,56,40)
    return f.finish('过点 P 画一条与直线 a '+task+'的直线。',task==='平行'?'过 P 作水平直线。':'过 P 作竖直线，与 a 成直角。')
  }
  const names=shuffle(['AB','CD','EF','GH'])
  const x=range(320,480)
  const segments=[[120,73,645,73],[120,245,645,245],[x,17,x,323],[785,40,924,278]]
  segments.forEach(([a,b,c,d],i)=>{
    f.line([a,b,c,d])
    const [start,end]=names[i].split('')
    f.label(start,a-52,b-17,43,36)
    f.label(end,c+7,d-17,43,36)
    f.add('dot',a-4,b-4,8,8)
    f.add('dot',c-4,d-4,8,8)
  })
  f.line([x+22,73,x+22,95,x,95])
  const parallel=!s||/平行/.test(s), vertical=!s||/垂直|垂线/.test(s)
  return f.finish('观察图中的线段，填一填。'+
    (parallel?'\n线段（　　）与线段（　　）互相平行。':'')+
    (vertical?'\n写出一组互相垂直的线段（　　）和（　　）。':''),
    [parallel?names[0]+' ∥ '+names[1]:'',vertical?names[2]+' ⊥ '+names[0]+' 或 '+names[2]+' ⊥ '+names[1]:''].filter(Boolean).join('；'))
}

// Project the same solid in three directions; do not ask for its volume.
function views(s:string) {
  const f=new Figure(368),order=shuffle([0,1,2])
  const target=/上面|俯视|上方/.test(s)?2:/右面|侧面|侧视|右边/.test(s)?1:/正面|前面/.test(s)?0:range(0,2)
  const direction=['正面','右面','上面'][target]
  const stacked=/小正方体|积木|方块|搭成|摆成/.test(s)
  if(stacked){
    const heights=[[2,1,1],[1,1,0]]
    const point=(x:number,y:number,z:number)=>[65+x*92+y*39,285-y*34-z*92]
    for(let y=1;y>=0;y--) for(let x=0;x<3;x++)for(let z=0;z<heights[y][x];z++){
      const p=(dx:number,dy:number,dz:number)=>point(x+dx,y+dy,z+dz)
      if(!y||heights[y-1][x]<=z)f.line([...p(0,0,0),...p(1,0,0),...p(1,0,1),...p(0,0,1),...p(0,0,0)])
      if(!(heights[y][x+1]>z))f.line([...p(1,0,0),...p(1,1,0),...p(1,1,1),...p(1,0,1)])
      if(z+1===heights[y][x])f.line([...p(0,0,1),...p(0,1,1),...p(1,1,1),...p(1,0,1)])
    }
    f.label('正面',110,303,170,43)
    const projections = [
      heights[0].map((_,x)=>Math.max(...heights.map(row=>row[x]))),
      heights.map(row=>Math.max(...row)),
      heights[0].map((_,x)=>heights.filter(row=>row[x]).length),
    ]
    // Top view uses back-to-front depths since every column starts at the front.
    order.forEach((view,i)=>{
      const a=projections[view]
      a.forEach((h,j)=>{for(let k=0;k<h;k++)f.add('square',485+i*170+(3-a.length)*22+j*44,205-k*44,44,44)})
    })
  } else {
    const w=240,h=range(137,158),d=range(76,92),x=65,y=127,dx=91,dy=62
    f.line([x,y,x+w,y,x+w,y+h,x,y+h,x,y,x+dx,y-dy,x+w+dx,y-dy,x+w,y])
    f.line([x+w+dx,y-dy,x+w+dx,y+h-dy,x+w,y+h])
    f.label('正面',x+20,y+h/2-23,w-40,46)
    f.label('右面',x+w+5,y+h/2-dy/2-18,dx-10,36)
    const projections=[[w,h],[d,h],[w,d]]
    order.forEach((view,i)=>{
      const [a,b]=projections[view].map(n=>n*.6)
      f.add('rect',550+i*170-a/2,170-b/2,a,b)
    })
  }
  order.forEach((_,i)=>f.label('ABC'[i],515+i*170,275,70,46))
  const answer='ABC'[order.indexOf(target)]
  return f.finish('从'+direction+'观察左边的'+(stacked?'积木':'长方体')+'，看到的图形是（　　）。',answer)
}

export function schoolFigure(kind:string,s:string,plan?:VariantPlan):Exercise|null {
  if(kind==='views')return views(s)
  if(kind==='parallel')return segments(s)
  if(kind==='pictograph'||kind==='surveyTable'||kind==='tally'||kind==='shapeCount'||kind==='shop')
    return renderData(figureData(kind,s,plan),s)
  return null
}
