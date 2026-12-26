// Snap model-located grid lines to printed ink using a local, slope-tolerant line
// search. Only geometry is extracted; handwritten pixels are never exported.
export function snapTableGeometry(prepared, value, rows) {
  const {width:W,height:H,levelRgb:rgb}=prepared
  const [l,t,r,b]=value.box
  const nx=Math.max(...rows.map(x=>x.length)),ny=rows.length
  const make=(values,n,a,z)=>Array.isArray(values)&&values.length===n+1&&values.every((v,i)=>Number.isFinite(v)&&(i===0||v>values[i-1]))&&Math.abs(values[0]-a)<90&&Math.abs(values[n]-z)<90?values:Array.from({length:n+1},(_,i)=>a+(z-a)*i/n)
  const xs=make(value.xLines,nx,l,r).map(v=>v*W/1000)
  const ys=make(value.yLines,ny,t,b).map(v=>v*H/1000)
  const sample=(x,y)=>{x=Math.round(x);y=Math.round(y);if(x<1||x>=W-1||y<1||y>=H-1)return 255;const i=(y*W+x)*3;return (rgb[i]+rgb[i+1]+rgb[i+2])/3}
  function snap(values,start,end,vertical){
    const span=end-start, step=Math.max(1,Math.round(span/120)), average=(values[values.length-1]-values[0])/(values.length-1)
    return values.map((center,index)=>{
      const outer=index===0||index===values.length-1
      const radius=Math.max(4,Math.min(outer?58:24,Math.round(average*(outer?.68:.3))))
      let best=center,bestScore=-1
      for(let d=-radius;d<=radius;d++) for(const slope of [-.08,-.06,-.04,-.02,-.01,0,.01,.02,.04,.06,.08]){
        const p=center+d
        if(p<2||p>=(vertical?W:H)-2)continue
        let ink=0,count=0
        for(let pos=start+span*.07;pos<=end-span*.07;pos+=step){
          const a=p+(pos-(start+end)/2)*slope
          const v=vertical?sample(a,pos):sample(pos,a)
          const near=vertical?(sample(a-4,pos)+sample(a+4,pos))/2:(sample(pos,a-4)+sample(pos,a+4))/2
          if(v<155&&near-v>19)ink++
          count++
        }
        const score=ink/Math.max(1,count)-Math.abs(d)/radius*.055
        if(score>bestScore){bestScore=score;best=p}
      }
      return bestScore>=.26?best:center
    })
  }
  const x=snap(xs,ys[0],ys[ny],true),y=snap(ys,xs[0],xs[nx],false)
  const safe=(a,old)=>a.every((v,i)=>i===0||v-a[i-1]>=Math.max(4,(old[i]-old[i-1])*.35))?a:old
  const xx=safe(x,xs),yy=safe(y,ys)
  return {box:[xx[0]*1000/W,yy[0]*1000/H,xx[nx]*1000/W,yy[ny]*1000/H],columns:xx.slice(1).map((v,i)=>v-xx[i]),heights:yy.slice(1).map((v,i)=>v-yy[i])}
}
