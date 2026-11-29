import sys
from pathlib import Path

import numpy as np

sys.path.insert(0,str(Path(__file__).parent))
from process_sentinel import NODATA,asset,calculate_ndvi,scale,validate_bbox

red=np.array([[2000,2000,0,1000]],dtype='uint16')
nir=np.array([[6000,6000,6000,1000]],dtype='uint16')
scl=np.array([[4,9,4,4]],dtype='uint8')
ndvi,valid=calculate_ndvi(red,nir,scl,np.ones(red.shape,dtype=bool),(.0001,-.1),(.0001,-.1))
assert abs(float(ndvi[0,0])-2/3)<1e-6, '反射率偏移必须进入 NDVI，不能直接计算 DN 比值'
assert valid.tolist()==[[True,False,False,False]], '云、源端无数据、零分母必须排除'
assert np.all(ndvi[~valid]==NODATA), '缺测不补零'
assert validate_bbox([99,26,99.1,26.1])
for invalid in [[99,26,101,28],[100,27,99,26],[1,float('nan'),2,3]]:
    try: validate_bbox(invalid)
    except ValueError: pass
    else: raise AssertionError('无效或过大 AOI 必须拒绝')
try: scale({'raster:bands':[{'scale':.0001}]})
except ValueError: pass
else: raise AssertionError('校准元数据不完整不能猜测')
try: asset({'assets':{'red':{'href':'http://127.0.0.1/private.tif'}}},'red')
except ValueError: pass
else: raise AssertionError('只允许已验证的开放 COG 域名')
print('Sentinel checks passed: reflectance offsets, cloud mask, nodata, area bounds and asset allowlist.')
