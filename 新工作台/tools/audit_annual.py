"""独立复算 2015—2025 的 v1 基准情景和邻格旁证。仅读本地快照，标准库，无网络。"""
import csv
import gzip
import hashlib
import json
import math
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT.parent / '系统' / 'data'
YEARS = range(2015, 2026)
HASHES = {}


def load(path):
    raw = path.read_bytes()
    HASHES[path.name] = hashlib.sha256(raw).hexdigest()
    return json.loads(raw)


def unique(rows, key):
    result = {}
    for row in rows:
        identity = key(row)
        if identity in result:
            raise ValueError(f'重复记录 {identity}')
        result[identity] = row
    return result


def cap(v, low=0, high=1):
    return max(low, min(high, v))


def model(station, p, t):
    """独立按项目 v1 方程，以原始站点背景计算，先算物理量再合成。"""
    f, g, a, c, b, w, m = (station['lc'].get(k, 0) for k in ('林地', '草地灌丛', '农田', '建成区', '裸地', '水体', '湿地'))
    assert all(0 <= v <= 1 for v in [f, g, a, c, b, w, m])
    assert abs(f+g+a+c+b+w+m-1) <= .01
    slope, relief = station['slope'], station['relief']
    assert 0 <= slope <= 90 and relief >= 0
    vegetated = cap((92*f+62*g+55*a+75*m+5*b+8*c)/100)
    habitat = cap((95*f+72*g+90*m+78*w+42*a+8*c+20*b)/100)
    bio = habitat*(78+22*f)/100
    water = p*(50+42*f)/100
    soil = cap(10+40*f-slope/5+5*g, 0, 40)
    cooling = cap(.35+.5*f+.2*g)
    resilience = cap(.3+.55*f+.2*g-.15*c, .08)
    value = cap(1+3*f+1.3*g+.9*m+.5*w-.3*b, 0, 4)
    disturbance = cap(2.8*c+.45*a+.5*b)
    eei = (18*habitat+15*bio+.014*water+.3*soil+12*cooling+11*resilience+2.5*value+8-8*disturbance)
    carbon = (52*f+7.5*g+5.2*a+18*m+.4*b+1.2*c)*(.72+.28*cap(p,540,1620)/1200)
    slide = 42*cap((slope-4)/28)+18*cap(relief/800)+22*cap(p/1600)+18*(1-cap(.8*f+.35*g))
    deg = 40*(1-vegetated)+30*cap((t-6)/18)*cap(1-p/1800, .15)+18*cap(10*c)+12*(1-f)
    lsi = 45*cap((slope-5)/30)+30*cap(relief/900)+15*cap(c/.12)+10*cap(b/.15)
    abi = 35*f+21*g+28*(w+m)+11*a+4*c+b
    wri = 70*cap(p/1600)+30*cap((w+m)*20)
    ei = (35*abi+2500*vegetated+15*wri+1500-15*lsi)/90
    risk = (42*slide+33*deg+25*lsi)/100
    return dict(fvc=vegetated, habitat=habitat, biodiversity=bio, water=water, soil=soil, climate=cooling,
                resilience=resilience, esv=value, disturbance=disturbance, eei=eei, carbon=carbon,
                slide=slide, deg=deg, lsi=lsi, abi=abi, wri=wri, ei=ei, risk=risk)


def references(stations):
    path = ROOT / 'data/precipitation/chirps_monthly_025_sample.csv.gz'
    HASHES[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
    coordinates, totals = {}, defaultdict(dict)
    with gzip.open(path, 'rt', encoding='utf-8-sig') as src:
        for r in csv.DictReader(src):
            y, month = int(r['year']), int(r['month'])
            if y not in YEARS:
                continue
            assert r['date'] == f'{y}-{month:02d}' and 1 <= month <= 12
            key = r['grid_id']
            lon, lat = float(r['lon']), float(r['lat'])
            assert coordinates.setdefault(key, (lon, lat)) == (lon, lat)
            assert month not in totals[key, y]
            totals[key, y][month] = float(r['precip_mm'])
    for station in stations:
        # Spherical cosine distance, independently of the JS haversine routine.
        def km(key):
            lon, lat = coordinates[key]
            x, z, d = map(math.radians, (lat, station['lat'], station['lon']-lon))
            return 6371*math.acos(cap(math.sin(x)*math.sin(z)+math.cos(x)*math.cos(z)*math.cos(d), -1))
        nearest = min(coordinates, key=lambda key: (km(key), key))
        for y in YEARS:
            records = totals[nearest, y]
            assert len(records) == 12 and all(0 <= v < math.inf for v in records.values())
            yield (station['name'], y), (nearest, km(nearest), math.fsum(records.values()))


def main(folder):
    if not __debug__:
        raise RuntimeError('禁用断言时不能审计')
    stations = load(DATA/'stations.json')['stations']
    unique(stations, lambda s: s['id'])
    registry = unique(stations, lambda s: s['name'])
    yearly = unique((r for r in load(DATA/'climate_annual.json') if r['year'] in YEARS),
                    lambda r: (r['station'], r['year']))
    monthly = unique((r for r in load(DATA/'climate_monthly.json') if r['year'] in YEARS),
                     lambda r: (r['station'], r['year'], r['month']))
    # The basin aggregate is a separate series, never a 21st station.
    basin = []
    for y in YEARS:
        entry = yearly.pop(('流域面平均', y))
        ms = [monthly.pop(('流域面平均',y,m)) for m in range(1,13)]
        dt = statistics.mean(r['temp_c'] for r in ms)-entry['temp_c']
        dp = math.fsum(r['precip_mm'] for r in ms)-entry['precip_mm']
        basin.append(dict(year=y,deltaTemp=round(dt,5),deltaRain=round(dp,5),
                          withinRounding=abs(dt)<=.010001 and abs(dp)<=.650001))
    assert len(yearly) == len(registry)*len(YEARS) == 220 and len(monthly) == 2640
    remote = load(DATA/'gee/annual.json')
    ledgers = load(DATA/'climate.json')['stations']
    chirps = dict(references(stations))
    product = unique(load(folder/'年度核查.json')['results'], lambda r: (r['name'], r['year']))
    assert set(product) == set(yearly)
    errors = defaultdict(float)
    counts = Counter()
    extremes = {}
    pairs = []
    for name, station in registry.items():
        alt = unique((t for t in ledgers[name]['years'] if int(t[0]) in YEARS), lambda r: int(r[0]))
        ndvi, evi = (unique((t for t in remote[k][name] if int(t[0]) in YEARS), lambda r: int(r[0])) for k in ('ndvi','evi'))
        prev = None
        for y in YEARS:
            r, p = yearly[name, y], product[name, y]
            assert p['id'] == station['id']
            obs = [monthly[name, y, m] for m in range(1, 13)]
            assert all(a['station_id'] == r['station_id'] for a in obs)
            t, rain = r['temp_c'], r['precip_mm']
            assert abs(statistics.mean(a['temp_c'] for a in obs)-t) <= .010001
            assert abs(sum(a['precip_mm'] for a in obs)-rain) <= .650001
            assert max(abs((a['grid_elev_m']-a['station_elev_m'])*.0065+a['temp_c_raw']-a['temp_c']) for a in obs) <= .010001
            assert t == p['current']['temp'] and rain == p['current']['precip']
            assert -1 <= ndvi[y][1] == p['current']['ndvi'] <= 1
            assert -1 <= evi[y][1] == p['current']['evi'] <= 1
            grid, km, total = chirps[name,y]
            assert grid == p['rainCell']['id'] and abs(km-p['rainCell']['km']) <= .00051
            assert abs(total-p['current']['chirps']) <= .00051
            current, other = model(station, rain, t), model(station, alt[y][2], alt[y][1])
            assert set(current) == set(p['metrics'])
            for k,v in current.items():
                residual = abs(p['metrics'][k]-v)
                assert residual < .00005001, (name, y, k, residual)
                errors[k] = max(errors[k], residual)
            for key in ('eei','risk'):
                assert abs(p['current']['ledger'+key.capitalize()]-other[key]) < .00000051
            counts['雨量异源非零差'] += rain != alt[y][2]
            counts['温差超过一度'] += abs(round(t-alt[y][1],6)) > 1
            counts['月表与登记高差至少200米'] += abs(obs[0]['station_elev_m']-station['elev']) >= 200
            counts['换台账后等级不同'] += p['current']['gradeFlip']
            counts['站年触发核查'] += bool(p['flags'])
            values = dict(precip=rain,temp=t,eei=current['eei'],risk=current['risk'],ndvi=ndvi[y][1],evi=evi[y][1],
                          chirps=total,ledgerEei=other['eei'],ledgerRisk=other['risk'])
            if prev:
                ds = {k:round(v-prev[k], 8) for k,v in values.items()}
                for k,v in ds.items():
                    assert abs(v-p['delta'][k]) < .00101, (name, y, k, v, p['delta'][k])
                    if k not in extremes or abs(v) > abs(extremes[k]['delta']):
                        extremes[k] = {'station':name,'endYear':y,'delta':v}
                pairs.append(dict(station=name,endYear=y,**ds))
                counts['换源后EEI反向'] += ds['eei']*ds['ledgerEei'] < 0
                counts['换源后风险反向'] += ds['risk']*ds['ledgerRisk'] < 0
                counts['邻近雨量变化反向'] += ds['precip']*ds['chirps'] < 0
                flags = {f['code'] for f in p['flags']}
                for k,threshold,code in [('precip',250,'rainJump'),('temp',1,'tempJump'),('eei',2,'eeiJump'),
                                         ('risk',5,'riskJump'),('ndvi',.05,'greenJump')]:
                    if abs(ds[k]) >= threshold:
                        assert code in flags, (name,y,k)
            prev = values
    assert len(pairs) == 200
    summary = {'stationYears':len(product),'monthlyRecords':len(monthly),'pairs':len(pairs),'metricValues':len(product)*len(errors),
               'grids':len({c[0] for c in chirps.values()}),'counts':counts,'largestAbsoluteChange':extremes,
               'maxRoundingResiduals':errors,'sha256':HASHES,'separateAggregate':basin}
    (folder/'独立复算.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf8')
    print(json.dumps(summary,ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
