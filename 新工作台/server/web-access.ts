import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

export function createWebAccess(env:NodeJS.ProcessEnv,port:number) {
  const configured=env.JINSHA_WEB_ORIGIN
  if(!configured) {
    if(env.JINSHA_WEB_PROXY_SECRET)throw new Error('设置 JINSHA_WEB_PROXY_SECRET 时必须同时设置 JINSHA_WEB_ORIGIN')
    return {
      host:'127.0.0.1',origin:null,
      reject(request:Pick<IncomingMessage,'headers'|'method'>) {
        const host=request.headers.host
        if(host && ![`127.0.0.1:${port}`,`localhost:${port}`,'127.0.0.1','localhost'].includes(host))return '仅接受本机工作台访问'
        const origin=request.headers.origin
        if(request.method==='POST' && origin && ![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(origin)
          && !/^http:\/\/(?:127\.0\.0\.1|localhost):517[3-9]$/.test(origin))return '请从本机工作台提交请求'
        return null
      },
    }
  }
  let address:URL
  try {address=new URL(configured)}catch {throw new Error('JINSHA_WEB_ORIGIN 需为固定的 HTTPS 网站来源，例如 https://jinsha.example.org')}
  if(address.protocol!=='https:' || address.origin!==configured || address.username || address.password || address.pathname!=='/' || address.search || address.hash) {
    throw new Error('JINSHA_WEB_ORIGIN 需为固定的 HTTPS 来源，不含路径、结尾斜杠、查询或凭据')
  }
  const secret=env.JINSHA_WEB_PROXY_SECRET
  if(!secret || !/^[a-f0-9]{64}$/.test(secret))throw new Error('线上模式必须设置独立随机的 64 位十六进制 JINSHA_WEB_PROXY_SECRET，并由已鉴权的反向代理注入')
  const expected=Buffer.from(secret)
  return {
    host:'0.0.0.0',origin:address.origin,
    reject(request:Pick<IncomingMessage,'headers'|'method'>) {
      const supplied=request.headers['x-jinsha-proxy-token']
      if(typeof supplied!=='string' || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied),expected)
        || request.headers.host!==address.host || request.headers['x-forwarded-proto']!=='https')return '仅接受已认证的 HTTPS 工作台入口'
      const origin=request.headers.origin
      if(origin && origin!==address.origin || request.method==='POST' && origin!==address.origin)return '请从同一 HTTPS 工作台提交请求'
      return null
    },
  }
}
