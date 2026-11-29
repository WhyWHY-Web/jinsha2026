import { cutElevation, MODEL_BACKGROUND, MODEL_FLOOR, tilePolygons, type ModelPolygon } from './basin-model'

export type ModelLine={points:[number,number][];bounds:number[];main:boolean}
export type TileRequest={kind:string;z:number;x:number;y:number;pattern?:string}

const tileSize=256
const solidTiles=new Map<string,Promise<Blob>>()
const landColor='#64735a'
const floorElevation=32768+MODEL_FLOOR
const floorColor=`rgb(${floorElevation>>8},${floorElevation&255},0)`

function solidTile(color:string) {
  let tile=solidTiles.get(color)
  if(!tile) {
    const canvas=new OffscreenCanvas(tileSize,tileSize)
    const context=canvas.getContext('2d')!
    context.fillStyle=color
    context.fillRect(0,0,tileSize,tileSize)
    tile=canvas.convertToBlob({type:'image/png'}).catch(error=>{
      solidTiles.delete(color)
      throw error
    })
    solidTiles.set(color,tile)
  }
  return tile
}

function boundaryMask(polygons:ModelPolygon[],z:number,x:number,y:number) {
  const parts=tilePolygons(polygons,z,x,y)
  if(!parts.length)return {kind:'empty'} as const

  const scale=2**z
  const canvas=new OffscreenCanvas(tileSize,tileSize)
  const clip=canvas.getContext('2d',{willReadFrequently:true})!
  for(const {rings} of parts) {
    clip.beginPath()
    for(const ring of rings) {
      ring.forEach(([px,py],i)=>{
        const tx=(px*scale-x)*tileSize,ty=(py*scale-y)*tileSize
        if(i)clip.lineTo(tx,ty)
        else clip.moveTo(tx,ty)
      })
      clip.closePath()
    }
    clip.fill('evenodd')
  }

  const alpha=clip.getImageData(0,0,tileSize,tileSize).data
  let covered=false,visible=false,full=true
  for(let i=3;i<alpha.length;i+=4) {
    covered ||= alpha[i]>=128
    visible ||= alpha[i]>0
    full &&= alpha[i]===255
    if(covered && !full)break
  }
  if(full)return {kind:'full'} as const
  if(!visible)return {kind:'empty'} as const
  return {kind:'partial',canvas,alpha,covered} as const
}

const tileUrl=(pattern:string,z:number,x:number,y:number)=>pattern.replace('{z}',String(z)).replace('{x}',String(x)).replace('{y}',String(y))

export function createBasinRenderer(polygons:ModelPolygon[],lines:ModelLine[]) {
  const masks=new Map<string,ReturnType<typeof boundaryMask>>()
  return async function renderTile({kind,z,x,y,pattern}:TileRequest,signal:AbortSignal):Promise<Blob> {
    const coordinates=`${z}/${x}/${y}`
    const scale=2**z
    const elevation=kind==='dem' || kind==='local'
    let mask=masks.get(coordinates)
    if(!mask) {
      mask=boundaryMask(polygons,z,x,y)
      masks.set(coordinates,mask)
      if(masks.size>24)masks.delete(masks.keys().next().value!)
    }
    const full=mask.kind==='full'
    const covered=full || (mask.kind==='partial' && mask.covered)
    if(elevation && !covered)return solidTile(floorColor)
    if(mask.kind==='empty')return solidTile(kind==='rivers'?'transparent':MODEL_BACKGROUND)
    if(elevation && !pattern)throw new Error('全流域高程数据未配置')

    let source:Blob|undefined
    if(covered && pattern) {
      const image=await fetch(tileUrl(pattern,z,x,y),{signal:AbortSignal.any([signal,AbortSignal.timeout(12_000)])})
      if(!image.ok)throw new Error(`真实${elevation?'高程':'卫星影像'}瓦片读取失败 (${image.status})`)
      source=await image.blob()
      if(!source.size)throw new Error('真实瓦片为空')
      if(full) {
        const bitmap=await createImageBitmap(source,{colorSpaceConversion:elevation?'none':'default'})
        const nativeSize=bitmap.width===tileSize && bitmap.height===tileSize
        bitmap.close()
        if(nativeSize)return source
      }
    }

    const canvas=new OffscreenCanvas(tileSize,tileSize)
    const ctx=canvas.getContext('2d',{willReadFrequently:elevation})!
    if(source) {
      const bitmap=await createImageBitmap(source,{colorSpaceConversion:elevation?'none':'default'})
      ctx.drawImage(bitmap,0,0,tileSize,tileSize)
      bitmap.close()
    }
    if(elevation && mask.kind==='partial') {
      const data=ctx.getImageData(0,0,tileSize,tileSize)
      cutElevation(data.data,mask.alpha)
      ctx.putImageData(data,0,0)
    } else if(kind==='rivers') {
      for(const {points,bounds:b,main} of lines) {
        if(b[0]>(x+1)/scale || b[2]<x/scale || b[1]>(y+1)/scale || b[3]<y/scale)continue
        ctx.beginPath()
        points.forEach(([px,py],i)=>{
          const tx=(px*scale-x)*tileSize,ty=(py*scale-y)*tileSize
          if(i)ctx.lineTo(tx,ty)
          else ctx.moveTo(tx,ty)
        })
        ctx.strokeStyle=main?'#b5ecf2':'#428da0'
        ctx.lineWidth=z>=13?(main?.7:.38):(main?1.6:.65)
        ctx.lineJoin='round'
        ctx.stroke()
      }
      if(mask.kind==='partial') {
        ctx.globalCompositeOperation='destination-in'
        ctx.drawImage(mask.canvas,0,0)
      }
    } else {
      if(!source) {
        ctx.fillStyle=landColor
        ctx.fillRect(0,0,tileSize,tileSize)
      }
      if(mask.kind==='partial') {
        ctx.globalCompositeOperation='destination-in'
        ctx.drawImage(mask.canvas,0,0)
        ctx.globalCompositeOperation='destination-over'
        ctx.fillStyle=MODEL_BACKGROUND
        ctx.fillRect(0,0,tileSize,tileSize)
      }
    }
    signal.throwIfAborted()
    return canvas.convertToBlob({type:'image/png'})
  }
}
