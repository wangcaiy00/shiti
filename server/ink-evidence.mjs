import sharp from 'sharp'
import { structured } from './vision.mjs'
import { isRedPixel } from './ocr-locate.mjs'
import { segmentCurrency } from './currency-vision.mjs'
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))

// Separate actual chromatic red pixels from the black/blue/pencil answer.
// No non-red strokes are erased: in particular black cancellations survive.
export function separateInk(rgb,width,height){
  const student=Buffer.from(rgb), teacher=Buffer.alloc(rgb.length), mask=new Uint8Array(width*height)
  let redPixels=0
  for(let i=0;i<rgb.length;i+=3){
    const r=rgb[i],g=rgb[i+1],b=rgb[i+2], gray=Math.round(.299*r+.587*g+.114*b)
    const pale=225+Math.round(gray*.11)
    if(isRedPixel(r,g,b)){
      mask[i/3]=1
      teacher[i]=r;teacher[i+1]=g;teacher[i+2]=b
      redPixels++
    }else teacher[i]=teacher[i+1]=teacher[i+2]=pale
  }
  // The pale trace left by whitening red ink is still legible to a vision
  // model. Remove its antialiased fringe and interpolate the local paper
  // colour instead, preserving genuinely dark neutral strokes.
  const removal=mask.slice()
  for(let k=0;k<mask.length;k++){
    if(!mask[k])continue
    const x=k%width,y=Math.floor(k/width)
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const xx=x+dx,yy=y+dy;if(xx<0||xx>=width||yy<0||yy>=height)continue
      const j=yy*width+xx,i=j*3,r=rgb[i],g=rgb[i+1],b=rgb[i+2]
      if((r>g+3&&r>b+3)||Math.min(r,g,b)>132) removal[j]=1
    }
  }
  for(let k=0;k<removal.length;k++){
    if(!removal[k])continue
    const x=k%width,y=Math.floor(k/width),samples=[]
    for(let dy=-12;dy<=12;dy+=3)for(let dx=-12;dx<=12;dx+=3){
      const xx=x+dx,yy=y+dy;if(xx<0||xx>=width||yy<0||yy>=height)continue
      const j=yy*width+xx,i=j*3;if(removal[j]||Math.min(rgb[i],rgb[i+1],rgb[i+2])<120)continue
      samples.push([rgb[i],rgb[i+1],rgb[i+2]])
    }
    samples.sort((a,b)=>(a[0]+a[1]+a[2])-(b[0]+b[1]+b[2]))
    const paper=samples[Math.floor(samples.length*.6)]||[210,210,210]
    const i=k*3;student[i]=paper[0];student[i+1]=paper[1];student[i+2]=paper[2]
  }
  return {student,teacher,redPixels,width,height}
}
export function answerInkBox(q,spans=[]){
  const [l,t,r,b]=q._levelBox||q.box
  const narrow=r-l<460
  const base=[Math.max(q._inkClip?.[0]||0,l<220?Math.min(l-20,32):l-15),Math.max(0,t-8),Math.min(q._inkClip?.[1]||1000,r+(narrow?15:25)),Math.min(1000,b+10)]
  // In a "read and write" picture question the printed answer strip
  // is more useful than a whole banknote figure. OCR only localizes the
  // strip, it does not decide what the crossed-out digits mean.
  if(/读作|读一读.{0,6}写一写/.test(q.prompt||'')){
    const line=spans.filter(s=>/读作/.test(s.text||'')&&s.r>l&&s.l<r&&s.b>=t&&s.t<=b).sort((a,z)=>z.t-a.t)[0]
    if(line) { const band=[base[0],Math.max(t,line.t-12),base[2],Math.min(base[3],line.b+4)]; if(q._inkBand){ band[1]=Math.max(band[1],q._inkBand[0]);band[3]=Math.min(band[3],q._inkBand[1]) } return band }
  }
  return base
}
function rect(prepared,box) {
  const W=prepared.width,H=prepared.height
  const left=clamp(Math.floor(box[0]*W/1000),0,W-2),top=clamp(Math.floor(box[1]*H/1000),0,H-2)
  const right=clamp(Math.ceil(box[2]*W/1000),left+2,W),bottom=clamp(Math.ceil(box[3]*H/1000),top+2,H)
  return {left,top,width:right-left,height:bottom-top}
}
async function cropLayer(prepared,layer,box) {
  const r=rect(prepared,box)
  return 'data:image/jpeg;base64,'+(await sharp(layer,{raw:{width:prepared.width,height:prepared.height,channels:3}})
    .extract(r).resize({width:1200,height:1100,fit:'inside',withoutEnlargement:false}).jpeg({quality:97}).toBuffer()).toString('base64')
}
// Find a through-text cancellation line: ink must exist on both sides of the
// line in the vertical direction. A printed blank/underline has no ink below
// it and does not qualify. Only return a distinct replacement to its right.
export function findStrikeReplacement(prepared,layer,whole,slot) {
  const W=prepared.width,H=prepared.height, p=rect(prepared,whole)
  const x0=clamp(Math.floor(p.left+p.width*slot.box[0]/1000)-10,0,W-2)
  const x1=clamp(Math.ceil(p.left+p.width*slot.box[2]/1000)+15,x0+2,W)
  const y0=clamp(Math.round(p.top+p.height*.27),1,H-2),y1=clamp(Math.round(p.top+p.height*.84),y0+1,H-2)
  const gray=(x,y)=>{if(x<0||x>=W||y<0||y>=H)return 255;const i=(y*W+x)*3;return Math.min(layer[i],layer[i+1],layer[i+2])}
  const minLen=Math.max(22,Math.round((x1-x0)*.18)), maxLen=(x1-x0)*.75, candidates=[]
  const mid=(x0+x1)/2
  for(const slope of [-.08,-.04,0,.04,.08])for(let y=y0;y<=y1;y++){
    let start=-1,last=-1
    const flush=()=>{
      if(start<0||last-start<minLen||last-start>maxLen||last>x1-24)return
      let high=0,low=0
      for(let x=start;x<=last;x++){
        const yy=Math.round(y+(x-mid)*slope)
        for(let dy=4;dy<=17;dy+=3){if(gray(x,yy-dy)<110)high++;if(gray(x,yy+dy)<110)low++}
      }
      const score=Math.min(high,low)
      if(score>=Math.max(10,(last-start)*.28))candidates.push({start,last,y,score})
    }
    for(let x=x0;x<x1;x++){
      const yy=Math.round(y+(x-mid)*slope)
      if(gray(x,yy)<115){if(start<0)start=x;last=x}
      else if(last>=0&&x-last>3){flush();start=-1;last=-1}
    }
    flush()
  }
  const hit=candidates.sort((a,b)=>b.score-a.score)[0]
  if(!hit||hit.start>x0+(x1-x0)*.55)return null
  const left=Math.max(x0,hit.last-4),right=Math.min(p.left+p.width,x1+2)
  if(right-left<30)return null
  const top=Math.max(p.top,hit.y-Math.max(18,Math.round(p.height*.19))),bottom=Math.min(p.top+p.height,hit.y+Math.max(25,Math.round(p.height*.25)))
  return [left*1000/W,top*1000/H,right*1000/W,bottom*1000/H]
}
async function readSingleStudentInk(model,prepared,layers,q,spans) {
  const box=answerInkBox(q,spans)
  const crop=await cropLayer(prepared,layers.student,box)
  const initial=await structured(model,
    '只做手写笔迹转录，不解题、不对错判断、不根据印刷题干推测学生答案。图片是去红色老师笔迹后的原卷局部。仔细辨认黑笔、蓝笔、铅笔手写的最终有效作答：被黑色横线、叉线、重叠涂抹划掉的旧答案属于 discarded，不属于 student。划去的数旁边常有页边或空格上方补写的订正，未划掉的那个才是最终内容。区分原本的印刷横线与划在字数字上面的取消线。看清后按每个答题空/小问顺序只写真正手写的最终值；没写的空填“未填”，不可补全题目答案。只有真实黑色/深蓝色笔画才可读入；浅白色或灰色擦除痕、阴影、印刷文字都不算作答，绝不可根据知识猜出空中数值。若能看到明确的废稿但找不到新答案，status=unclear，而不是猜未答。如果题号左右相邻，只转录本小题对应区域。判断题只返回手写√或×。JSON {"student":"最终有效手写作答","discarded":["被划去的手写内容"],"status":"written|corrected|blank|unclear","evidence":"指出划去线条和补写位置","confidence":0到1,"slots":[{"text":"该空最终有效内容","box":[左,上,右,下]}]}。若有多个独立填空，slots 按顺序只圈最终未划掉的手写字（坐标相对于当前裁剪图片0-1000），绝不能同时圈旧答和补写内容。普通多行应用题可省略slots。',
    {题目定位:q.prompt,题号:q.sourceNumber||'',...(/人民币/.test(q.prompt||'')&& !/左图.*右图/s.test(q.prompt||'') ? {答题区域:'只有两空：金额、中文读作。必须只返回两个最终内容，用分号隔开；凡划掉的原作答都另放discarded，严禁重复列入student。'}:{})},r=>{
      if(Array.isArray(r?.student) && r.student.every(x=>typeof x==='string'||typeof x==='number'))r.student=r.student.join('；')
      if(!r||typeof r.student!=='string'||r.student.length>1800||!Array.isArray(r.discarded)||r.discarded.length>20||r.discarded.some(x=>typeof x!=='string'||x.length>300)||!['written','corrected','blank','unclear'].includes(r.status)||!Number.isFinite(r.confidence)||r.confidence<0||r.confidence>1)throw Error('笔迹证据不完整')
      const moneyPanel=/人民币/.test(q.prompt||'')&&!/左图.*右图/s.test(q.prompt||'')
      if(moneyPanel&&r.status!=='unclear'&&r.student.split(/[；;]/).filter(Boolean).length>2)throw Error('一图仅有两个填写项')
      return {student:r.student.trim(),discarded:r.discarded,status:r.status,evidence:String(r.evidence||'').slice(0,400),confidence:r.confidence,slots:Array.isArray(r.slots)&&r.slots.length<=6?r.slots:[]}
    },crop)
  // Verify individual replacement handwriting without showing the crossed-out
  // answer or any expected value. This is especially helpful for short
  // overwritten Chinese character strings.
  const slots=initial.slots
  if(initial.status==='corrected' && slots.length>=2 && slots.length<=4 && slots.every(s=>typeof s?.text==='string'&&Array.isArray(s.box)&&s.box.length===4&&s.box.every(v=>Number.isFinite(v)&&v>=0&&v<=1000)&&s.box[2]-s.box[0]>=30&&s.box[3]-s.box[1]>=40)){
    const values=await Promise.all(slots.map(async slot=>{
      const [l,t,r,b]=slot.box
      const predicted=[box[0]+(box[2]-box[0])*Math.max(0,l-15)/1000,box[1]+(box[3]-box[1])*Math.max(0,t-40)/1000,box[0]+(box[2]-box[0])*Math.min(1000,r+15)/1000,box[1]+(box[3]-box[1])*Math.min(1000,b+40)/1000]
      const strike=/[\p{Script=Han}]/u.test(slot.text)&&initial.discarded.some(v=>/[\p{Script=Han}]/u.test(v))?findStrikeReplacement(prepared,layers.student,box,slot):null
      const finalBox=strike||predicted
      try {
        const photo=await cropLayer(prepared,layers.student,finalBox)
        const read=await structured(model,'只转录这张局部图片中的最终未划掉的黑色手写数字或汉字，忽略印刷文字。逐字看笔画，注意上下结构与简单横线字的区别，不能根据数学常识、旧笔迹或题目意思猜测。看不清返回空字符串及低置信度。JSON {"text":"手写字符","confidence":0到1}',{},r=>{
          if(typeof r?.text!=='string'||r.text.length>100||!Number.isFinite(r.confidence))throw Error('字符不清')
          return r
        },photo)
        if(read.confidence>=.86&&read.text.trim())return read.text.trim()
      }catch{}
      return slot.text
    }))
    // If any slot crop is inconclusive, retain the initial reading; the
    // caller can still use the discarded-answer evidence.
    if(values.every(Boolean)){initial.student=values.join('；');for(let i=0;i<slots.length;i++){if(values[i]!==slots[i].text)initial.evidence=initial.evidence.replaceAll(slots[i].text,values[i])}}
  }
  delete initial.slots
  return initial
}
export async function readStudentInk(model,prepared,layers,q,spans) {
  const [l,t,r,b]=q._levelBox||q.box
  const text=String(q.prompt||'')
  // A single VLM item can contain both side-by-side currency figures. Separate
  // answer regions at the detected printed frame gap, not at arbitrary text
  // offsets, and read each set of blanks independently.
  if(q.diagram && /人民币|纸币|硬币/.test(text) && /左图/.test(text)&&/右图/.test(text)&&r-l>550) {
    const mid=(l+r)/2
    const a=segmentCurrency(prepared,{box:[l,t,mid,b]})
    const z=segmentCurrency(prepared,{box:[mid,t,r,b]})
    if(a?.frame&&z?.frame&&a.frame[2]<z.frame[0]){
      const seam=(a.frame[2]+z.frame[0])*500/prepared.width
      const panels=[
        {...q,prompt:'读一读，写一写。左图人民币：金额及读作。',_levelBox:[l,t,seam,b],_inkClip:[0,seam],_inkBand:[(a.frame[3]-22)*1000/prepared.height,(a.frame[3]+50)*1000/prepared.height]},
        {...q,prompt:'读一读，写一写。右图人民币：金额及读作。',_levelBox:[seam,t,r,b],_inkClip:[seam,1000],_inkBand:[(z.frame[3]-22)*1000/prepared.height,(z.frame[3]+50)*1000/prepared.height]},
      ]
      const results=await Promise.all(panels.map(tile=>readSingleStudentInk(model,prepared,layers,tile,spans).catch(()=>null)))
      if(results.every(x=>x&&x.status!=='unclear'&&x.student&&x.confidence>=.80)){
        return {student:results.map(x=>x.student).join('；'),discarded:results.flatMap(x=>x.discarded),status:results.some(x=>x.status==='corrected')?'corrected':'written',confidence:Math.min(...results.map(x=>x.confidence)),evidence:results.map((x,i)=>(i===0?'左图：':'右图：')+x.evidence).join('；')}
      }
      // Do not collapse both independent panels back into a misread string.
      return {student:'',discarded:[],status:'unclear',confidence:0,evidence:'左右两幅货币图已定位，但作答分区未全部读清。'}
    }
  }
  return readSingleStudentInk(model,prepared,layers,q,spans)
}
export async function readTeacherInk(model,prepared,layers,q){
  const red=q._redInfo
  if(!red?.hasLocalRedMark&&!red?.coveredBySectionStroke)return {mark:'none',correction:'',confidence:1}
  const box=answerInkBox(q,[]) // keep full question and local markings
  const crop=await cropLayer(prepared,layers.teacher,box)
  return structured(model,
    '只识别红色笔迹，淡灰背景仅用于定位，绝对不是老师批改。不要把黑色学生作答的勾、叉、划去线算成老师标记。红色明确的叉、扣分或圈错为cross；明确红勾为tick；红色补写数字、文字、横线而没有明确判错标记时为none，并将补写的红色内容写在correction。红色内容不是孩子手写答案。无法判别时为unclear。返回JSON {"mark":"cross|tick|none|unclear","correction":"实际红笔补写，不含黑笔","confidence":0到1}。',
    {题目定位:q.prompt,题号:q.sourceNumber||''},r=>{
      if(!r||!['cross','tick','none','unclear'].includes(r.mark)||!Number.isFinite(r.confidence)||r.confidence<0||r.confidence>1)throw Error('红笔证据不完整')
      return {mark:r.mark,correction:String(r.correction||'').slice(0,400),confidence:r.confidence}
    },crop)
}
