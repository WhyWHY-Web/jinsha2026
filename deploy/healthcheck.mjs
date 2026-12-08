import { request } from 'node:http'

const origin=new URL(process.env.JINSHA_WEB_ORIGIN)
const check=request({host:'127.0.0.1',port:Number(process.env.JINSHA_WORKBENCH_PORT || 8732),path:'/api/health',timeout:8000,
  headers:{Host:origin.host,'X-Forwarded-Proto':'https','X-Jinsha-Proxy-Token':process.env.JINSHA_WEB_PROXY_SECRET}},response=>{
    let text=''
    response.setEncoding('utf8')
    response.on('data',chunk=>{text+=chunk})
    response.on('end',()=>{
      try {if(response.statusCode!==200 || JSON.parse(text).ok!==true)process.exitCode=1}catch{process.exitCode=1}
    })
  })
check.on('timeout',()=>check.destroy(new Error('Health check timed out')))
check.on('error',()=>{process.exitCode=1})
check.end()
