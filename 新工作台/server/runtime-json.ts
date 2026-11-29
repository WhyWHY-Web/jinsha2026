import { randomUUID } from 'node:crypto'
import { rename,rm,writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

export async function writeRuntimeJson(file:string,value:unknown) {
  const temporary=file+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(temporary,JSON.stringify(value))
    for(let attempt=0; ;attempt++){
      try{await rename(temporary,file);return}catch(error){
        const code=(error as NodeJS.ErrnoException).code
        if(attempt>=4 || !['EPERM','EBUSY','EACCES'].includes(code ?? ''))throw error
        await delay(50*(attempt+1))
      }
    }
  }finally{await rm(temporary,{force:true}).catch(()=>{})}
}
