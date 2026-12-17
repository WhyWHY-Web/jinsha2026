"""Georeferencing and input verification adapted from the project's 林格核对.py."""
import argparse, base64, re, csv
from pathlib import Path
import json,hashlib,gzip,struct
from datetime import date, timedelta, datetime, timezone
from statistics import median, multimode
from collections import Counter, defaultdict

APP=Path(__file__).resolve().parents[1]
WINDOW=json.loads(re.search(r"export const studyWindow = (\{.*?\}) as const",
                            (APP/'server/study-window.ts').read_text('utf8'))[1])
FIRST, LAST, BASE=WINDOW['from'],WINDOW['to'],WINDOW['baselineEnd']
REFERENCE=WINDOW['baselineFrom']
REFERENCE_SLICE=slice(REFERENCE-FIRST,BASE-FIRST+1)
SITES={
    'shigu': dict(name='石鼓南侧',lon=100.,lat=26.84,utm=32647, dem='shigu'),
    'xiluodu': dict(name='溪洛渡东侧',lon=103.71,lat=28.23,utm=32648, dem='xiluodu'),
    # Additional centers fixed from the station register before viewing outcomes.
    'muli': dict(name='木里样区',lon=101.28,lat=27.93,utm=32647,dem='muli'),
    'benzilan': dict(name='奔子栏样区',lon=99.30,lat=28.24,utm=32647,dem='benzilan'),
    'yanyuan': dict(name='盐源样区',lon=101.51,lat=27.42,utm=32647,dem='yanyuan'),
    'gangtuo': dict(name='岗拖南侧',lon=98.61,lat=31.73,utm=32647, dem='gangtuo'),
}
import numpy as np
import pandas as pd
from scipy.spatial import cKDTree
from pyproj import Transformer
from PIL import Image
from rasterio.warp import reproject,calculate_default_transform,Resampling
from rasterio.transform import from_bounds
from scipy.ndimage import correlate
SINU='+proj=sinu +R=6371007.181 +units=m +no_defs'
WGS='EPSG:4326'

def trans(a,b):return Transformer.from_crs(a,b,always_xy=True).transform
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def get(f):
    raw=f.read_bytes()
    return json.loads(gzip.decompress(raw) if f.suffix=='.gz' else raw)
def load(product,base):
    """按波段、日期重建 (日期,行,列) 数组。拒绝重复日期、格网错位。"""
    arr={}; geom=None; n=0
    for f in sorted(base.glob(product+'_A*.json.gz')):
        d=get(f)
        grid=(int(d['nrows']),int(d['ncols']),float(d['xllcorner']),float(d['yllcorner']),float(d['cellsize']))
        assert geom is None or geom==grid
        geom=grid
        for v in d['subset']:
            day=datetime.strptime(v['modis_date'],'A%Y%j').date()
            if day.isoformat()!=v['calendar_date'] or not FIRST<=day.year<=LAST:
                raise ValueError('Unexpected date in '+f.name)
            if len(v['data'])!=grid[0]*grid[1] or any(not isinstance(x,int) for x in v['data']):
                raise ValueError('Non-integer band or invalid dimensions in '+f.name)
            name=v['band'].removeprefix('250m_16_days_')
            key=v['modis_date']
            assert key not in arr.setdefault(name,{}),key
            arr[name][key]=np.array(v['data'],dtype=np.int32).reshape(grid[:2])
            n+=1
    keys=sorted(next(iter(arr.values())))
    assert all(sorted(data)==keys for data in arr.values())
    mats={k:np.stack([a[j] for j in keys]) for k,a in arr.items()}
    return geom,keys,mats,n
def validate_orientation(base,product,geom,keys,mats):
    # 对照独立请求的 1×1 像元。由投影角点反算其行列，按全部波段核对。
    small=get(base/('check-'+product+'.json'))
    nr,nc,x0,y0,step=geom
    col=round((float(small['xllcorner'])-x0)/step)
    row=nr-1-round((float(small['yllcorner'])-y0)/step)
    for v in small['subset']:
        band=v['band'].removeprefix('250m_16_days_')
        assert 0<=row<nr and 0<=col<nc
        assert mats[band][keys.index(v['modis_date']),row,col]==v['data'][0],(product,row,col,band)
    return dict(row0=row,col0=col,bands=len(small['subset']))
def coord(grid,dx=.5,dy=.5):
    nr,nc,x0,y0,step=grid
    y,x=np.indices((nr,nc))
    return x0+(x+dx)*step,y0+(nr-y-dy)*step
def map_to_grid(grid,x,y):
    nr,nc,x0,y0,step=grid
    i=np.floor((x-x0)/step).astype(int)
    j=nr-1-np.floor((y-y0)/step).astype(int)
    return np.where((i>=0)&(j>=0)&(i<nc)&(j<nr),j*nc+i,-1)
def terrain(app,grid,site,src):
    UTM='EPSG:'+str(site['utm'])
    home=app/'public/nearby/v1'
    dem=next((v['elevation'] for v in get(home/'manifest.json')['packages'] if v['elevation']['file']==site['dem']+'-elevation.png'),None)
    if dem is None:
        home=src
        dem=get(src/'elevation.json')
    assert dem['file']==site['dem']+'-elevation.png' and dem['zoom']==12
    assert len(dem['sources'])==dem['count']**2
    shape=256*dem['count']
    fn=home/dem['file']
    assert sha(fn)==dem['sha256']
    z=np.asarray(Image.open(fn),dtype='float64')
    assert z.shape[:2]==(shape,shape)
    if z.shape[-1]==4:assert (z[:,:,3]==255).all()
    alt=z[:,:,0]*256+z[:,:,1]+z[:,:,2]/256-32768
    assert alt.min()>0 and alt.max()<8000
    # Terrarium 原生 Web Mercator。先转换到对应 UTM 分区 等距格网，再用 3×3 Horn 差分。
    x,y=trans(WGS,3857)(dem['bounds'][::2],dem['bounds'][1::2])
    bounds=x[0],y[0],x[1],y[1]
    t,w,h=calculate_default_transform('EPSG:3857',UTM,shape,shape,*bounds,resolution=35)
    a=np.full((h,w),np.nan)
    reproject(alt,a,src_transform=from_bounds(*bounds,shape,shape),src_crs='EPSG:3857',dst_transform=t,dst_crs=UTM,dst_nodata=np.nan,resampling=Resampling.bilinear)
    kernel=np.outer([1,2,1],[-1,0,1])/280
    east=correlate(a,kernel,mode='constant',cval=np.nan)
    south=correlate(a,kernel.T,mode='constant',cval=np.nan)
    angle=np.arctan2(-east,south) # 下坡方向，自格网北顺时针
    slope=np.degrees(np.arctan(np.hypot(east,south)))

    j,i=np.indices(a.shape)
    u,v=t*(i+.5,j+.5)
    g=map_to_grid(grid,*trans(UTM,SINU)(u,v))
    table=pd.DataFrame(dict(idx=g.flatten(),z=a.flatten(),slope=slope.flatten(),aspect=angle.flatten())).dropna()
    by=table[table.idx>=0].groupby('idx')
    df=by[['z','slope']].median()
    df['n_dem']=by.size()
    nonflat=table[(table.idx>=0)&(table.slope>=5)].copy()
    nonflat['sinA']=np.sin(nonflat.aspect)
    nonflat['cosA']=np.cos(nonflat.aspect)
    d=nonflat.groupby('idx')[['sinA','cosA']].mean()
    df['dirR']=np.hypot(d.sinA,d.cosA)
    df['aspect']=(np.degrees(np.arctan2(d.sinA,d.cosA))+360)%360
    df['face']=np.select([df.slope<5,df.dirR.isna()|(df.dirR<.5),d.cosA.reindex(df.index)/df.dirR>=.5,d.cosA.reindex(df.index)/df.dirR<=-.5],['缓坡','混合','偏北','偏南'],default='东西')
    # The display grid is an analytic hillshade from the verified Terrarium DEM.
    light=(.74+.47*east-.48*south)/np.sqrt(1+east**2+south**2)
    shade=np.clip(np.nan_to_num(light,nan=.65)*200+35,0,255).astype('uint8')
    background=dict(width=w,height=h,west=t.c,north=t.f,step=t.a,
                    shade=base64.b64encode(shade.tobytes()).decode('ascii'))
    return df,dem,background

def local_file(app,name):
    d=app/'data'/name
    info=get(d/'manifest.json'); p=d/info['file']
    assert sha(p)==info.get('sha256',info.get('csvGzipSha256'))
    frame=pd.read_csv(p)
    assert len(frame)==info['rows']
    return frame,sha(p)
def soil(app,df,site):
    UTM='EPSG:'+str(site['utm'])
    soil,h=local_file(app,'scientific')
    x=soil[(abs(soil.longitude-site['lon'])<.15)&(soil.latitude>site['lat']-.14)&(soil.latitude<site['lat']+.17)].copy()
    tab=x.pivot(index=['longitude','latitude'],columns='depth',values='clay_pct')[['0-5cm','5-15cm','15-30cm']].dropna()
    tab['clay']=tab.to_numpy()@np.array([5,10,15])/30
    t=tab.reset_index()
    u,v=trans(WGS,UTM)(t.longitude.to_numpy(),t.latitude.to_numpy())
    dist,idx=cKDTree(np.column_stack([u,v])).query(df[['east','north']])
    df['soil_m']=dist
    df['soil_lon']=t.longitude.to_numpy()[idx]
    df['soil_lat']=t.latitude.to_numpy()[idx]
    df['soil']=['S'+str(k+1).zfill(3) if dist[i]<=1400 else '' for i,k in enumerate(idx)]
    df['clay']=np.where(dist<=1400,t.clay.to_numpy()[idx],np.nan)
    return h


def rain_urls(site):
    x=round((site['lon']+180)/.05)-2
    y=round((49.975-site['lat'])/.05)-3
    for first,last,name in [(FIRST,REFERENCE-1,f'雨量-{FIRST}.dap'),(REFERENCE,LAST,'雨量.dap')]:
        t=(first-1981)*12
        count=(last-first+1)*12
        url=('https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v2p0/.monthly/.global/'
             f'.precipitation/dods.dods?precipitation[{t}:1:{t+count-1}][{y}:1:{y+5}][{x}:1:{x+5}]')
        yield name,first,count,url

def rain_segment(path,site,first,months):
    """Validate the DAP axes independently for each contiguous time segment."""
    header,marker,raw=path.read_bytes().partition(b'\nData:\n')
    assert marker and f'T = {months}]'.encode() in header
    fields=[]
    pos=0
    for count in (months*36,months,6,6):
        assert struct.unpack_from('>II',raw,pos)==(count,count)
        fields.append(np.frombuffer(raw,'>f4',count,pos+8).astype(float))
        pos+=8+count*4
    rain,T,y,x=fields
    assert pos==len(raw) and np.all(np.isfinite(rain)) and rain.min()>=0
    assert np.array_equal(T,(first-1960)*12+.5+np.arange(months)) and np.allclose(np.diff(y),-.05,atol=.0001)
    assert np.allclose(np.diff(x),.05,atol=.0001)
    assert y.min()<site['lat']<y.max() and x.min()<site['lon']<x.max()
    return rain.reshape(months,36),y,x

def raw_months(src,site):
    parts=[rain_segment(src/name,site,year,n) for name,year,n,_ in rain_urls(site)]
    _,y,x=parts[0]
    assert all(np.array_equal(y,a) and np.array_equal(x,b) for _,a,b in parts)
    return np.concatenate([p for p,_,_ in parts]),y,x


def axis_and_quality(src,vi,dates,children):
    meta={r['band'].removeprefix('250m_16_days_'):r for r in get(src/'MOD13Q1-bands.json')['bands']}
    assert set(meta)==set(vi)
    for key in ('NDVI','EVI'):
        assert float(meta[key]['scale_factor'])==.0001 and meta[key]['valid_range']=='-2000 to 10000'
        assert int(meta[key]['fill_value'])==-3000 and int(meta[key]['add_offset'])==0
    for key in ('VI_Quality','composite_day_of_the_year','pixel_reliability'):
        assert int(meta[key]['fill_value'])==-1
    def band(name):
        return vi[name].reshape(len(dates),-1)[:,children]
    b=band('composite_day_of_the_year')
    n,e=band('NDVI'),band('EVI')
    q,r=band('VI_Quality'),band('pixel_reliability')
    periods=[]
    for key in dates:
        start=datetime.strptime(key,'A%Y%j').date()
        end=min(start+timedelta(days=15),date(start.year,12,31))
        periods.append(dict(start=start.isoformat(),end=end.isoformat(),slot=(start.timetuple().tm_yday-1)//16))
    lower=np.array([int(d[-3:]) for d in dates])[:,None,None]
    upper=np.array([date.fromisoformat(p['end']).timetuple().tm_yday for p in periods])[:,None,None]
    # Bits 0–11 record hard exclusions. Bit 12 marks only marginal quality.
    # The index-specific flags do not discard an otherwise usable sibling index.
    flags=np.zeros(q.shape,dtype=np.int32)
    for bit,mask in enumerate([(r<0)|(r>1),(q&3)>1,((q>>11)&7)!=1,((q>>6)&3)==3,
            (q&256)!=0,(q&1024)!=0,(q&16384)!=0,(q&32768)!=0,
            (b<lower)|(b>upper),(n<-2000)|(n>10000),(e<-2000)|(e>10000),
            (q<0)|(q>=65535),(r==1)|((q&3)==1)]):
        flags|=mask.astype(np.int32)<<bit
    raw=np.stack([b,n,e,q,r,flags],axis=-1).transpose(1,0,2,3)
    return periods,raw


def verify_batches(src,product,expected,site):
    output=[]
    index=sorted(d['modis_date'] for d in get(src/(product+'-dates.json'))['dates'])
    assert expected==index
    bands={item['band'] for item in get(src/(product+'-bands.json'))['bands']}
    offset=0
    for f in sorted(src.glob(product+'_A*.json.gz')):
        data=get(f)
        assert float(data['latitude'])==site['lat'] and float(data['longitude'])==site['lon']
        size=len({r['modis_date'] for r in data['subset']})
        assert 1<=size<=10 and len(data['subset'])==size*len(bands)
        keys=expected[offset:offset+size]
        offset+=size
        assert f.name==f'{product}_{keys[0]}_{keys[-1]}.json.gz'
        assert {(v['modis_date'],v['band']) for v in data['subset']}=={(d,b) for d in keys for b in bands}
        processed={v['modis_date']:v['proc_date'] for v in data['subset']}
        assert all(v['proc_date']==processed[v['modis_date']] for v in data['subset'])
        output.append(dict(file=f.name,sha256=sha(f),responseSha256=hashlib.sha256(gzip.decompress(f.read_bytes())).hexdigest(),
            request=data['header'],tiles=sorted({v['tile'] for v in data['subset']}),
            # File timestamps are transfer metadata, never observation dates.
            savedAt=datetime.fromtimestamp(f.stat().st_mtime,tz=timezone.utc).isoformat(timespec='seconds'),
            processed=processed,records=len(data['subset'])))
    assert offset==len(expected)
    return output


def screening(src,area):
    """Audit a site that has no eligible pre-event forest, without inventing a VI response."""
    site=SITES[area]
    grid,years,lc,_=load('MCD12Q1',src)
    assert years==['A%d001'%year for year in range(FIRST,LAST+1)]
    check=validate_orientation(src,'MCD12Q1',grid,years,lc)
    batches=verify_batches(src,'MCD12Q1',years,site)
    forest=(lc['LC_Type1']>=1)&(lc['LC_Type1']<=5)&(lc['QC']==0)&(lc['LW']==2)
    count=int(forest[REFERENCE_SLICE].all(0).sum())
    if count:raise ValueError('Only empty baselines can be recorded as excluded')
    return dict(area=area,name=site['name'],window=WINDOW,site=site,classified=int(forest[0].size),forest=count,
        reason='没有连续通过 2016—2020 年地类与质量筛选的林格。未进入植被响应分析。',check=check,batches=batches)

def prepare(src,area):
    site=SITES[area]
    grid,years,lc,n=load('MCD12Q1',src)
    vg,dates,vi,v=load('MOD13Q1',src)
    assert years==['A%d001'%year for year in range(FIRST,LAST+1)]
    assert dates==['A%d%03d'%(year,doy) for year in range(FIRST,LAST+1) for doy in range(1,366,16)]
    assert grid[:2]==(21,21) and vg[:2]==(41,41) and abs(grid[4]-2*vg[4])<.001
    checks=[validate_orientation(src,'MCD12Q1',grid,years,lc),validate_orientation(src,'MOD13Q1',vg,dates,vi)]
    batches=verify_batches(src,'MCD12Q1',years,site)+verify_batches(src,'MOD13Q1',dates,site)
    landmeta={r['band']:r for r in get(src/'MCD12Q1-bands.json')['bands']}
    assert all(int(landmeta[b]['fill_value'])==255 for b in ('LC_Type1','QC','LW'))
    xx,yy=coord(grid)
    lon,lat=trans(SINU,WGS)(xx.flatten(),yy.flatten())
    u,v=trans(WGS,site['utm'])(lon,lat)
    df=pd.DataFrame(dict(id=['R%02dC%02d'%(i//21+1,i%21+1) for i in range(441)],
                         lon=lon,lat=lat,east=u,north=v))
    topo,dem,shade=terrain(APP,grid,site,src)
    df=df.join(topo,validate='one_to_one')
    soil_hash=soil(APP,df,site)
    forest=(lc['LC_Type1']>=1)&(lc['LC_Type1']<=5)&(lc['QC']==0)&(lc['LW']==2)
    base=forest[REFERENCE_SLICE].all(0).flatten()
    owner=map_to_grid(grid,*coord(vg)).flatten()
    assert (owner>=0).all()
    complete=np.bincount(owner,minlength=441)==4
    include=base & complete & (df.n_dem>=135)
    sample=df[include]
    if not len(sample):raise ValueError('No eligible cells for '+area)
    children=np.stack([np.flatnonzero(owner==i) for i in sample.index])
    assert len(set(children.flatten()))==4*len(sample)
    periods,raw=axis_and_quality(src,vi,dates,children)
    rain,y,x=raw_months(src,site)
    # The DAP endpoint returns float32 coordinates. Snap to the documented
    # 0.05-degree center grid at its stated precision before nearest-center assignment.
    ix=np.argmin(abs(lon[:,None]-x.round(3)),axis=1)
    iy=np.argmin(abs(lat[:,None]-y.round(3)),axis=1)
    rid=iy*6+ix
    assert np.max(abs(x[ix]-lon))<.0251 and np.max(abs(y[iy]-lat))<.0251
    gauges=[dict(id=int(i),lon=round(x[i%6],5),lat=round(y[i//6],5),p=rain[:,i].tolist())
            for i in sorted(set(rid[sample.index]))]
    coords=[]
    vertices=[]
    for dx,dy in ((0,0),(1,0),(1,1),(0,1)):
        gx,gy=coord(grid,dx,dy)
        east,north=trans(SINU,site['utm'])(gx.flatten(),gy.flatten())
        vertices.append(np.column_stack(trans(SINU,WGS)(gx.flatten(),gy.flatten())))
        coords.append(np.column_stack((east,north)))
    geometry=np.stack(coords,axis=1)
    polygons=np.stack(vertices,axis=1)
    cells=[]
    for j,(idx,row) in enumerate(sample.iterrows()):
        cover=lc['LC_Type1'].reshape(len(years),-1)[:,idx].tolist()
        valid=forest.reshape(len(years),-1)[:,idx].tolist()
        def number(val,digits=4):
            return round(float(val),digits) if np.isfinite(val) else None
        cells.append(dict(id=row.id,lon=number(row.lon,7),lat=number(row.lat,7),
            polygon=polygons[idx].round(7).tolist(),xy=geometry[idx].round(2).tolist(),east=number(row.east,2),north=number(row.north,2),
            z=number(row.z,3),slope=number(row.slope),aspect=number(row.aspect),face=row.face,
            dirR=number(row.dirR,6),demCount=int(row.n_dem),rainId=int(rid[idx]),
            soilId=row.soil or None,soilM=number(row.soil_m,2),clay=number(row.clay,5),
            soilPoint=[number(row.soil_lon,6),number(row.soil_lat,6)] if row.soil else None,
            landQA=lc['QC'].reshape(len(years),-1)[:,idx].tolist(),
            landWater=lc['LW'].reshape(len(years),-1)[:,idx].tolist(),
            forestType=min(multimode(cover[REFERENCE_SLICE])),cover=cover,forest=valid,
            childIndices=children[j].tolist(),raw=raw[j].tolist()))
    if area=='shigu':
        assert (len(cells),len(gauges),len(set(c['soilId'] for c in cells)),sum(all(c['forest'][REFERENCE-FIRST:]) for c in cells))==(173,7,28,171)
        assert sum(c['z']<2500 and c['face']=='偏南' for c in cells)==0
    counts=dict(classified=441,forest=int(base.sum()),complete=int((base&complete).sum()),
                candidates=len(cells),stable=sum(all(c['forest']) for c in cells),
                soils=len(set(c['soilId'] for c in cells if c['soilId'])),rain=len(gauges))
    inputs={p.name:sha(p) for p in sorted(src.iterdir()) if p.name in (
        *(name for name,_,_,_ in rain_urls(site)),'MCD12Q1-bands.json','MOD13Q1-bands.json','MCD12Q1-dates.json','MOD13Q1-dates.json',
        'check-MCD12Q1.json','check-MOD13Q1.json')}
    provenance=dict(window=WINDOW,area=area,site=site,crs=SINU,grid=grid,viGrid=vg,
        bounds=[polygons[i,j].round(7).tolist() for i,j in [(0,0),(20,1),(440,2),(420,3),(0,0)]],
        method='forest-grid-2',checks=checks,inputs=inputs,batches=batches,
        dem=dem['sha256'],elevation=dem,soil=soil_hash,script=sha(Path(__file__)),soilMatchMetres=1400,
        license='NASA ORNL DAAC 子集服务 v1，集合号未显式返回。UCSB CHIRPS v2 经 IRI。ISRIC SoilGrids v2 · CC BY 4.0。Mapzen Terrarium / USGS SRTM、GMTED2010。',
        rainUrls=[dict(file=name,first=yr,last=yr+n//12-1,url=url) for name,yr,n,url in rain_urls(site)])
    return dict(area=area,name=site['name'],window=WINDOW,counts=counts,provenance=provenance,
                periods=periods,terrain=shade,gauges=gauges,cells=cells)



def rainfall(gauge):
    """Independent primary analysis. P3 and P20 are NOT a standardized drought index."""
    p=gauge['p']
    p3=[None,None]+[sum(p[i-2:i+1]) for i in range(2,len(p))]
    def month(i):return '%04d-%02d'%(FIRST+i//12,1+i%12)
    rows=[]
    for i,v in enumerate(p3):
        peers=[w for j,w in enumerate(p3) if j%12==i%12 and j!=i and w is not None]
        line=float(np.quantile(peers,.2)) if v is not None and len(peers)>=8 else None
        rows.append(dict(rainId=gauge['id'],month=month(i),p=p[i],p3=v,line=line,
                        n=len(peers),dry=v<=line if line is not None else None))
    events=[]; i=0
    while i<len(rows):
        if not rows[i]['dry']:
            i+=1; continue
        j=i+1
        while j<len(rows) and rows[j]['dry']:j+=1
        if j-i>=2 and j>(BASE-FIRST+1)*12:
            event=dict(rainId=gauge['id'],start=month(i),end=month(j-1),duration=j-i,
                left=i<(BASE-FIRST+1)*12 or rows[i-1]['dry'] is None,
                exited=j<len(rows) and rows[j]['dry'] is False,
                deficit=sum(r['line']-r['p3'] for r in rows[i:j]),recurrence=None)
            if events:events[-1]['recurrence']=event['start']
            events.append(event)
        i=j
    return rows,events


def vi_series(cell,periods):
    values=[]; records=[]
    for group in cell['raw']:
        obs=[row[1] for row in group if row[-1]&~1024==0]
        values.append((median(obs) if len(obs)>=3 else None,len(obs)))
    for t,period in enumerate(periods):
        observed,n=values[t]
        base=[v for v,_ in values[23*(REFERENCE-FIRST)+period['slot']:23*(BASE-FIRST+1):23] if v is not None]
        b=median(base) if len(base)>=4 else None
        records.append(dict(cellId=cell['id'],start=period['start'],end=period['end'],
            valid=n,baselineYears=len(base),obs=observed/10000 if observed is not None else None,
            base=b/10000 if b is not None else None,
            a=(observed-b)/10000 if observed is not None and b is not None else None,
            flags='|'.join(str(r[-1]) for r in cell['raw'][t])))
    return records


def primary(cell,series,event):
    """Estimate the primary outcome without using the JS implementation or future VI."""
    start,end=event['start'],event['end']
    inside=[r for r in series if start<=r['start'][:7] and r['end'][:7]<=end]
    follow=[r for r in series if r['start'][:7]>end][:8]
    changed=next((str(FIRST+i)+'-01' for i,v in enumerate(cell['forest']) if FIRST+i>BASE and not v),None)
    def pair(rows,ok):
        return next((i+2 for i,(a,b) in enumerate(zip(rows,rows[1:]))
                     if a is not None and b is not None and ok(a) and ok(b)),None)
    a=[r['a'] for r in inside]
    valid=[x for x in a if x is not None]
    out=dict(cellId=cell['id'],rainId=cell['rainId'],start=start,end=end,valid=len(valid),
             total=len(a),impact=None,decline=None,confirm=None,status=None)
    if event['left'] or not event['exited']:out['status']='truncated'
    elif changed and changed<=end:out['status']='cover'
    elif len(valid)*5<len(a)*3 or not pair(a,lambda _:True):out['status']='insufficient'
    else:
        out['impact']=median(valid)
        out['decline']=pair(a,lambda x:x<=-.03)
        if not out['decline']:out['status']='noDrop'
        else:
            observed=[]
            for r in follow:
                if changed and changed<=r['end'][:7]:
                    out['status']='cover';break
                if event['recurrence'] and event['recurrence']<=r['end'][:7]:
                    out['status']='recurrent';break
                observed.append(r['a'])
                out['confirm']=pair(observed,lambda x:x>=-.02)
                if out['confirm']:
                    out['status']='confirmed';break
            if out['status'] is None:
                out['status']='truncated' if len(observed)<8 else 'unknown' if None in observed else 'censored'
    return out


def calculate(bundle,folder):
    events=[]; months=[]; by_rain=defaultdict(list)
    for gauge in bundle['gauges']:
        monthly,entries=rainfall(gauge)
        months.extend(monthly)
        events.extend(entries)
        by_rain[gauge['id']]=entries
    rows=[]; quality=[]
    for c in bundle['cells']:
        series=vi_series(c,bundle['periods'])
        if folder:quality.extend(series)
        for e in by_rain[c['rainId']]:
            rows.append(primary(c,series,e))
    if folder:
        folder.mkdir(exist_ok=True,parents=True)
        for name,records in [('monthly',months),('exposure',events),('observations',quality),
          ('cells',[{k:v for k,v in c.items() if k!='raw'} for c in bundle['cells']]),('outcomes',rows)]:
            if not records:continue
            with (folder/(name+'.csv')).open('w',newline='',encoding='utf-8-sig') as f:
                writer=csv.DictWriter(f,fieldnames=list(records[0]))
                writer.writeheader()
                writer.writerows(records)
    if bundle['area']=='shigu':
        assert all(sum(r['dry'] is True for r in months if r['month']==f'2021-0{i}')==7 for i in range(1,6))
        assert all(not r['dry'] for r in months if r['month'] in ('2020-12','2021-06'))
    print(bundle['area'],bundle['counts'])
    for start,end in sorted(set((e['start'],e['end']) for e in events)):
        group=[r for r in rows if (r['start'],r['end'])==(start,end)]
        print(start,end,len(group),dict(Counter(r['status'] for r in group)))
    # Retain only the independent cross-check fields in the runtime input.
    return [[r[k] for k in ('start','end','cellId','valid','total','impact','decline','confirm','status')] for r in rows]


def publish_manifest(output):
    """Only the declared public sites are eligible for distribution."""
    files={}
    for area,site in SITES.items():
        paths=[output/(area+suffix) for suffix in ('.json.gz','.screen.json')]
        found=[p for p in paths if p.is_file()]
        if len(found)!=1:
            raise ValueError('Expected one validated input or exclusion for '+area)
        path=found[0]
        data=get(path)
        if data['area']!=area or data['window']!=WINDOW or data['name']!=site['name']:
            raise ValueError('Area or study window mismatch: '+area)
        if path.suffix=='.gz':
            if data['provenance']['script']!=sha(Path(__file__)) or not data['validation']:
                raise ValueError('Rebuild this area with the current script: '+area)
        elif data['forest']!=0:
            raise ValueError('Ineligible exclusion: '+area)
        files[path.name]=sha(path)
    (output/'manifest.json').write_text(json.dumps(files,indent=2)+'\n',encoding='utf8',newline='\n')
    print('Published input fingerprints:',len(files))


if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('Input verification requires Python without -O')
    parser=argparse.ArgumentParser(description='载入原始子集，提取可追溯林格与逐期证据')
    parser.add_argument('--source',type=Path)
    parser.add_argument('--area',choices=SITES)
    parser.add_argument('--manifest',action='store_true',help='核对所有样区并生成公开发布清单')
    parser.add_argument('--tables',type=Path,help='可选，另存到指定目录供人工复核')
    parser.add_argument('--output',type=Path,default=APP/'data/recovery')
    parser.add_argument('--excluded',action='store_true',help='仅输出事前林格为零的排除证据')
    args=parser.parse_args()
    if args.manifest:
        if args.area or args.source or args.excluded or args.tables:parser.error('--manifest 仅可搭配 --output')
        publish_manifest(args.output)
        raise SystemExit
    if not args.area or not args.source:parser.error('请提供 --area 和 --source')
    if args.excluded:
        result=screening(args.source,args.area)
        args.output.mkdir(parents=True,exist_ok=True)
        (args.output/(args.area+'.screen.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
        print(result['name'],result['classified'],result['forest'],result['reason'])
        raise SystemExit
    bundle=prepare(args.source,args.area)
    bundle['validation']=calculate(bundle,args.tables)
    compressed=gzip.compress(json.dumps(bundle,ensure_ascii=False,allow_nan=False,
        separators=(',',':')).encode('utf8'),mtime=0)
    args.output.mkdir(exist_ok=True,parents=True)
    output=args.output/(args.area+'.json.gz')
    output.write_bytes(compressed)
    print('Gzip',len(compressed),'bytes',sha(output))
