"""内部辅助工具。Python 3.9+ 标准库。仅读取三份 UTF-8 CSV，打印匿名汇总，不写原表。
运行方式  python trialstats.py   或   python trialstats.py "数据副本目录"
统计口径见同目录的 00 试用执行手册.md。额外的真实材料和人员信息不要混入对外结果。
"""
from pathlib import Path
import sys,csv,statistics,math
from collections import Counter
from decimal import Decimal
from datetime import datetime

orders=['ABC','ACB','BAC','BCA','CAB','CBA']
def schedule():
    return [('P0'+str(i+1),order,str(n+1),'材料'+str(n+1),condition) for i,order in enumerate(orders) for n,condition in enumerate(order)]

def fail(s):raise ValueError(s)
def ensure(test,s):
    if not test:fail(s)
def load(path,n):
    with path.open('r',encoding='utf-8-sig',newline='')as f:
        rows=[[x.strip()for x in r] for r in csv.reader(f) if any(x.strip()for x in r)]
    ensure(rows and all(len(r)==n for r in rows),path.name+' 的列数应为 '+str(n)+'，请以 UTF-8 CSV 保存，检查行列和引号')
    return rows
def put(d,k,v):
    ensure(k not in d,'重复编号 '+str(k))
    d[k]=v
def num(s,tag,minval=0,only_int=False):
    try:n=float(s)
    except ValueError:fail(tag+' 必须是数字')
    ensure(math.isfinite(n)and n>=minval and (not only_int or int(n)==n),tag+' 数值无效')
    return n
def stamp(s,tag):
    try:return datetime.fromisoformat(s)
    except ValueError:fail(tag+' 请使用 YYYY-MM-DD HH:MM:SS')
def frac(a,b):return f'{a}/{b}（{a/b:.1%}）' if b else '未计算'
def med(xs):return round(statistics.median(xs),2) if xs else '无合格记录'
def read(base):
    rounds=load(base/'01 试用轮次.csv',42)
    observed=load(base/'02 逐句观察.csv',11)
    labels=load(base/'03 判定依据.csv',11)
    ensure([rounds[0][i] for i in (0,4,15,21,40)]==['匿名编号','条件','总耗时秒（含等待查证改稿）','实付成本元','是否合格'],'轮次原表列顺序已改变')
    ensure(observed[0][5:8]==['自动建议','最终处置','最终虚构引用数'] and labels[0][6:8]==['裁定标签','风险类别'],'记录表列顺序有误')
    need={(a,n):(a,o,n,g,c)for a,o,n,g,c in schedule()}
    data={};truth={};seen={};results=[];pending=0
    for r in rounds[1:]:
        a,o,n,g,c=r[:5];key=(a,n)
        ensure(key in need and tuple(r[:5])==need[key],str(key)+' 轮次顺序不符')
        put(data,key,r)
    ensure(len(data)==18,'请保留原始 18 行排班，尚未开展者留空')
    for t in labels[1:]:
        ensure(t[0] in ('材料1','材料2','材料3') and t[1] in [t[0]+'-'+str(j).zfill(2) for j in range(1,11)],'检查材料与句号')
        put(truth,t[1],t)
    ensure(len(truth)==30,'需保留 30 个不同的材料内句号')
    for s in observed[1:]:
        key=(s[0],s[1])
        ensure(key in data and s[2:4]==data[key][3:5] and s[4] in truth and truth[s[4]][0]==s[2],str(key)+' 观察表与材料编号不匹配')
        put(seen,(*key,s[4]),s)
    ensure(len(seen)==180,'需保留 180 行逐句表，未做的行不要删除')
    for key,r in data.items():
        a,n=key;c=r[4];tag=f'{a}第{n}轮 '
        if not r[40]:
            if any(r[6:])or any(any(s[5:]) for k,s in seen.items() if k[:2]==key):pending+=1
            continue
        ensure(r[40] in ('是','否','退出'),tag+'是否合格仅填 是、否、退出')
        ok=r[40]=='是';quit_=r[40]=='退出'
        ensure(r[6] and r[7] and r[22] and r[13],tag+'请补版本、来源、开始时间、实际方法及回退情况')
        if not ok:ensure(r[38],tag+'不合格和退出应说明原因')
        start=stamp(r[13],tag)
        sec=num(r[15],tag+'总耗时',0.001)
        if ok:
            end=stamp(r[14],tag)
            ensure(end>start and abs((end-start).total_seconds()-sec)<=2,tag+'提交与打开时间差应和总耗时相符，误差不超过 2 秒')
        cost=Decimal(r[21]) if r[21] and num(r[21],tag+'实付费用')>=0 else None
        if c=='C':
            ensure(all(r[i] for i in [16,17,18,19]),tag+'C 组须填模型、提示版本、模型等待秒与调用次数。无返回注明回退')
            ensure(num(r[18],tag+'等待秒')<=sec,tag+'填实际等待墙钟时间，勿把并行请求时间相加')
            num(r[19],tag+'调用次数',0,True)
        if r[20]:num(r[20],tag+'tokens',0,True)
        counts=Counter()
        if not quit_:
            ensure(all(r[i] for i in [10,11]) and r[10]!=r[11],tag+'独立标注人代号缺失或重复')
            for i in range(1,11):
                code=r[3]+'-'+str(i).zfill(2);z=truth[code];s=seen[(*key,code)]
                msg=tag+code+' '
                ensure(z[2] in ('真实','构造') and z[3] and z[8] and z[9],msg+'补充来源、依据和可接受表述')
                for j in [4,5,6]:ensure(z[j] in ('有错','合格'),msg+'缺少标注或裁定')
                if len(set(z[4:7]))>1:ensure(bool(z[10]) and r[12] and r[12] not in (r[10],r[11]),msg+'请独立裁决分歧并写明理由')
                bad=z[6]=='有错';risk=z[7]
                ensure(risk in ('普通','归因','恢复','缺测','范围','数值','其他'),msg+'风险类别无效')
                if c=='A':ensure(s[5] in ('','不适用'),msg+'纯人工组无自动建议')
                else:ensure(s[5] in ('放行','拦截','转人工'),msg+'自动建议应为放行、拦截或转人工')
                ensure(s[6] in ('放行','拦截','转人工'),msg+'请填写最终处置')
                ensure(s[8] in ('是','否'),msg+'请核验所有最终引用与文字是否对应')
                if bad and s[6]=='放行' or s[8]=='否' or s[6]=='转人工':ensure(s[10],msg+'漏错、引用不符或待核验应留原因')
                counts[z[2]]+=1
                counts['错误' if bad else '合格']+=1
                for kind,state in [('自动',s[5]),('最终',s[6])]:
                    if state in ('','不适用'):continue
                    counts[kind+'转']+=state=='转人工'
                    counts[kind+'漏']+=bad and state=='放行'
                    counts[kind+'误']+=(not bad) and state=='拦截'
                counts['虚构']+=int(num(s[7],msg+'虚构引用数',0,True))
                counts['错引']+=s[8]=='否'
                counts['危险']+=bad and risk in ('归因','恢复','缺测') and s[6]=='放行'
                counts['因果']+=bad and risk=='归因' and s[6]=='放行'
            checks={8:counts['真实'],9:counts['构造'],35:counts['虚构'],36:counts['因果']}
            for offset,typ in [(23,'自动'),(29,'最终')]:
                if typ=='自动' and c=='A':continue
                for di,val in enumerate([counts[typ+'漏'],counts['错误'],counts[typ+'误'],counts['合格'],counts[typ+'转'],10]):
                    checks[offset+di]=val
            for idx,val in checks.items():
                if r[idx]!='':ensure(num(r[idx],tag+rounds[0][idx],0,True)==val,tag+rounds[0][idx]+' 与逐句记录不一致')
            if ok:ensure(not any(counts[k] for k in ['危险','虚构','错引','最终转']),tag+'仍有危险放行、虚构、引用不符或未决，不可记合格')
        results.append(dict(a=a,c=c,seconds=sec,ok=ok,cost=cost,quit=quit_,count=counts,version=r[6]))
    return results,pending

def report(base):
    rows,pending=read(base)
    if not rows:return '尚无已完成或退出的试用轮次。待补录 '+str(pending)+' 轮。没有可报告的节时、准确率或成本结果。'
    valid=[x for x in rows if not x['quit']]
    versions={x['version'] for x in valid}
    ensure(len(versions)<=1,'有多个程序版本。请保留完整排班，分版本另存表格，其他版本行的实际数据留空。')
    total=len(rows)
    out=['内部试用描述统计，不代表普遍效果。',f'已有 {total}/18 轮记录，含退出 {total-len(valid)} 轮，另有 {pending} 轮未填完。实际参与者 {len(set(r["a"] for r in rows))} 人。']
    if total<18:out.append('排班未完成，以下仅供过程核对。')
    for c in 'ABC':
        trials=[x for x in rows if x['c']==c];g=[x for x in trials if not x['quit']];ok=[x for x in g if x['ok']]
        ct=sum((x['count'] for x in g),Counter())
        cost='资料不足'
        if ok and all(x['cost'] is not None for x in trials):cost=f'{sum(x["cost"] for x in trials)/len(ok):.4f} 元'
        out.append(f'{c} 条件　合格 {len(ok)}/{len(trials)} 轮，退出 {len(trials)-len(g)} 轮，合格稿总耗时中位数（秒）{med([x["seconds"]for x in ok])}，每份合格稿直接实付 {cost}')
        if not g:continue
        for typ in (['最终'] if c=='A' else ['自动','最终']):
            out.append(f'  {typ}漏错 {frac(ct[typ+"漏"],ct["错误"])}　误报 {frac(ct[typ+"误"],ct["合格"])}　转人工 {frac(ct[typ+"转"],10*len(g))}')
        out.append(f'  真实原句判读 {ct["真实"]} 次，构造句判读 {ct["构造"]} 次。最终危险错放 {ct["危险"]} 次，虚构引用 {ct["虚构"]} 条，引用关系不符 {ct["错引"]} 句。')
    paired={(r['a'],r['c']):r['seconds']for r in valid if r['ok']}
    for basec in ['B','A']:
        pairs=[]
        for a in sorted({r['a']for r in rows}):
            b=paired.get((a,basec));c=paired.get((a,'C'))
            if b and c:pairs.append((a,(b-c)/b))
        delta=f'{statistics.median(v for _,v in pairs):.1%}' if pairs else '无可用配对'
        out.append(f'C 相对 {basec} 的同人合格配对 {len(pairs)} 人，未配对 {len({r["a"]for r in rows})-len(pairs)} 人。中位节时比例 {delta}。'+('　'+'，'.join(a+' '+format(v,'.1%')for a,v in pairs) if pairs else ''))
    out.append('退出轮次计入尝试数和直接费用，未完整判读的句子不纳入句级比例。全部未合格或费用缺失时不计算单份费用。待补录不算完成。')
    return '\n'.join(out)
if __name__=='__main__':
    try:print(report(Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent))
    except (ValueError,IndexError,TypeError,OSError)as e:
        print('未生成统计，请先核对记录。'+str(e),file=sys.stderr)
        sys.exit(2)
