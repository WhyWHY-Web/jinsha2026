"""Print the four A4 pages used by the fixed YL-SG-01 download.

Run after prepare_shigu_patrol.py. Requires Node 24, Playwright with Chromium
and a Simplified Chinese font. Does not contact remote servers.
"""
import argparse
import base64
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parents[1]
PATROL = APP / 'src/patrol'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--app', type=Path, default=APP)
parser.add_argument('--preview', type=Path)
parser.add_argument('--chrome')
args = parser.parse_args()
source = """
import {createRecoveryStore} from './server/recovery-store.ts'
import {patrolRun} from './src/recovery-view.ts'
import {sources} from './src/patrol/study.ts'
const store=await createRecoveryStore('data/',false)
const {info,cells}=store.run(patrolRun)
console.log(JSON.stringify({info,visible:cells.filter(c=>c.decline!==null),sources}))
"""
case = json.loads(subprocess.check_output(['node','--input-type=module','-e',source],cwd=args.app))
data = json.loads((PATROL/'observations.json').read_text(encoding='utf-8'))
cells = case['visible']
links = case['sources']
assert [c['id'] for c in cells] == data['grid'] and case['info']['spec']['version'] == data['version']
assert data['pre']==dict(valid=241,low=[0,44])
assert [s['low'] for s in data['sectors']]==[[0,25,86,90],[1,0,0,1],[0,8,3,3]]

style = """
@page{size:A4;margin:0}
*{box-sizing:border-box}
body,h1,h2,h3,p,figure{margin:0}
body{font:10.3pt/1.53 "Microsoft YaHei","Noto Sans CJK SC",sans-serif;color:#142f39;font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact}
article{width:210mm;height:296.8mm;break-after:page;position:relative;padding:12mm 15mm 14mm}
article:last-child{break-after:auto}
header,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:5mm}
header{padding-bottom:2.1mm;border-bottom:2px solid #106356;font-weight:700;color:#106356;font-size:10pt}
footer{border-top:1px solid #92a9a4;color:#415d61;padding-top:2.1mm;font-size:8.5pt;position:absolute;left:15mm;right:15mm;bottom:8mm}
h1{font-size:21pt;margin:4.3mm 0 1.8mm;line-height:1.28;letter-spacing:-.25pt}
h2{font-size:12.6pt;line-height:1.4;color:#126054;margin:4.6mm 0 1.4mm}
h3{font-size:11.1pt;display:flex;justify-content:space-between;align-items:center;border-top:1.4px solid #416962;color:#164f49;padding:1.8mm 0 .6mm}
h3 span{font-size:9.5pt;color:#283c3b;font-weight:400}
p{margin-bottom:1.5mm}
small,.sub{display:block;font-size:9.1pt;color:#3b555b;line-height:1.52}
a{color:#105d57;text-decoration:underline;text-underline-offset:2px}
b{font-weight:700;color:#0b5c51}
.lead{font-size:11pt;line-height:1.6}
.pair,.maps{display:grid;grid-template-columns:1fr 1fr;gap:1.6mm 4mm}
.maps{margin:3.6mm 0 1.7mm}
figure{position:relative;background:#26383a}
figure svg{display:block;width:100%;overflow:hidden}
figure figcaption{position:absolute;left:0;top:0;font:700 9.2pt/1.25 Arial;background:#153731;color:white;padding:1mm 2.4mm;letter-spacing:.3px}
svg text{fill:white;paint-order:stroke;stroke:#091f20;stroke-width:1.1;stroke-linejoin:round;font-weight:700;font-family:Arial,sans-serif}
table{border-collapse:collapse;width:100%;font-size:9.5pt;line-height:1.45;margin:1.8mm 0 2mm}
td,th{border-bottom:.55pt solid #baccc9;padding:1.25mm 1.8mm;vertical-align:middle;text-align:left}
th{color:#194c45;background:#e6f0ed;font-weight:700}
.num :is(td,th):not(:first-child){text-align:right}
.num tr td:first-child,.bold td:first-child{font-weight:700;white-space:nowrap}
.sm td,.sm th{font-size:9.4pt;padding:1.05mm 1.4mm}
.high{font-weight:700;background:#dbece5;color:#104e46}
.note{background:#eff5f3;border-left:3px solid #147464;padding:2.6mm 3.4mm;margin:3mm 0 2.6mm}
.under{display:inline-block;border-bottom:.6pt solid #6a7a77;height:5mm;vertical-align:bottom}
.field{margin-top:3.5mm}
.write{min-height:8mm;line-height:8mm;display:flex;gap:4mm;white-space:nowrap;align-items:center;font-size:9.9pt}
.write label{display:flex;align-items:baseline;gap:1.5mm;flex:1}
.write label:after{content:'';border-bottom:.6pt solid #97aba6;flex:1}
.write label.long{flex:2}
.field p{margin-bottom:.7mm;color:#344f51;font-size:9.4pt}
.field h3{margin-bottom:.5mm}
.tablejobs td{padding:2.1mm 1.8mm}
.tablejobs td:first-child{width:24mm}
.tablejobs th:last-child{width:53mm}
.choices td:first-child{width:61mm;white-space:normal}
.choices td{padding:1.8mm}
"""

def table(labels,rows,cls='num'):
    head = ''.join(f'<th>{s}</th>' for s in labels)
    body = ''.join('<tr>'+''.join(f'<td>{v}</td>' for v in row)+'</tr>' for row in rows)
    return f'<table class="{cls}"><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>'

def article(index,section,title,html):
    return f"""<article>
    <header><span>金沙江研究　/　石鼓南侧　　YL-SG-01</span><span>{section}</span></header>
    <main><h1>{title}</h1>{html}</main>
    <footer><span>玉龙县巡林预查　·　拟对接材料　　{'填后限项目内部保存' if index>2 else '研究格不代表实际管护小班'}</span><b>0{index}　/　04</b></footer>
    </article>"""

def shot(date):
    raw = base64.b64encode((PATROL/(date+'.webp')).read_bytes()).decode()
    def x(e): return (e-data['extent'][0])/10
    def y(n): return (data['extent'][3]-n)/10
    shapes = ''
    for c,color in zip(cells[:2],['#ffd48b','#73f1dc']):
        points = ' '.join(f'{x(e):.3f},{y(n):.3f}' for e,n in c['xy'])
        shapes += f'<polygon points="{points}" fill="none" stroke="#0a272a" stroke-width="1.55"/><polygon points="{points}" fill="none" stroke="{color}" stroke-width=".95"/>'
    target=cells[0]
    def cut(a,b):
        (u,v),(t,w)=target['xy'][a],target['xy'][b]
        return x(u+(t-u)*(target['north']-v)/(w-v))
    mid=y(target['north'])
    return f"""<figure><svg viewBox="41 22 174 89" xmlns="http://www.w3.org/2000/svg">
      <image width="300" height="320" href="data:image/webp;base64,{raw}"/>{shapes}
      <path d="M{cut(0,3)},{mid}H{cut(1,2)}" stroke="white" stroke-width=".85" stroke-dasharray="2 1.4"/>
      <path d="M62 53L109 54 M62 82L84 77 M191 73H161 M50 100V103H75V100" stroke="white" fill="none" stroke-width=".73"/>
      <g font-size="6.8"><text x="49" y="55">P1</text><text x="49" y="84">P2</text>
      <text x="194" y="75">P3</text><text x="78" y="104">250 m</text><text x="195" y="105">N ↑</text></g>
      <g font-size="6.1"><text x="103" y="39">R16C10</text><text x="157" y="39">R16C11</text></g>
      </svg><figcaption>{date}</figcaption></figure>"""

def write(*labels):
    return '<div class="write">'+''.join('<label class="'+('long' if s.startswith('*') else '')+'">'+s.lstrip('*')+'</label>' for s in labels)+'</div>'

page1=article(1,'01　巡林前问题清单','北侧亮带早于这次偏干，先查林缘和排水',f"""
<p class="lead">拟对接<b>玉龙县林长办</b>。先请属地核对 R16C10 和东邻 R16C11 的现行小班、责任区与既往利用记录，再决定是否安排一次两人同行。尚未受托，未作现场认定。</p>
<div class="maps">{''.join(shot(d) for d in data['dates'])}</div>
<small>同一范围的 Sentinel-2 真彩色单景，格网北向上。虚线分开北部 P1 和南部 P2，P3 为东邻参照。标注指观察范围，不能拿来导航。Contains modified Copernicus Sentinel data (2019, 2021, 2022, 2025).</small>
<h2>低值集中在哪里？</h2>
<p>仅比较前两景，P1 共同有效的 <b>241</b> 个像元中，低值从 <b>0</b> 个增至 <b>44</b> 个。亮带在 2021 年 3 月已可见，早于 2021 年 11 月开始的偏干。下表将位置固定在四景均有效的像元上，分母随之减少。</p>
{table(['观察范围','共同有效 / 全部','2019','2021','2022','2025','2025 中位数'],[[name,f"{s['valid']} / {s['total']}",*s['low'],f"{s['medians'][-1]:.3f}"] for name,s in zip(['P1　北部','P2　南部','P3　东邻'],data['sectors'])])}
<small>四个年份列为 20 m 像元中 NDVI ≤ 0.30 的个数。阈值只为定位。北部分区按读图后选择的格心线划分，南北移动 20 m 后，2025 年北部中位数在 0.078 至 0.532 之间。不能由像元数推算受损面积。</small>
<h2>现场要分清地表变化和林冠变化</h2>
<p><b>P1</b>　核裸露土石、设施或林缘开口，找坡脚排水、冲沟、泥沙的连续痕迹。<br/>
<b>P2</b>　查同格南部林冠是否连续，记录树种、物候和有无黄化。<br/>
<b>P3</b>　东邻也曾降绿。按可比角度复看林冠和林缘，不能把它当作健康对照。</p>
<div class="note"><b>为什么优先查这两格</b>　2025 年前 5 个 MODIS 合成期，R16C10 的同季偏差中位数为 {data['early'][4]['median']:.3f}，东邻为 {data['early'][9]['median']:.3f}。同一雨格内仍有差异。应先核查地表和树种，再判断是否需要林草或水保协查。</div>
""")

def cover(cid,step):
    n=max(s['counts'][cid] for s in data['coverage'] if s['step']==int(step))
    total=data['areaPixels'][cid]
    val=f'{100*n/total:.1f}%'
    return f'<b>{val}　可看</b>' if 5*n>=4*total else f'{val}　局部' if n else '0%　无覆盖'

def end(c):
    return f"第 {c['confirm']} 期" if c['confirm'] else '未定'

nine=table(['研究格','事件偏差','海拔 m','坡度','坡向','首次达线','缺测期数'],
    [[c['id'],f"{c['impact']:.4f}",round(c['z']),f"{c['slope']:.1f}°",c['face'],end(c),c['missing']] for c in cells],'num sm')
gaps=table(['研究格','第 4 期','第 6 期','第 7 期','第 8 期'],
    [[cid,*[cover(cid,k) for k in data['windows']]] for cid in data['gaps']],'num sm')
page2=article(2,'02　判读依据','九格都曾降绿，四格仍缺随访证据',f"""
<p>2021 年 11 月至 2022 年 1 月，173 个候选林格中，6 格资料不足、2 格地类或质量变化。165 格可判，其中 156 格未检出持续下降。下列 9 格共用 1 个雨格，不能视为 9 次独立试验。</p>
{nine}
<small>事件偏差为完整事件期 NDVI 相对同季参照的偏差中位数。MOD13Q1 每期取至少 3 个合格子格的中位数，减去 2016—2020 年同序号至少 4 个有效年份的中位数。连续两期 ≤ −0.03 纳入。随访 8 期内连续两期 ≥ −0.02，记第二期为首次达线。缺测中断计数。东邻 R16C11 第 3 期又降至 −0.05085。</small>
<h2>十六个缺口中，七个有较完整的同窗影像</h2>
{gaps}
<small>2022 年各窗依次为 03/22–04/06、04/23–05/08、05/09–05/24、05/25–06/09。12 条 Sentinel-2 记录共 11 个成像日。逐格逐期取单景 SCL 4 和 5 的最大占比，含非植被。≥ 80% 为可看，4 个仅局部可见，5 个无有效覆盖。四格的 MODIS 子格均未过质控，其他卫星不替填缺值。</small>
<h2>偏干是背景，还要核对树种和地表</h2>
<p>CHIRPS 雨格 20 的连续三月降水和，从 2021 年 11 月到次年 1 月依次为 191.85、60.28、14.94 mm，均低于各月 P20（204.57、73.78、16.76 mm）。2 月为 18.66 mm，已高于 12.77 mm。参照取 2015—2025 年剔除本年后的同月有效值，窗口重叠。</p>
<p>两格中心相距约 464 m，坡向不同。共用 SoilGrids 点 S137，0–30 cm 黏粒约 24.7%。降水和土壤质地不能说明当时根区水分。叶片吸收红光、散射近红外光，失叶和裸地增多都可能使绿度下降。年度地类标签变化需用树种及历史记录查证。</p>
<div class="note">把下降门槛改为 0.02 或 0.04，入选数变为 13 或 7。沿用 0.03 换同源 EVI，仅余 R16C10。两指数尺度不同，结果仅用于排序。四景也受山影、物候和配准影响。</div>
<small>核对资料　<a href="{links['green']}">USGS 绿度原理</a>　<a href="{links['sentinel']}">Sentinel-2 波段与质控</a>　<a href="{links['rainfall']}">CHIRPS</a>　<a href="{links['land']}">MODIS 地类指南</a>　详见核查包 02–07 和 10。</small>
""")

def field(name,grid,what):
    return f"""<div class="field">
    <h3>{name}　{grid}<span>□ 已观察　　　 □ 无法到达　　　时间 ________</span></h3>
    <p>{what}</p>
    {write('定位档案号','精度 m','方位 °','坡位 / 坡向')}
    {write('树种与物候','冠色 / 缺口')}
    {write('地表覆盖','排水 / 冲刷')}
    {write('远景号','近景号','视野限制')}
    {write('事实或未到原因')}
    </div>"""

page3=article(3,'03　外业记录单　/　单面打印','两人同行，逐处记录看到了什么',f"""
{write('日期','C03 记录岗','B02 同行岗','核界单号')}
<p class="sub">先在第 4 页核准责任区、许可与路线。定位原件另存经纬度、基准和精度。本页只记档案号。站在安全位置拍摄远景和近景，不能靠近时注明原因。无观察条件请填“无法到达”，不要勾成正常。</p>
{field('P1　北侧亮带','R16C10','从可见林缘判断是裸土、硬化面、植被空隙还是反光。沿可见水路找排水口、细沟和泥沙。')}
{field('P2　南侧林冠','R16C10','看同格南部的树冠是否连续，是否同样枯黄、缺株。观察林下覆盖、有无裸露和沟蚀。')}
{field('P3　东邻参照','R16C11','取可比视角，注明树种与坡向差异，记录冠色和林缘使用情况。此处也曾降绿。')}
<div class="note">定位原件建议记 WGS84 经度、纬度和水平精度，保留实际基准。照片按 YL-SG-01 / 日期 / P号 / 远或近 编号。三处都可达时应有 3 份定位和 6 张不同照片，无法判断的项目写明原因。</div>
{write('交回时间','档案袋号','待补项')}
""")

jobs=table(['岗位代号','建议动作','交给下一岗的材料'],[
 ['A01　判读','第 1 天核对四景和 16 个缺口，查 2021 年 3 月前后有无利用记录。','影像索引、九格底图、问题清单 → B02'],
 ['B02　联络','第 2 天用现行小班和责任区叠加核界。核管理方、许可和安全路线。条件齐备后同行。','核界凭据与许可编号，或暂缓理由 → C03 / D04'],
 ['C03　外业','第 3 天与 B02 同行。按第 3 页逐处记录，不能到达写清原因。','记录原表、定位档案、照片索引 → D04'],
 ['D04　复核','第 4 天独立核对三处原件和日期，排查相互矛盾的证据，注明去向与期限。','脱敏问题单、证据索引、复核意见 → B02 留存'],
 ],'tablejobs bold')
choices=table(['观察或材料情况','D04 拟处理意见'],[
 ['缺边界、许可或安全路线','只交内业线索。B02 补核，属地不符时退回重定责任区。'],
 ['可见裸露面及集中排水、冲沟或泥沙','标出水流方向和照片号，建议由属地协调水保协查。不得据影像定性为违法。'],
 ['多处树冠枯黄或缺口，地表变化解释不足','建议林草核查。补查树种、病虫害和历史档案，必要时布设可比样地、重复观测土壤水分。'],
 ['视野受阻、记录冲突或未见持续异常','缺证退回原岗。可观察但无持续异常时留存同角度影像，建议下个 3 月下旬同季复拍。'],
 ],'choices')
page4=article(4,'04　核界、复核与交接','先确认管护范围，再决定是否进场',f"""
<p>项目组拟安排 4 个岗位、1 次同行。启动日为第 1 天，许可未落实时顺延。以下人数、时限、照片数量与阈值均为试点建议。石鼓南侧为研究区名，不能代替属地认定。</p>
{jobs}
<h2>B02　核界单</h2>
{write('小班图版本 / 图号','责任区与管理方')}
{write('许可凭据编号与期限','安全观察路线档案号')}
<p>□ 四项均核实，可安排同行　　□ 暂缓，原因 __________________________________</p>
<h2>D04　按证据选择下一步</h2>
{choices}
<p class="sub">验收时逐处查原表与原件，缺项有责任岗和补查日期。四格未定仍保留，已达线也不写作生态恢复。具体坐标、照片、姓名和回执原件只留授权档案。未获授权不对外移交。</p>
{write('复核意见及证据号')}
{write('退回或跟进岗位','下次核查日','复核日期')}
{write('实际接收方（待定）','收件日期','回执号')}
{write('后续处理结果及凭据')}
<div class="note"><b>政策依据</b>　<a href="{links['yunnan']}">《云南省林长巡林工作制度（试行）》第六条</a>涉及问题清单、台账和跟踪督办。拟供玉龙县林长办讨论。是否接收、是否办结，分别以实际回执和处理凭据为准。</div>
""")

html='<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>YL-SG-01 石鼓南侧巡林预查手册</title><style>'+style+'</style><body>'+page1+page2+page3+page4+'</body></html>'
if args.preview: args.preview.write_text(html,encoding='utf-8')
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,executable_path=args.chrome)
    page=browser.new_page()
    page.set_content(html,wait_until='load')
    page.emulate_media(media='print')
    page.evaluate('document.fonts.ready')
    spaces=page.locator('article').evaluate_all("""els=>els.map(e=>
        Math.floor(e.querySelector('footer').getBoundingClientRect().top-e.querySelector('main').getBoundingClientRect().bottom))""")
    print('Space before each footer (px)',spaces)
    page.pdf(path=str(PATROL/'guide.pdf'),format='A4',prefer_css_page_size=True,print_background=True,tagged=True)
    browser.close()
    assert min(spaces)>4, 'Check page overflow'
