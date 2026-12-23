import { readFile,writeFile } from 'node:fs/promises'
import {studyWindow,windowId} from '../新工作台/server/study-window.ts'

const gitCommit=process.argv[2]
if(!/^[a-f0-9]{40}$/.test(gitCommit ?? ''))throw new Error('请通过构建参数 GIT_COMMIT 提供本次构建的完整 40 位 Git 提交号')
const mode=process.argv[3]??'online-service'
const changed=process.argv[4]
if(!['online-service','desktop-local'].includes(mode)||mode==='desktop-local'&&!['true','false'].includes(changed))
  throw new Error('本机启动器构建需要明确的源码状态')
const {version}=JSON.parse(await readFile(new URL('../新工作台/package.json',import.meta.url),'utf8'))
await writeFile(new URL('../新工作台/dist/RELEASE.json',import.meta.url),JSON.stringify({
  product:'金沙江生态研究工作台',version,mode,builtAt:new Date().toISOString(),gitCommit,studyWindow,windowId,
  ...(mode==='desktop-local'?{sourceDirty:changed==='true'}:{}),
},null,2)+'\n')
