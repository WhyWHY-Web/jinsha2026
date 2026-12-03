export type AgentLayout={x:number;y:number;width:number;height:number;dock:'float'|'left'|'right'}
export function constrainAgent(layout:AgentLayout,viewport:{width:number;height:number},companion=false):AgentLayout {
  const gap=8,bottom=36
  const width=Math.min(Math.max(companion?64:320,layout.width),viewport.width-gap*2)
  const height=Math.min(Math.max(companion?64:300,layout.height),viewport.height-bottom-gap)
  const availableX=Math.max(0,viewport.width-width-gap*2),availableY=Math.max(0,viewport.height-height-bottom-gap)
  return {...layout,width,height,x:layout.dock==='left'?gap:layout.dock==='right'?gap+availableX:Math.min(gap+availableX,Math.max(gap,layout.x)),
    y:Math.min(gap+availableY,Math.max(gap,layout.y))}
}
