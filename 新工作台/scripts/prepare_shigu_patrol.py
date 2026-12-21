"""Rebuild the fixed Shi Gu case from local MODIS and small Earth Search COG windows.

python scripts/prepare_shigu_patrol.py --cache <external scratch directory> --fetch
Repeat without --fetch for offline reproduction. Requires numpy, requests, Pillow,
rasterio, shapely 2 and geopandas. The browser never queries Earth Search.
"""
from pathlib import Path
import argparse, gzip, hashlib, json, re, tempfile
from PIL import Image
from shapely.geometry import Polygon
import shapely
import geopandas as gpd
import requests
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.transform import from_origin
from rasterio.windows import from_bounds

APP = Path(__file__).resolve().parents[1]
OUT = APP / 'src/patrol'
CACHE: Path
FETCH = False
SOURCE = APP / 'data/recovery/shigu.json.gz'
SHA = '5941ae28ba4910cd7b0a8cf1965edf956a0661a309f512156db91c86ef06293b'
assert hashlib.sha256(SOURCE.read_bytes()).hexdigest() == SHA
DATA = json.loads(gzip.decompress(SOURCE.read_bytes()))
IDS = [r[2] for r in DATA['validation'] if r[0]=='2021-11' and r[1]=='2022-01' and r[6]]
CELLS = {c['id']:c for c in DATA['cells'] if c['id'] in IDS}
assert len(CELLS)==9 and DATA['provenance']['site']['utm']==32647
EXT = (596000,2964200,599000,2967400)
W, H = (EXT[2]-EXT[0])//20,(EXT[3]-EXT[1])//20
TRANSFORM = from_origin(EXT[0],EXT[3],20,20)
def mask(xy):
    return geometry_mask([{'type':'Polygon','coordinates':[xy+[xy[0]]]}],(H,W),TRANSFORM,invert=True)
MASKS = {cid:mask(c['xy']) for cid,c in CELLS.items()}
assert np.max(sum(m.astype(int) for m in MASKS.values()))==1
assert all(510<int(m.sum())<570 for m in MASKS.values())
STAC = 'https://earth-search.aws.element84.com/v1/search'
BASE = {'sentinel-2-l2a':'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/',
        'sentinel-2-c1-l2a':'https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/'}
BANDS = {'scl':'SCL','red':'B04','nir':'B08','green':'B03','blue':'B02',}
WINDOWS = {4:('2022-03-22','2022-04-06'),6:('2022-04-23','2022-05-08'),
           7:('2022-05-09','2022-05-24'),8:('2022-05-25','2022-06-09')}
def search(year):
    name='sentinel-2-c1-l2a' if year>=2024 else 'sentinel-2-l2a'
    path=CACHE/f'{name}-{year}.json'
    if not path.exists():
        if not FETCH: raise FileNotFoundError(path)
        q={'collections':name,'bbox':'99.971,26.799,99.991,26.822',
           'datetime':f'{year}-03-22T00:00:00Z/{year}-06-09T23:59:59Z','limit':100}
        r=requests.get(STAC,params=q,timeout=30)
        r.raise_for_status()
        path.write_bytes(r.content)
    d=json.loads(path.read_bytes())
    assert d['numberMatched']==d['numberReturned']==len(d['features'])>0
    assert all(f['collection']==name and f['properties']['proj:epsg']==32647 for f in d['features'])
    return sorted(d['features'],key=lambda f:f['id'])
def date(f):
    return f['properties']['datetime'][:10]
def step(f):
    return next((s for s,(a,b) in WINDOWS.items() if a<=date(f)<=b),None)
def block(url,offset,length,etag=None):
    data=bytearray()
    for trial in range(4):
        headers={'Range':f'bytes={offset+len(data)}-{offset+length-1}','Accept-Encoding':'identity'}
        if etag:headers['If-Match']=etag
        try:
            with requests.get(url,headers=headers,timeout=35,stream=True,allow_redirects=False) as r:
                r.raise_for_status()
                assert r.status_code==206 and r.headers['Content-Range'].startswith(headers['Range'].replace('=',' ')+'/'),(url,r.status_code,r.headers.get('Content-Range'))
                assert int(r.headers['Content-Length'])==length-len(data)
                if etag:assert etag==r.headers['ETag']
                etag=r.headers['ETag']
                for part in r.iter_content(8192):
                    data.extend(part)
            assert len(data)==length
            return bytes(data),etag
        except requests.RequestException as e:
            if trial==3:raise
            print('Resuming',url.split('/')[-2:],len(data),type(e).__name__,flush=True)
def band(f,key):
    scene=f['id']
    assert re.fullmatch(r'S2[ABC]_T?47RNK_[0-9]{8}(?:T[0-9]{6}|_[0-9])_L2A',scene)
    asset=f['assets'][key]
    url=BASE[f['collection']]+f"47/R/NK/{date(f)[:4]}/{int(date(f)[5:7])}/{scene}/{BANDS[key]}.tif"
    assert url==asset['href'],(url,asset['href'])
    pixel=asset['proj:transform'][0]
    assert pixel in (10,20)
    output=CACHE/(scene+'-'+key+'.npy')
    record=output.with_suffix('.json')
    if output.is_file() and record.is_file():
        meta=json.loads(record.read_text())
        if (meta['url']==url and meta['extent']==list(EXT) and meta['crs']==32647 and meta['step']==pixel
            and meta['sha']==hashlib.sha256(output.read_bytes()).hexdigest()):
            return np.load(output,allow_pickle=False)
    if not FETCH: raise FileNotFoundError(output)
    head,etag=block(url,0,65536)
    assert head[:4]==b'II*\x00'
    with rasterio.io.MemoryFile(head) as mem,mem.open(driver='GTiff') as src:
        assert src.crs.to_epsg()==32647 and src.count==1 and src.dtypes[0] in ['uint8','uint16']
        assert list(src.transform)[:6]==asset['proj:transform'][:6] and list(src.shape)==asset['proj:shape']
        win=from_bounds(*EXT,src.transform).round_offsets().round_lengths()
        by,bx=src.block_shapes[0]
        x,y=int(win.col_off//bx),int(win.row_off//by)
        assert win.col_off+win.width<=(x+1)*bx and win.row_off+win.height<=(y+1)*by
        off,size=(int(src.get_tag_item(f'BLOCK_{k}_{x}_{y}','TIFF',bidx=1)) for k in ('OFFSET','SIZE'))
    assert 65536<off<450_000_000 and 0<size<5_000_000
    piece,_=block(url,off,size,etag)
    # Materialize only the verified ranges. Never open arbitrary remote GDAL paths.
    with tempfile.TemporaryDirectory() as temp:
        p=Path(temp)/'a.tif'
        with p.open('wb') as dst:
            dst.write(head)
            dst.seek(off)
            dst.write(piece)
        with rasterio.open(p,driver='GTiff') as src:
            arr=src.read(1,window=win)
    assert arr.shape==(H*20//pixel,W*20//pixel)
    if key=='scl':assert 0<=arr.min()<=arr.max()<=11
    np.save(output,arr,allow_pickle=False)
    meta=dict(url=url,etag=etag,offset=off,size=size,extent=EXT,crs=32647,step=pixel,
        sha=hashlib.sha256(output.read_bytes()).hexdigest(),blockSHA=hashlib.sha256(piece).hexdigest())
    record.write_text(json.dumps(meta,indent=2))
    return arr


# Selected single overpasses, not monthly averages. Each is near the end of
# March. Retain the exact revision when an archive contains reprocessings.
DATES = ['S2B_47RNK_20190329_1_L2A','S2B_47RNK_20210328_0_L2A',
         'S2A_47RNK_20220328_0_L2A','S2B_T47RNK_20250327T040512_L2A']
YEARS = (2019,2021,2022,2025)

def check_geometry():
    ll = gpd.GeoSeries([Polygon(c['polygon']) for c in CELLS.values()],crs=4326)
    xy = gpd.GeoSeries([Polygon(c['xy']) for c in CELLS.values()],crs=32647)
    assert ll.is_valid.all() and xy.is_valid.all() and not xy.is_empty.any()
    assert ll.to_crs(32647).hausdorff_distance(xy).max()<.02
    assert abs(xy.area.sum()-xy.union_all().area)<.01
    yy,xx=np.indices((H,W))
    for poly,m in zip(xy,MASKS.values()):
        assert np.array_equal(m,shapely.contains_xy(poly,EXT[0]+10+20*xx,EXT[3]-10-20*yy))

def reflectance(f, key):
    # Pre-Collection-1 COGs with the item-level flag already have the BOA
    # offset applied. Do not subtract 1000 twice. Never infer from brightness.
    b=f['assets'][key]['raster:bands'][0]
    applied=f['properties'].get('earthsearch:boa_offset_applied')
    assert b['scale']==.0001 and b['offset'] in (-.1,0) and b['nodata']==0
    assert (applied is True or b['offset']==0 or f['collection']=='sentinel-2-c1-l2a')
    raw=band(f,key)
    return np.where(raw>0,raw*b['scale']+(0 if applied else b['offset']),np.nan)

def indices(f):
    def mean20(key):
        return reflectance(f,key).reshape(H,2,W,2).mean(axis=(1,3))
    r,n=mean20('red'),mean20('nir')
    good=np.isin(band(f,'scl'),[4,5]) & (r>=0) & (n>=0) & (n+r>1e-6)
    return np.divide(n-r,n+r,out=np.full_like(r,np.nan),where=good)

def preview(f):
    rgb=np.stack([reflectance(f,k) for k in ('red','green','blue')],axis=2)
    # Fixed display stretch for every date. Statistics use the native values.
    pixels=np.rint(255*np.clip(np.nan_to_num(rgb)/.30,0,1)**.68).astype('uint8')
    path=OUT/(date(f)+'.webp')
    Image.fromarray(pixels).save(path,quality=93,method=6)
    assert Image.open(path).size==(W*2,H*2)

def scene_meta(f,keys):
    files={}
    for key in keys:
        meta=json.loads((CACHE/(f['id']+'-'+key+'.json')).read_text())
        files[key]=[meta['offset'],meta['size'],meta['blockSHA']]
    return dict(id=f['id'],date=date(f),collection=f['collection'],
        applied=f['properties'].get('earthsearch:boa_offset_applied'),
        offset=f['assets']['red']['raster:bands'][0]['offset'],blocks=files)

def early_season():
    # Compare exactly the first five composite slots of every post-baseline
    # year. Mirror standard MOD13Q1 NDVI quality rules and check against the
    # workbench's independent seriesFor implementation in verify_patrol.mjs.
    series=[]
    for cid in ('R16C10','R16C11'):
        def level(year,slot):
            rows=CELLS[cid]['raw'][(year-DATA['window']['from'])*23+slot]
            valid=[child[1] for child in rows if not (child[5] & (8191 & ~1024))]
            assert len(valid)>=3
            return float(np.median(valid))/10000
        baseline=[]
        for slot in range(5):
            vals=[]
            for year in range(2016,2021):
                rows=CELLS[cid]['raw'][(year-DATA['window']['from'])*23+slot]
                if sum(not (child[5] & (8191 & ~1024)) for child in rows)>=3:
                    vals.append(level(year,slot))
            assert len(vals)>=4
            baseline.append(float(np.median(vals)))
        for yr in range(2021,2026):
            delta=[round(level(yr,i)-base,6) for i,base in enumerate(baseline)]
            periods=DATA['periods'][(yr-DATA['window']['from'])*23:][:5]
            series.append(dict(grid=cid,year=yr,delta=delta,median=round(float(np.median(delta)),6),
                start=periods[0]['start'],end=periods[-1]['end']))
    return series

def main():
    check_geometry()
    OUT.mkdir(parents=True,exist_ok=True)
    catalogs={year:search(year) for year in YEARS}
    shots=[next(f for f in catalogs[y] if f['id']==id_) for y,id_ in zip(YEARS,DATES)]
    rows=sorted([f for f in catalogs[2022] if step(f)],key=lambda f:(date(f),f['id']))
    assert len(rows)==12 and len(set(date(f) for f in rows))==11
    gaps=[v[2] for v in DATA['validation'] if v[0]=='2021-11' and v[8]=='unknown']
    assert len(gaps)==4
    cover=[]
    for f in rows:
        scl=band(f,'scl')
        counts={k:int(np.isin(scl[MASKS[k]],[4,5]).sum()) for k in gaps}
        cover.append(dict(step=step(f),id=f['id'],date=date(f),counts=counts))
    for f in shots: preview(f)
    stack=np.array([indices(f) for f in shots])
    common=np.isfinite(stack).all(axis=0)
    pre=np.isfinite(stack[:2]).all(axis=0)
    anchor=CELLS['R16C10']
    grid_north=EXT[3]-(np.indices((H,W))[0]+.5)*20
    def sector(mask):
        hits=mask&common
        vals=stack[:,hits]
        return dict(total=int(mask.sum()),valid=int(hits.sum()),
            medians=np.median(vals,axis=1).round(6).tolist(),
            low=(vals<=.30).sum(axis=1).tolist())
    north=grid_north>=anchor['north']
    target=MASKS['R16C10']
    groups=[sector(target&north),sector(target&~north),sector(MASKS['R16C11'])]
    assert [x['valid'] for x in groups]==[170,276,485]
    focus=target|MASKS['R16C11']
    pixel_marks=dict(
        missing=np.flatnonzero(focus&~common).tolist(),
        low=[np.flatnonzero(focus&common&(v<=.30)).tolist() for v in stack])
    fixed=pre&target&north
    prepairs=dict(valid=int(fixed.sum()),low=(stack[:2,fixed]<=.30).sum(axis=1).tolist())
    splits=[]
    for offset in (-20,0,20):
        m=(grid_north>=anchor['north']+offset)&target
        splits.append(dict(offset=offset,north=sector(m),south=sector(target&~m)))
    # Scene classifications and indices describe the observed land surface,
    # never the forest fraction, a disturbance class or a completed inspection.
    gauge=next(g for g in DATA['gauges'] if g['id']==20)
    rain=gauge['p']
    rolling=[sum(rain[i-2:i+1]) if i>=2 else None for i in range(len(rain))]
    months=[]
    for yr,month in [(2021,11),(2021,12),(2022,1),(2022,2)]:
        i=(yr-DATA['window']['from'])*12+month-1
        refs=[v for j,v in enumerate(rolling) if j!=i and j%12==i%12 and v is not None]
        months.append(dict(month=f'{yr}-{month:02d}',p3=round(rolling[i],6),
            p20=round(float(np.quantile(refs,.2)),6),n=len(refs)))
    details={f['id']:scene_meta(f,['scl']) for f in rows}
    for f in shots:details[f['id']]=scene_meta(f,BANDS)
    report=dict(version=SHA,dates=list(map(date,shots)),extent=EXT,scenes=DATES,grid=IDS,gaps=gaps,
        areaPixels={k:int(MASKS[k].sum()) for k in gaps},windows=WINDOWS,coverage=cover,
        sectors=groups,pre=prepairs,splits=splits,pixels=pixel_marks,months=months,early=early_season(),
        rings={k:c['polygon']+[c['polygon'][0]] for k,c in CELLS.items()},
        queries={y:len(fs) for y,fs in catalogs.items()},archive=list(details.values()))
    path=OUT/'observations.json'
    path.write_text(json.dumps(report,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n',encoding='utf-8')
    print('grid, windows, entries, scenes:',len(IDS),len(WINDOWS),len(rows),len(shots))
    print(groups,prepairs)

if __name__=='__main__':
    if not __debug__:raise RuntimeError('Verification requires assertions enabled')
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cache',required=True,type=Path)
    cli.add_argument('--fetch',action='store_true')
    args=cli.parse_args()
    CACHE=args.cache.resolve()
    FETCH=args.fetch
    if FETCH:CACHE.mkdir(parents=True,exist_ok=True)
    main()
