import {useState} from 'react'
import type {ResultCell} from '../../server/recovery-types.ts'
import {data,sectors,sources,sceneUrl} from './study'
import {pictures} from './pictures'

const comments=[
  '偏干前两年。对照北部原有纹理，不能据此确定当时的树种和郁闭度。',
  '早于本次偏干。北部可见窄亮带，先查历史用地和巡护记录。',
  '落在随访第 4 期。地表亮带仍可见，不能替代这期缺失的 MODIS 合成值。',
  '四景中最近的一景。北侧仍有集中低值，需要另核当前地表。'
]
const x=(east:number)=>(east-data.extent[0])/10
const y=(north:number)=>(data.extent[3]-north)/10
function outline(c:ResultCell){
  return c.xy.map(([e,n])=>x(e)+','+y(n)).join(' ')
}
function squares(pixels:number[]){
  const stride=(data.extent[2]-data.extent[0])/20
  return pixels.map(p=>'M'+(p%stride*2)+' '+(Math.floor(p/stride)*2)+'h2v2h-2Z').join('')
}
function SiteMap({cells,year}:{cells:ResultCell[];year:number}){
  const [all,expand]=useState(false),[marked,mark]=useState(false)
  const [failed,fail]=useState<number>()
  const target=cells.find(c=>c.id==='R16C10')!
  const show=all?cells:cells.filter(c=>c.id.startsWith('R16'))
  const cut=(a:number,b:number)=>{
    const [u,v]=target.xy[a],[t,w]=target.xy[b]
    return x(u+(t-u)*(target.north-v)/(w-v))
  }
  const scale=all?50:25,top=all?296:113,left=all?18:46
  return <figure className="pt-map">
    <div className="pt-row"><strong>{data.dates[year]} · Sentinel-2</strong>
      <button aria-pressed={all} onClick={()=>expand(!all)}>{all?'放大两格':'看九格位置'}</button>
      <label><input type="checkbox" checked={marked} onChange={e=>mark(e.target.checked)}/>标出低值</label>
    </div>
    {failed===year?<p role="alert">本景影像未能加载。可先查右侧像元数，联网后重试。
      <button onClick={()=>fail(undefined)}>重试影像</button></p>:
    <svg role="img" aria-label={data.dates[year]+' 真彩色影像，'+(all?'九格区位':'R16C10 北部、南部和东邻 R16C11')+'，格网北向上'}
      className={all?'pt-whole':''} viewBox={all?'0 0 300 320':'36 14 184 107'}>
      <image key={year} width={300} height={320} href={pictures[year]} onError={()=>fail(year)}/>
      {marked&&<g>
        <path d={squares(data.pixels.missing)} fill="#283448" fillOpacity=".87"/>
        <path d={squares(data.pixels.low[year])} fill="#ffc15c" fillOpacity=".88"/>
      </g>}
      {show.map(c=>{
        const primary=c.id===target.id
        const stroke=primary?'#ffcd7a':c.id==='R16C11'?'#73f1dc':'#f5f8fb'
        return <g key={c.id}>
          <polygon points={outline(c)} fill="none" stroke="#10202e" strokeWidth={all?2.7:1.2}/>
          <polygon points={outline(c)} fill="none" stroke={stroke} strokeWidth={all?1.4:.65}/>
        </g>
      })}
      <line x1={cut(0,3)} x2={cut(1,2)} y1={y(target.north)} y2={y(target.north)} stroke="#fff2cf" strokeDasharray="2 1" strokeWidth={all?1.3:.65}/>
      {all?show.map((c,i)=>{
        const side=i===0||i===3||i===5||i===7
        return <g key={c.id}>
          <path d={'M'+x(c.east)+' '+y(c.north)+' H'+(side?61:232)} stroke="white" strokeWidth=".9" opacity=".9"/>
          <text x={side?57:236} y={y(c.north)+4} textAnchor={side?'end':'start'} fontSize="11">{c.id}</text>
        </g>
      }):<>
        <path d="M52 52H78L114 53 M52 87H63L84 79 M190 76H172L147 70" stroke="#fff" strokeWidth=".55" fill="none"/>
        <g fontSize="5.6"><text x="43" y="50">P1 北侧</text><text x="43" y="85">P2 南侧</text><text x="173" y="74">P3 东邻</text></g>
        <text x="110" y="38" fontSize="5" fill="#ffdc9e">R16C10</text>
        <text x="164" y="38" fontSize="5" fill="#a2ffec">R16C11</text>
      </>}
      <g transform={'translate('+left+' '+top+')'}>
        <path d={'M0 -3V0H'+scale+'V-3'} stroke="#fff" strokeWidth="1" fill="none"/>
        <text x={scale+3} y=".6" fontSize={all?10:5}>{scale*10} m</text>
      </g>
      <text x={all?268:200} y={all?302:113} fontSize={all?10:5}>北 ↑</text>
    </svg>}
    <figcaption>{marked?'两格内橙色为 NDVI ≤ 0.30，灰蓝为四景非共同有效位置。':all?'橙框为重点格，青框为东邻，白框为其余七格。':'虚线沿 R16C10 中心东西向分区。P1–P3 指观察范围，现场点位待核实。'}
      {' '}<a href={sceneUrl(data.scenes[year])} target="_blank" rel="noreferrer">原景目录</a>
    </figcaption>
  </figure>
}

type Locate=(cell:string,frame:number)=>void
export default function Site({cells,locate}:{cells:ResultCell[];locate:Locate}){
  const [year,select]=useState(1)
  const [measure,set]=useState<'low'|'medians'>('low')
  const focus=cells.find(c=>c.id==='R16C10')!,neighbor=cells.find(c=>c.id==='R16C11')!
  return <>
    <div className="pt-split">
      <div>
        <SiteMap cells={cells} year={year}/>
        <div className="pt-options" role="group" aria-label="切换同季影像">
          {data.dates.map((date,i)=><button key={date} aria-pressed={year===i} onClick={()=>select(i)}>{date.slice(0,4)}</button>)}
        </div>
        <p aria-live="polite">{comments[year]}</p>
      </div>
      <div className="pt-story">
        <h3>下降集中在林缘，还是整片林冠？</h3>
        <p>仅比较 2019 年和 2021 年 3 月两景，北部共同有效的 {data.pre.valid} 个像元中，NDVI ≤ 0.30 的从 {data.pre.low[0]} 个增至 {data.pre.low[1]} 个。早于 2021 年 11 月这次偏干，先核地表用途和排水，再查林冠。</p>
        <div className="pt-row">
          <strong>四景固定位置</strong>
          <button aria-pressed={measure==='low'} onClick={()=>set('low')}>低值个数</button>
          <button aria-pressed={measure==='medians'} onClick={()=>set('medians')}>NDVI 中位数</button>
        </div>
        <table className="pt-series"><caption className="pt-sr">3 月下旬各区{measure==='low'?'低值像元数':'NDVI 中位数'}</caption>
          <thead><tr><th>范围</th>{data.dates.map((d,i)=><th key={d} data-on={year===i}>{d.slice(0,4)}</th>)}</tr></thead>
          <tbody>{data.sectors.map((s,j)=><tr key={sectors[j]}>
            <th scope="row">P{j+1} {['北部','南部','东邻'][j]}<small>{s.valid} / {s.total}</small></th>
            {s[measure].map((n,i)=><td key={i} data-on={year===i}>{measure==='low'?n:n.toFixed(3)}</td>)}
          </tr>)}</tbody>
        </table>
        <small>行首为共同有效数 / 格内 20 m 像元数。北部只保留 170 / 254，不能外推整格。0.30 是试查标记，低值可能来自裸地、设施或阴影。</small>
        <div className="pt-row"><button onClick={()=>locate(focus.id,11)}>查 R16C10 第 4 期缺口</button>
          <button onClick={()=>locate(neighbor.id,10)}>查东邻再次偏低</button></div>
      </div>
    </div>
    <details><summary>为什么选这两格 · 降水、土壤、地形和植被</summary>
      <div className="pt-notes">
        <div><h4>环境背景</h4>
          <p>两格共用 CHIRPS 雨格 20。表中为当月及前两月降水和，相邻窗重叠。逐月剔除本年，以 2015—2025 年其余同月有效值线性插值求 P20。连续至少两月不高于这条线，用于回溯偏干。</p>
          <table><thead><tr><th>末月</th><th>近三月合计 mm</th><th>P20 mm</th><th>参照数</th></tr></thead>
          <tbody>{data.months.map(m=><tr key={m.month}><td>{m.month}</td><td>{m.p3.toFixed(2)}</td><td>{m.p20.toFixed(2)}</td><td>{m.n}</td></tr>)}</tbody></table>
          <p>两格中心直线约 464 m，海拔中位数 {Math.round(focus.z)} 和 {Math.round(neighbor.z)} m，坡度 {focus.slope.toFixed(1)}° 和 {neighbor.slope.toFixed(1)}°，坡向分别偏北和混合。共用 SoilGrids 背景点 S137，0–30 cm 黏粒约 24.7%。降水与黏粒都不能替代根区水分实测。</p>
        </div>
        <div><h4>同一雨格里，两处后续绿度有何差异？</h4>
          <table><thead><tr><th>年初</th><th>R16C10</th><th>R16C11</th></tr></thead>
            <tbody>{data.early.slice(0,5).map((r,i)=><tr key={r.year}><td>{r.year}</td><td>{r.median.toFixed(3)}</td><td>{data.early[i+5].median.toFixed(3)}</td></tr>)}</tbody>
          </table>
          <small>每年前 5 个 MODIS 合成期（约 1 至 3 月）的同季 NDVI 偏差中位数，每格每年 5 期均有效。2021 年 1 月重点格已连续两期偏低。年初片段不代表全年，也不改写原随访结局。</small>
          <h4>生态解释与替代假设</h4>
          <p>叶绿素吸收红光，冠层散射近红外光。缺水可能使叶片衰老或脱落，林缘开口也能拉低混合像元绿度。看南部和邻格是否同步黄化，再找裸露面、排水集中与冲刷相连的证据。单次踏查不能倒推当年水分。</p>
          <p>两格事前分类都是常绿阔叶林。R16C10 从 2021 年起标签转为常绿针叶林，年度分类存在不确定性，需查历史档案和树种。R16C11 同样降绿，第 2 期首达回升线，第 3 期又偏低，不能当作健康对照。</p>
          <p>173 格中 165 格可判，6 格事件资料不足、2 格地类或质量变化。将下降幅度由 0.03 改成 0.02 或 0.04，入选 9 格变成 13 或 7 格。换用同源 EVI、沿用 0.03 只余 R16C10。两种指数的数值不可等同，这只是选点依据。</p>
        </div>
      </div>
    </details>
    <details><summary>四景影像怎么算 · 覆盖、阈值与来源</summary>
      <p>按格心北坐标事后划分南北。NDVI =（近红外 − 红光）/（近红外 + 红光）。B08、B04 从 10 m 按 2 × 2 平均到 20 m，再计算指数。只保留四景都通过场景分类和反射率检查的同位置像元。3 月单景受物候、配准和山影影响，无法确定地物成因。</p>
      <p>分界移动 20 m，北部 2025 年中位数从 {data.splits[2].north.medians[3].toFixed(3)} 到 {data.splits[0].north.medians[3].toFixed(3)}。中位数对边界敏感，应结合低值位置查证。真彩色显示使用同一拉伸。Contains modified Copernicus Sentinel data (2019, 2021, 2022, 2025).</p>
      <div className="pt-links">{data.scenes.map(id=><a key={id} target="_blank" rel="noreferrer" href={sceneUrl(id)}>{id}</a>)}</div>
      <div className="pt-links"><a href={sources.green}>USGS 绿度原理</a><a href={sources.sentinel}>Sentinel-2 波段与质控</a><a href={sources.rainfall}>CHIRPS 降水</a><a href={sources.land}>MODIS 地类指南</a></div>
    </details>
  </>
}
