// Displace overlapping symbols in screen pixels only. Always retain the projected
// station position for a leader line. Selection and measured values never affect placement.
export function stationSymbols<T extends {left:number;top:number}>(anchors:T[],space:number){
  const points=anchors.map(p=>({...p,x0:p.left,y0:p.top}))
  for(let pass=0;pass<24;pass++){
    let moved=false
    for(const [i,a] of points.entries())for(let j=i+1;j<points.length;j++){
      const b=points[j],dx=b.left-a.left,dy=b.top-a.top,d=Math.hypot(dx,dy)
      if(d>=space-.05)continue
      const step=(space-d)*.5,tx=d?step*dx/d:step,ty=d?step*dy/d:0
      a.left-=tx;a.top-=ty;b.left+=tx;b.top+=ty
      moved=true
    }
    if(!moved)break
  }
  return points
}

export function drawAnchors(ctx:CanvasRenderingContext2D,points:ReturnType<typeof stationSymbols>,radius:number){
  ctx.save()
  ctx.strokeStyle='#bed6e5'
  ctx.lineWidth=1
  ctx.fillStyle='#f1f8ff'
  for(const p of points){
    if(Math.hypot(p.left-p.x0,p.top-p.y0)<=radius)continue
    ctx.beginPath();ctx.moveTo(p.x0,p.y0);ctx.lineTo(p.left,p.top);ctx.stroke()
    ctx.beginPath();ctx.arc(p.x0,p.y0,1.8,0,Math.PI*2);ctx.fill()
  }
  ctx.restore()
}
