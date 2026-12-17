import { readFile,stat } from 'node:fs/promises'
import { basename,join,resolve } from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'

const project=fileURLToPath(new URL('../',import.meta.url))
export async function checkDeploymentData(root=project,{built=false}={}) {
  const source=join(root,'系统','data'),data=join(root,'新工作台','data')
  const required=[
    ...['stations.json','climate.json','climate_annual.json','climate_monthly.json','hydro.json','hydro_annual.json','hydro_monthly.json',
      'gee/annual.json','basin/jinsha_basin.geojson','rsei/rsei_all.json'].map(file=>join(source,file)),
    ...['ecology/rsei-support.json','engineering/catalog.json','flood/glofas-daily.json.gz','scientific/profiles.json','water-quality/reports.ts',
      'public-map/blue-marble.webp','map-context/relief.webp','source-assets/satellite-3d.jpg','source-assets/satellite-3d-hd.jpg',
      'terrain/5/24/12.png','regional-dem/5/24/12.png'].map(file=>join(data,file)),
    join(root,'新工作台','public','remote-sensing','manifest.json'),
    join(root,'新工作台','public','nearby','v1','manifest.json'),
  ]
  const problems=[]
  const recovery=join(data,'recovery')
  const files=Object.keys(JSON.parse(await readFile(join(recovery,'manifest.json'),'utf8')))
  if(!files.includes('shigu.json.gz')||files.some(f=>!/^[a-z]+\.(?:json\.gz|screen\.json)$/.test(f)))
    throw new Error('森林恢复发布清单无效')
  required.push(...files.map(file=>join(recovery,file)))
  for(const directory of ['ghcn','precipitation','landcover','scientific']) {
    const file=join(data,directory,'manifest.json')
    required.push(file)
    try {
      const manifest=JSON.parse(await readFile(file,'utf8'))
      if(typeof manifest.file!=='string' || basename(manifest.file)!==manifest.file || !manifest.file.endsWith('.csv.gz'))throw new Error('清单中的压缩档案文件名无效')
      required.push(join(data,directory,manifest.file))
    }catch(error){problems.push(file+': '+error.message)}
  }
  const remote=join(root,'新工作台','public','remote-sensing')
  try {
    const manifest=JSON.parse(await readFile(join(remote,'manifest.json'),'utf8'))
    for(const area of manifest.areas ?? []) {
      const id=area.result?.artifactId
      if(typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id))throw new Error('随包遥感成果 ID 无效')
      for(const file of ['preview.png','ndvi.tif','item.json','result.json'])required.push(join(remote,id,file))
    }
  }catch(error){problems.push(join(remote,'manifest.json')+': '+error.message)}
  for(const id of ['shigu','gangtuo','xiluodu'])for(const suffix of ['imagery.webp','elevation.png'])required.push(join(root,'新工作台','public','nearby','v1',id+'-'+suffix))
  if(built)required.push(join(root,'新工作台','dist','index.html'),join(root,'新工作台','dist','RELEASE.json'))
  for(const file of new Set(required)) {
    const entry=await stat(file).catch(()=>null)
    if(!entry?.isFile() || entry.size===0)problems.push(file+'：缺失或为空')
  }
  if(problems.length)throw new Error('部署资料不完整，请在完整仓库中恢复以下文件后重新构建：\n'+problems.join('\n'))
  return required.length
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {console.log('部署资料预检通过：'+await checkDeploymentData()+' 个必需文件')}
  catch(error){console.error(error.message);process.exitCode=1}
}
