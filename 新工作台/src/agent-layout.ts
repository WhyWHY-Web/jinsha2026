export type AgentLayout={x:number;y:number;width:number;height:number;dock:'float'|'left'|'right'}
export function constrainAgent(layout:AgentLayout,viewport:{width:number;height:number;left?:number;bottom?:number},companion=false):AgentLayout {
  const gap=8,left=viewport.left??0,bottom=viewport.bottom??36
  const width=Math.min(Math.max(companion?64:480,layout.width),viewport.width-left-gap*2)
  const height=Math.min(Math.max(companion?64:500,layout.height),viewport.height-bottom-gap)
  const availableX=Math.max(0,viewport.width-left-width-gap*2),availableY=Math.max(0,viewport.height-height-bottom-gap)
  const minX=left+gap,maxX=minX+availableX
  return {...layout,width,height,x:layout.dock==='left'?minX:layout.dock==='right'?maxX:Math.min(maxX,Math.max(minX,layout.x)),
    y:Math.min(gap+availableY,Math.max(gap,layout.y))}
}
