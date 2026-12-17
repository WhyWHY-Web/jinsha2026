"""Download validated public subsets outside the app, based on 取数.py and 十年降水.py."""
import argparse, gzip, json, struct, time, shutil
from pathlib import Path
import requests
from recovery_grid import SITES, FIRST, LAST, APP, REFERENCE, REFERENCE_SLICE, rain_urls, sha

def fetch_elevation(area,here):
    """Use the same Terrarium source and XYZ geometry as the three packaged areas."""
    if here.resolve().is_relative_to(APP):
        raise ValueError('外部高程缓存应放在产品目录之外。')
    import sys
    sys.path.insert(0,str(APP/'tools'))
    from prepare_nearby import mosaic
    here.mkdir(exist_ok=True,parents=True)
    name=here/'elevation.json'
    if name.exists():return
    product=mosaic(dict(SITES[area],id=area),'elevation',12,3,output=here)
    name.write_text(json.dumps(product),encoding='utf8')
    print(area,'Mapzen Terrarium',product['sha256'],flush=True)


def reuse_cache(area,old,here,screen):
    """Keep the validated reference-period files byte-for-byte. Never edit the archive."""
    if here.resolve()==old.resolve() or here.resolve().is_relative_to(APP):
        raise ValueError('新增观测须另放产品外的独立目录')
    here.mkdir(exist_ok=True,parents=True)
    files=['雨量.dap']
    if (old/'elevation.json').is_file():
        files+=['elevation.json',area+'-elevation.png']
    for product in (['MCD12Q1'] if screen else ['MCD12Q1','MOD13Q1']):
        files.extend([product+'-bands.json','check-'+product+'.json'])
        dates=json.loads((old/(product+'-dates.json')).read_bytes())['dates']
        days=sorted(d['modis_date'] for d in dates)
        assert days[0]==f'A{REFERENCE}001' and days[-1].startswith(f'A{LAST}')
        for i in range(0,len(days),10):
            part=days[i:i+10]
            files.append(f'{product}_{part[0]}_{part[-1]}.json.gz')
    for name in files:
        if not (here/name).exists():shutil.copy2(old/name,here/name)
        if sha(old/name)!=sha(here/name):raise ValueError('缓存版本冲突 '+name)


def fetch(area,here,screen=False):
    site=SITES[area]
    if here.resolve().is_relative_to(APP):
        raise ValueError('请把原始下载放在产品目录之外。')
    here.mkdir(exist_ok=True,parents=True)
    center=dict(latitude='%.2f'%site['lat'],longitude='%.2f'%site['lon'])
    session=requests.Session()
    base='https://modis.ornl.gov/rst/api/v1/'
    total=0

    def request(name,url,params,decode):
        nonlocal total
        f=here/name
        if f.is_file():
            return decode(gzip.decompress(f.read_bytes()) if f.suffix=='.gz' else f.read_bytes())
        for attempt in range(4):
            try:
                if total>=100:raise RuntimeError('Request limit reached')
                if total:time.sleep(1.25)
                total+=1
                response=session.get(url,params=params,timeout=(15,110),
                    headers={'Accept':'application/json'} if url.startswith(base) else {})
                response.raise_for_status()
                raw=response.content
                data=decode(raw)
                if name.endswith('-dates.json'):raw=json.dumps(data).encode()
                temp=f.with_suffix(f.suffix+'.part')
                temp.write_bytes(gzip.compress(raw,mtime=0) if f.suffix=='.gz' else raw)
                temp.replace(f)
                print(area,name,len(raw),flush=True)
                return data
            except (requests.RequestException,ValueError,KeyError,AssertionError,struct.error) as error:
                print(name,str(error)[:130],flush=True)
                if attempt==3:raise
                time.sleep(5*(attempt+1))

    if not screen:
        for name,first,count,url in rain_urls(site):
            def rain(raw):
                header,marker,values=raw.partition(b'\nData:\n')
                assert marker and f'T = {count}]'.encode() in header and struct.unpack_from('>II',values)==(count*36,)*2
            request(name,url,{},rain)

    def index(raw):
        return {'dates':[r for r in json.loads(raw)['dates'] if FIRST<=int(r['calendar_date'][:4])<=LAST]}

    for product,freq in [('MCD12Q1',1),('MOD13Q1',23)]:
        if screen and product=='MOD13Q1':break
        grid=request(product+'-dates.json',base+product+'/dates',center,index)
        bands=request(product+'-bands.json',base+product+'/bands',{},json.loads)['bands']
        days=sorted(row['modis_date'] for row in grid['dates'])
        assert len(days)==len(set(days))==(LAST-FIRST+1)*freq
        def validate(raw):
            data=json.loads(raw)
            assert all(float(data[k])==float(center[k]) for k in center)
            pairs=[(x['band'],x['modis_date']) for x in data['subset']]
            assert len(pairs)==len(set(pairs)) and set(pairs)=={(b['band'],t) for b in bands for t in dates}
            assert all(len(x['data'])==int(data['ncols'])*int(data['nrows']) for x in data['subset'])
            return data
        # Keep prior batches aligned so that an extra year never triggers a new
        # request for an existing observation, even with 23 MOD13Q1 dates/year.
        split=(REFERENCE-FIRST)*freq
        for dates in [d[i:i+10] for d in (days[:split],days[split:]) for i in range(0,len(d),10)]:
            params={**center,'startDate':dates[0],'endDate':dates[-1],'kmAboveBelow':5,'kmLeftRight':5}
            request(f'{product}_{dates[0]}_{dates[-1]}.json.gz',base+product+'/subset',params,validate)
        off=(.024,.014) if freq==23 else (-.026,-.028)
        params=dict(latitude=round(site['lat']+off[0],3),longitude=round(site['lon']+off[1],3),
                    startDate='A2023001',endDate='A2023001',kmAboveBelow=0,kmLeftRight=0)
        point=request('check-'+product+'.json',base+product+'/subset',params,json.loads)
        assert int(point['nrows'])==int(point['ncols'])==1
    if screen:
        from recovery_grid import load,validate_orientation
        grid,years,lc,_=load('MCD12Q1',here)
        validate_orientation(here,'MCD12Q1',grid,years,lc)
        forest=(lc['LC_Type1']>=1)&(lc['LC_Type1']<=5)&(lc['QC']==0)&(lc['LW']==2)
        print(area,'baseline forest',int(forest[REFERENCE_SLICE].all(0).sum()),'of',int(forest[0].size),flush=True)
    print('Complete. Calls:',total)

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--area',choices=SITES,required=True)
    args.add_argument('--source',type=Path,required=True)
    args.add_argument('--screen',action='store_true',help='只核对土地覆盖和单点，不下载植被响应与降水')
    args.add_argument('--reuse',type=Path,help='从指定的旧目录复用已有 2016—2025 年文件，另存到 --source 并仅补缺年')
    args.add_argument('--elevation',action='store_true',help='仅取样区高程，用于没有随包 DEM 的样区')
    options=args.parse_args()
    if options.elevation:fetch_elevation(options.area,options.source)
    else:
        if options.reuse:reuse_cache(options.area,options.reuse,options.source,options.screen)
        fetch(options.area,options.source,options.screen)
