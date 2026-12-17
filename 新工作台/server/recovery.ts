import type { DatabaseSync } from 'node:sqlite'
import { createRecoveryStore,verifyPrimary } from './recovery-store.ts'
import { recoveryError } from './recovery-common.ts'
import { reviewBatch } from './recovery-review.ts'
import { holdouts } from './recovery-holdouts.ts'
import { validationChecks } from './recovery-validation.ts'
import type {RecoveryReader} from './recovery-routes.ts'
import type {Review} from './recovery-types.ts'

export function recoveryService(data:string,database:()=>DatabaseSync,local:boolean):RecoveryReader{
  let opening:ReturnType<typeof createRecoveryStore>|null=null
  function db(){
    const db=database()
    db.exec('CREATE TABLE IF NOT EXISTS recovery_spec(run_id TEXT PRIMARY KEY, spec TEXT NOT NULL);'+
      'CREATE TABLE IF NOT EXISTS recovery_review(run_id TEXT,cell_id TEXT,visit TEXT,revision INTEGER,payload TEXT NOT NULL,'+
      'PRIMARY KEY(run_id,cell_id,visit,revision));')
    return db
  }
  function store(){
    opening??=createRecoveryStore(data,local).catch(e=>{opening=null;throw e})
    return opening
  }
  async function read(id:string){
    const s=await store()
    try{return s.run(id)}
    catch(e){
      if(!local||(e as {code?:string}).code!=='RECOVERY_VERSION')throw e
      const row=db().prepare('SELECT spec FROM recovery_spec WHERE run_id=?').get(id)
      if(!row||s.submit(JSON.parse(String(row.spec))).runId!==id)throw e
      return s.run(id)
    }
  }
  return {
    catalog:async()=>(await store()).catalog,
    events:async(area,rule)=>(await store()).area(area).books[rule],
    terrain:async area=>(await store()).area(area).source.terrain,
    info:async id=>(await read(id)).info,
    cells:async id=>(await read(id)).cells,
    source:async(area,id)=>(await store()).area(area).source.cells.find(c=>c.id===id)??recoveryError('无此林格',404),
    holdouts:async()=>holdouts(await store()),
    validation:async run=>validationChecks(await store(),run),
    submit:local?async input=>{
      const result=(await store()).submit(input)
      db().prepare('INSERT OR IGNORE INTO recovery_spec VALUES(?,?)').run(result.runId,JSON.stringify(result.spec))
      return result
    }:undefined,
    reviews:local?async(run,body)=>{
      const conn=db(),id=run.info.runId
      if(body)conn.exec('BEGIN IMMEDIATE')
      try{
        const records=conn.prepare('SELECT payload FROM recovery_review WHERE run_id=? ORDER BY rowid')
          .all(id).map(row=>JSON.parse(String(row.payload)) as Review)
        if(body){
          const rows=reviewBatch(run,'records' in body?body.records:[body],records,new Date())
          const insert=conn.prepare('INSERT INTO recovery_review VALUES(?,?,?,?,?)')
          for(const r of rows)insert.run(id,r.cellId,r.visitId,r.revision,JSON.stringify(r))
          conn.exec('COMMIT')
          records.push(...rows)
        }
        return {runId:id,records}
      }catch(e){
        if(body)conn.exec('ROLLBACK')
        throw e
      }
    }:undefined,
  }
}

// Only precomputed products and non-personal source observations are public.
// No access to SQLite, private reviews or live sources during this export.
export async function exportRecovery(data:string,save:(name:string,payload:unknown)=>Promise<void>,gitCommit:string|null) {
  const store=await createRecoveryStore(data,false)
  const checked=verifyPrimary(store)
  await save('recovery/holdouts.json',holdouts(store))
  await save('recovery/catalog.json',{...store.catalog,mode:'snapshot',gitCommit})
  for(const meta of store.catalog.areas){
    const {source,books}=store.area(meta.area)
    const base='recovery/'+meta.area+'/'
    await save(base+'terrain.json',{version:meta.version,terrain:source.terrain})
    for(const [rule,b] of Object.entries(books))await save(base+rule+'.json',b)
    for(const c of source.cells)await save(base+c.id+'.json',{version:meta.version,cell:c})
    for(const {runId} of meta.choices){
      const run=store.run(runId),folder='recovery/runs/'+runId+'/'
      await save(folder+'info.json',{...run.info,gitCommit})
      await save(folder+'cells.json',{runId,cells:run.cells})
      await save(folder+'validation.json',{runId,checks:validationChecks(store,run)})
    }
  }
  return {checked,algorithm:store.algorithm,excluded:store.catalog.excluded.map(a=>a.area),
    areas:store.catalog.areas.map(a=>({area:a.area,version:a.version,runs:a.choices.length,
      candidates:a.counts.candidates,periods:a.periods,months:a.months,defaultRun:a.defaultRun}))}
}
