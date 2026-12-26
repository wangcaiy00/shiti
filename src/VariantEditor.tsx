import { useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle, RefreshCw, Sparkles } from 'lucide-react'
import { api, useAccount } from './Account'
import { ImageLightbox, Popup } from './common'
import { imageUrl, practice, textPage, type Entry, type Exercise } from './bank'
import { variation, type VariantPlan } from './variants'
import { diagramVariation, createFigureVariant, figureCatalog, type FigureKind } from './diagramVariants'
import { renderData, categoryOptions, rearrange, type FigureData } from './schoolFigures'
import type { Exam } from './model'

const visual = (r:Entry) => Boolean(r.ai?.diagram || /看图|如图|下图|图中|点子图|方格纸|左图|右图|钟面|统计图|统计表|展开图|数轴|计数器|量角器|刻度尺|里程表|画一个|画一画|阴影|涂色|价签|从.{0,4}面看|平行线/.test(r.prompt))
type Draft = Exercise & {error?:string, notice?:string}

function exercise(r: Entry, plan?: VariantPlan, chosen?:FigureKind):Draft {
  if(!r.prompt.trim())return {prompt:'',answer:'',error:'本题缺少原题文字，请先在错题本识别文字。'}
  try {
    if(chosen && r.subject!=='英语')return createFigureVariant(chosen,r.prompt)
    const picture=diagramVariation(r.prompt,r.ai?.topic,r.subject,visual(r),plan)
    if(picture)return picture
    if(visual(r))return {prompt:'',answer:'',error:'暂时无法还原这种图示。可更换绘图题型或单独重试。'}
    if(r.subject!=='数学' && plan?.prompt && plan.answer)return {prompt:plan.prompt,answer:plan.answer}
    const judge=Boolean(r.ai&&(/判断|对错/.test(r.ai.topic)||/^[√✓×✕对错]$/.test(r.ai.solution?.trim()||'')))
    return variation(r.prompt,r.subject,plan,judge)
  } catch {
    return {prompt:'',answer:'',error:'本题没有通过核验，可以单独重试。'}
  }
}

function FigureControls({data,change}:{data:FigureData;change:(next:FigureData)=>void}){
  const prices=data.kind==='shop'
  const max=prices?99:data.kind==='shapeCount'?7:16
  const choices=categoryOptions(data)
  return <details className="variant-controls">
    <summary>{prices?'编辑价签':'编辑类别与数量'}</summary>
    <div className="variant-values">
      {data.labels.map((name,i)=><div key={i}>
        <select aria-label={'类别 '+(i+1)} value={name} onChange={e=>change({...data,labels:data.labels.map((n,j)=>i===j?e.target.value:n)})}>
          {[...new Set([name,...choices])].filter(n=>n===name||!data.labels.includes(n)).map(n=><option key={n}>{n}</option>)}
        </select>
        <label>{prices?'角':'数量'}<input type="number" min="1" max={max} aria-label={name+(prices?'价格（角）':'数量')} key={name+data.values[i]}
          defaultValue={data.values[i]} onBlur={e=>{
            const next=e.target.valueAsNumber
            e.target.value=String(data.values[i])
            if(next!==data.values[i])change({...data,values:data.values.map((v,j)=>i===j?next:v)})
          }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}} /></label>
      </div>)}
    </div>
    <button className="soft-btn small" onClick={()=>change(rearrange(data))}>调整排列</button>
    <p>调整数据后会重新生成题干、题图和答案。</p>
  </details>
}

function TextField({label,value,onChange,answer=false}:{label:string;value:string;onChange:(s:string)=>void;answer?:boolean}){
  const ref=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    const field=ref.current!
    let lastWidth=-1
    function resize(){
      field.style.height='auto'
      field.style.height=field.scrollHeight+3+'px'
    }
    resize()
    const observer=new ResizeObserver(()=>{
      if(lastWidth!==field.clientWidth){lastWidth=field.clientWidth;resize()}
    })
    observer.observe(field)
    return ()=>observer.disconnect()
  },[value])
  return <textarea aria-label={label} ref={ref} className={answer?'variant-answer':''} value={value} rows={answer?1:2}
    maxLength={answer?300:700} onChange={e=>onChange(e.target.value)}/>
}

export function VariantEditor({rows,close,build}:{rows:Entry[];close:()=>void;build:(e:Exam)=>void}){
  const model=useAccount()?.ai
  const [draft,setDraft]=useState(()=>rows.map(r=>exercise(r)))
  const [kinds,setKinds]=useState<Record<number,FigureKind|undefined>>({})
  const [pending,setPending]=useState<number[]>([])
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const [preview,setPreview]=useState<{src:string;title:string}>()
  const started=useRef(false)
  const all=rows.map((_,i)=>i)
  const busy=pending.length>0
  const figures=useMemo(()=>draft.map(item=>{
    if(!item.figure)return ''
    try{return textPage(item.prompt,item.figure).url}catch{return ''}
  }),[draft])
  const ready=all.filter(i=>draft[i].prompt.trim()&&(!draft[i].figure||figures[i])&&
    (rows[i].subject!=='数学'||draft[i].answer.trim()))
  function replace(i:number,next:Draft){
    setError('')
    setDraft(prev=>prev.map((old,k)=>i===k?next:old))
  }
  async function generate(indexes:number[]){
    setError('')
    setPending(indexes)
    // The API accepts five at a time. Stable indices associate changes with the
    // selected mistake, even if responses arrive out of order or one is absent.
    for(let offset=0;offset<indexes.length;offset+=5){
      const batch=indexes.slice(offset,offset+5)
      const ids=batch.filter(i=>rows[i].prompt.trim()&&!kinds[i])
      let plans:VariantPlan[]=[]
      let failed=false
      try{
        if(ids.length && model?.configured) {
          const result=await api<{items:VariantPlan[]}>('ai/variations','POST',{
            ...(rows[0].subject==='数学'?{format:'plans'}:{}),
            questions:ids.map(i=>({subject:rows[i].subject,prompt:rows[i].prompt})),
          })
          if(Array.isArray(result.items))plans=result.items
        }
      }catch{failed=true}
      for(const i of batch){
        const plan=plans[ids.indexOf(i)]
        let next=exercise(rows[i],plan,kinds[i])
        if(next.prompt && next.prompt===draft[i].prompt && next.answer===draft[i].answer &&
           JSON.stringify(next.figure)===JSON.stringify(draft[i].figure)) {
          const other=exercise(rows[i],undefined,kinds[i])
          if(other.prompt)next=other
        }
        if(!next.prompt&&draft[i].prompt)next={...draft[i],notice:'本次未通过核验，保留上一版。'}
        else if(next.prompt&&(failed||plan?.error)) next.notice='本题已使用本地规则生成。'
        replace(i,next)
      }
      setPending(prev=>prev.filter(i=>!batch.includes(i)))
    }
  }
  useEffect(()=>{
    if(!started.current && model?.configured && model.vision){
      started.current=true
      void generate(all)
    }
  },[])

  return <Popup title={rows[0].subject+'变式小卷 · '+rows.length+' 题'} close={close} wide>
    <div className="mini-editor">
      <p className="info">{model?.configured?'仅将题干和学科发送给已配置的模型。':'使用本地规则出题。'}题图由本地绘制，参考答案默认不打印。</p>
      {busy&&<div className="checking" role="status"><LoaderCircle className="spin"/>正在生成并核验 {pending.length} 道题</div>}
      {rows.map((r,i)=>{
        const d=draft[i],current=pending.includes(i)
        const choose=(kind?:FigureKind)=>{
          setKinds(prev=>({...prev,[i]:kind}))
          replace(i,exercise(r,undefined,kind))
        }
        const edit=(next:FigureData)=>{
          try{replace(i,renderData(next,r.prompt))}
          catch(e){replace(i,{...d,notice:(e as Error).message})}
        }
        return <section key={r.id} aria-busy={current}>
          <div className="bar">
            <b>{i+1}. {r.subject} · {r.sourceName}</b>
            <button className="soft-btn small refresh-variant" disabled={busy||saving}
              onClick={()=>{if(!d.prompt || (!d.figure&&model?.configured))void generate([i]);else replace(i,exercise(r,undefined,kinds[i]))}}>
              <RefreshCw/>{d.prompt?'换一道':'单独重试'}
            </button>
          </div>
          <fieldset disabled={current||saving}>
            <details><summary>对照原题</summary>
              <button type="button" className="img-zoom-btn" onClick={()=>setPreview({src:imageUrl(r),title:r.subject+' · '+r.sourceName})}>
                <img src={imageUrl(r)} alt="原题" loading="lazy"/>
              </button><p>{r.prompt}</p>
            </details>
            {(visual(r)||d.figure)&&<label className="variant-kind">绘图题型
              <select aria-label={'绘图题型 '+(i+1)} value={kinds[i]||''} onChange={e=>choose((e.target.value||undefined) as FigureKind|undefined)}>
                <option value="">自动匹配</option>
                {Object.entries(figureCatalog).filter(([k])=>r.subject==='数学'?!['writing','picture','icons'].includes(k):r.subject==='英语'?k==='icons':['icons','writing','picture'].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}
              </select>
            </label>}
            {d.error && !current?<p role="alert" className="auth-error">{d.error}</p>:<>
              <TextField label={'变式题 '+(i+1)} value={d.prompt} onChange={prompt=>replace(i,{...d,prompt,notice:'已修改题干，请核对参考答案。'})}/>
              {d.figure&& (figures[i]?<button type="button" className="variant-img" aria-label={'放大查看变式题 '+(i+1)} onClick={()=>setPreview({src:figures[i],title:'变式题 '+(i+1)})}>
                <img src={figures[i]} alt="新生成的题干与题图"/>
              </button>:<p role="alert" className="auth-error">题图未能显示，请更换本题。</p>)}
              {d.figure?.data && <FigureControls data={d.figure.data} change={edit}/>}
              <label className="variant-key">参考答案
                <TextField label={'参考答案 '+(i+1)} answer value={d.answer} onChange={answer=>replace(i,{...d,answer,notice:undefined})}/>
              </label>
            </>}
            {d.notice&&<p role="status" className="variant-note">{d.notice}</p>}
          </fieldset>
        </section>
      })}
      {error&&<p role="alert" className="auth-error">{error}</p>}
      <div className="actions end">
        {ready.length<rows.length&&!busy&&<span className="variant-summary">仅排版已完成的 {ready.length} 题，其余可单独重试。</span>}
        {model?.configured&&<button className="secondary" disabled={busy||saving} onClick={()=>void generate(all)}>
          {busy?<LoaderCircle className="spin"/>:<Sparkles/>}{model.vision?'重新生成':'DeepSeek 改编'}
        </button>}
        <button className="primary" disabled={busy||saving||!ready.length} onClick={async()=>{
          setSaving(true)
          try{build(await practice(ready.map(i=>rows[i]),ready.map(i=>draft[i])))}
          catch(e){setError((e as Error).message);setSaving(false)}
        }}>保存并排版</button>
      </div>
    </div>
    {preview&&<ImageLightbox src={preview.src} title={preview.title} close={()=>setPreview(undefined)}/>}
  </Popup>
}
