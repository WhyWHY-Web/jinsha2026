import { spawnSync } from 'node:child_process'
import { mkdir,access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname } from 'node:path'
import { checkDeploymentData } from './check_data.mjs'
import { createWebAccess } from '../新工作台/server/web-access.ts'

try {
  const accessMode=createWebAccess(process.env,Number(process.env.JINSHA_WORKBENCH_PORT || 8732))
  if(!accessMode.origin)throw new Error('此部署入口必须设置 JINSHA_WEB_ORIGIN 和 JINSHA_WEB_PROXY_SECRET，且经过已鉴权的 HTTPS 反向代理')
  await checkDeploymentData(undefined,{built:true})
  for(const directory of [dirname(process.env.JINSHA_WORKBENCH_STATE),process.env.JINSHA_WORKBENCH_RUNTIME]) {
    await mkdir(directory,{recursive:true});await access(directory,constants.W_OK)
  }
  const check=spawnSync(process.env.JINSHA_GEO_PYTHON,['-X','utf8','-u','tools/process_sentinel.py','--check'],{encoding:'utf8',timeout:30_000,windowsHide:true})
  if(check.status!==0 || check.stdout.trim()!=='sentinel-ready')throw new Error('遥感处理依赖不可用：'+(check.stderr || check.error?.message || '处理器响应无效').slice(-1000))
  await import('../新工作台/server/index.ts')
}catch(error){console.error('金沙江在线服务启动失败：'+error.message);process.exitCode=1}
