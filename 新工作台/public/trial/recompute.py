"""石鼓南侧固定九格复算。Python 3.9+ 标准库，直接指定网站导出的待审稿 ZIP 或使用同目录的最小 JSON 样本。
只读逐格观测，独立重算九格，不调用产品分类函数。采用包内质控标记与同季参照序列。
不重新获取卫星数据，不验证其上游真值，不用于其他事件或再旱、覆盖变化等截尾情形。
"""
from pathlib import Path
from zipfile import ZipFile
from statistics import median
import sys,json,collections

def require(cond, why):
    if not cond:
        raise ValueError(why)

def same(a,b):
    return a==b if a is None or b is None else abs(a-b)<1e-7

def first_pair(s, predicate):
    return next((i+1 for i in range(1,len(s)) if all(t is not None and predicate(t) for t in s[i-1:i+1])),None)

def compute(file):
    if file.suffix.lower()=='.json':
        minimal=json.loads(file.read_text('utf-8-sig'))
        evidence,records,calc=minimal["evidence"],minimal["records"],minimal["calc"]
    else:
        with ZipFile(file) as z:
            obj=lambda k: json.loads(z.read(k))
            evidence=obj("meeting.json")["evidence"]
            records=obj("逐格原始观测.json")
            calc=obj("复算.json")
    rid="14bd85748b407ac0b91c13b462f01f43"
    require(evidence['runId']==calc['runId']==rid,"本脚本仅复算指定的石鼓南侧场景")
    spec=evidence["spec"]
    require(all(spec[k]==v for k,v in dict(drop=0.03,tolerance=0.02,qa="standard",index="NDVI",lag=0).items()),"判据变化")
    locked={r["id"]:r for r in calc["cells"]}
    require(len(locked)==9==len(records) and set(locked)=={r["id"] for r in records},"九格范围不符")
    out=[]; steps=collections.Counter(); gaps=collections.Counter()
    for r in records:
        ident=r["id"]; phases={"event":[],"after":[]}
        for o in r["observations"]:
            if o["phase"] not in phases: continue
            ref=[n for n in o["reference"] if n is not None]
            good=[k["ndvi"]/10000 for k in o["children"] if not k["reasons"]]
            require(len(good)==o["valid"] and len(good) in (0,4),ident+" 质控有变化")
            value=median(good) if good else None
            base=median(ref) if len(ref)>=4 else None
            delta=round(value-base,8) if base is not None and value is not None else None
            for new,old in [(value,"value"),(base,"baseline"),(delta,"delta")]:
                require(same(new,o[old]),ident+" "+o["start"]+" "+old+" 不一致")
            phases[o["phase"]].append(delta)
            if o["phase"]=="after":
                require(len(phases['after'])==o["step"],"随访顺序变化")
                if delta is None: gaps[o["step"]]+=1
        a,b=phases["event"],phases["after"]
        require(len(a)==5 and sum(n is not None for n in a)>=3 and len(b)==8,"窗口不符")
        decline=first_pair(a,lambda x:x<=-spec["drop"])
        step=first_pair(b,lambda x:x>=-spec["tolerance"])
        require(decline is not None,ident+" 不满足持续下降")
        status="confirmed" if step else ("unknown" if None in b else "censored")
        require(step==locked[ident]["confirm"] and status==locked[ident]["status"],ident+" 结论不一致")
        if step: steps[step]+=1
        dips=[i for i,d in enumerate(b,1) if step and i>step and d is not None and d<-spec["tolerance"]]
        out.append(dict(cell=ident,event=a,after=b,first=step,postBelow=dips,status=status))
    return dict(runId=rid,firstByStep=dict(steps),first=sum(steps.values()),uncertain=sum(r["status"]=="unknown" for r in out),
        missingByStep=dict(gaps),allMissing=sum(gaps.values()),missingUncertain=sum(r["after"].count(None) for r in out if r["status"]=="unknown"),
        dippedAfter=[r["cell"] for r in out if r["postBelow"]],rows=out)

if __name__=="__main__":
    file=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).with_name("九格复算输入.json")
    data=compute(file)
    print(json.dumps({k:v for k,v in data.items() if k!="rows"},ensure_ascii=False,indent=2))
    if len(sys.argv)>2: Path(sys.argv[2]).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
