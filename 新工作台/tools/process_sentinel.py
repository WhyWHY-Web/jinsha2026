"""Process a bounded AOI from public Sentinel-2 Collection 1 COG windows."""
from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import numpy as np
import rasterio
import requests
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds, from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject, transform_bounds, transform_geom

METHOD = "sentinel2-c1-ndvi-scl-v1"
STAC = "https://earth-search.aws.element84.com/v1"
HOST = "e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com"
NODATA = -9999.0

def configure_tls_bundle():
    try:
        import certifi
        source = Path(certifi.where())
        candidates = [
            Path(os.environ.get("SystemRoot", r"C:Windows")) / "Temp" / "jinsha-workbench-ca.pem",
            Path(tempfile.gettempdir()) / "jinsha-workbench-ca.pem",
        ]
        for target in candidates:
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                if not target.is_file() or target.stat().st_size != source.stat().st_size:
                    shutil.copyfile(source, target)
                os.environ["GDAL_CURL_CA_BUNDLE"] = str(target)
                os.environ["CURL_CA_BUNDLE"] = str(target)
                return
            except OSError:
                continue
    except Exception:
        return

configure_tls_bundle()


def progress(stage):
    print(json.dumps({"stage": stage}, ensure_ascii=True), flush=True)


def validate_bbox(bbox):
    if not isinstance(bbox, list) or len(bbox) != 4 or any(type(v) not in (int, float) or not math.isfinite(v) for v in bbox):
        raise ValueError("AOI 必须是四个有效经纬度")
    w, s, e, n = bbox
    if not (-180 <= w < e <= 180 and -80 <= s < n <= 80 and e-w <= .3 and n-s <= .3):
        raise ValueError("当前单任务支持不超过 0.3° × 0.3° 的真实区域，请分片处理大范围")
    return bbox


def asset(item, key):
    value = item["assets"][key]
    url = urlparse(value["href"])
    if url.scheme != "https" or url.hostname != HOST or url.username or url.password or not url.path.endswith(".tif"):
        raise ValueError("影像波段不属于已验证的开放 COG 来源")
    return value


def calculate_ndvi(red, nir, scl, inside, red_scale, nir_scale):
    r = red.astype("float32") * red_scale[0] + red_scale[1]
    n = nir.astype("float32") * nir_scale[0] + nir_scale[1]
    valid = inside & np.isin(scl, [4, 5, 6]) & (red > 0) & (nir > 0) & (r >= 0) & (n >= 0) & ((r+n) > 1e-6)
    output = np.full(red.shape, NODATA, dtype="float32")
    np.divide(n-r, n+r, out=output, where=valid)
    valid &= np.isfinite(output) & (output >= -1) & (output <= 1)
    output[~valid] = NODATA
    return output, valid


def scale(asset_info):
    band = asset_info.get("raster:bands", [{}])[0]
    if "scale" not in band or "offset" not in band:
        raise ValueError("源影像没有明确的反射率 scale / offset，停止计算")
    values = float(band["scale"]), float(band["offset"])
    if not all(math.isfinite(v) for v in values) or values[0] <= 0:
        raise ValueError("源反射率校准参数无效")
    return values


def read_scene(item, bbox):
    assets = {key: asset(item, key) for key in ["red", "nir", "scl"]}
    polygon = {"type": "Polygon", "coordinates": [[[bbox[0],bbox[1]],[bbox[2],bbox[1]],[bbox[2],bbox[3]],[bbox[0],bbox[3]],[bbox[0],bbox[1]]]]}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_TIMEOUT="40", GDAL_HTTP_MAX_RETRY="2", GDAL_HTTP_RETRY_DELAY="1"):
        with rasterio.open(assets["red"]["href"]) as source:
            crs = source.crs
        if not crs or not crs.is_projected:
            raise ValueError("影像空间参考不符合本处理器要求")
        w, s, e, n = transform_bounds("EPSG:4326", crs, *bbox, densify_pts=21)
        width, height = math.ceil((e-w)/20), math.ceil((n-s)/20)
        if width*height > 3_000_000:
            raise ValueError("AOI 像元数量超过单任务限制")
        transform = from_origin(w, n, 20, 20)
        inside = geometry_mask([transform_geom("EPSG:4326", crs, polygon)], (height,width), transform, invert=True)
        arrays = {}
        for key in ["red", "nir", "scl"]:
            progress("读取 " + key + " 区域波段 · " + item["id"])
            with rasterio.open(assets[key]["href"]) as source:
                with WarpedVRT(source, crs=crs, transform=transform, width=width, height=height, resampling=Resampling.nearest, nodata=0) as vrt:
                    arrays[key] = vrt.read(1)
    ndvi, valid = calculate_ndvi(arrays["red"], arrays["nir"], arrays["scl"], inside, scale(assets["red"]), scale(assets["nir"]))
    total, count = int(inside.sum()), int(valid.sum())
    if not total:
        raise ValueError("指定范围没有 AOI 像元")
    values = ndvi[valid]
    return {"ndvi":ndvi,"valid":valid,"crs":crs,"transform":transform,"assets":assets,
            "statistics":{"mean":float(values.mean()) if count else None,"minimum":float(values.min()) if count else None,
                "maximum":float(values.max()) if count else None,"validPixels":count,"aoiPixels":total,"coverage":count/total,
                "validAreaKm2":count*400/1e6,"aoiAreaKm2":total*400/1e6,
                "cloudShadowPixels":int((inside & np.isin(arrays["scl"],[3,8,9,10])).sum()),
                "snowPixels":int((inside & (arrays["scl"]==11)).sum())}}


def process(request):
    bbox = validate_bbox(request["bbox"])
    output = Path(request["output"])
    output.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    progress("检索 Sentinel-2 Collection 1 实际影像")
    response = requests.post(STAC+"/search", json={"collections":["sentinel-2-c1-l2a"],"bbox":bbox,
        "datetime":(now-timedelta(days=60)).isoformat()+"/"+now.isoformat(),"limit":5,
        "sortby":[{"field":"properties.datetime","direction":"desc"}]}, timeout=40)
    response.raise_for_status()
    items = response.json().get("features", [])
    if not items:
        raise ValueError("最近 60 天没有覆盖指定 AOI 的 Sentinel-2 影像")
    fingerprint = hashlib.sha256(json.dumps([{ "id":item["id"],"assets":{
        key:{field:asset(item,key).get(field) for field in ["href","file:checksum","raster:bands"]}
        for key in ["red","nir","scl"]}} for item in items[:3]],sort_keys=True).encode()).hexdigest()
    previous = request.get("previous")
    if previous and previous.get("sourceFingerprint")==fingerprint and previous.get("method")==METHOD and previous.get("bbox")==bbox:
        return {"unchanged":True,"result":previous}
    selected = None
    candidates = []
    for item in items[:3]:
        result = read_scene(item, bbox)
        candidates.append({"itemId":item["id"],"observedAt":item["properties"]["datetime"],"coverage":result["statistics"]["coverage"]})
        if selected is None or result["statistics"]["coverage"] > selected[1]["statistics"]["coverage"]:
            selected = item, result
        if result["statistics"]["coverage"] >= .05:
            selected = item, result
            break
    item, data = selected
    progress("云 / 阴影 / 雪掩膜与反射率校正完成，发布真实 NDVI")
    ndvi = data["ndvi"]
    raster_path = output/"ndvi.tif"
    with rasterio.open(raster_path,"w",driver="GTiff",width=ndvi.shape[1],height=ndvi.shape[0],count=1,dtype="float32",
                       crs=data["crs"],transform=data["transform"],nodata=NODATA,compress="deflate") as dst:
        dst.write(ndvi,1)
        dst.update_tags(observedAt=item["properties"]["datetime"],sourceItem=item["id"],method=METHOD)
    preview = np.full((512,512),NODATA,dtype="float32")
    reproject(ndvi,preview,src_transform=data["transform"],src_crs=data["crs"],src_nodata=NODATA,
              dst_transform=from_bounds(*bbox,512,512),dst_crs="EPSG:4326",dst_nodata=NODATA,resampling=Resampling.nearest)
    ramp = np.array([[143,105,81],[210,178,101],[168,198,107],[77,169,103],[28,119,83]],dtype="float32")
    positions = np.clip((preview+0.2)/1.2,0,1)*4
    rgba = np.zeros((512,512,4),dtype="uint8")
    for channel in range(3):
        rgba[:,:,channel] = np.interp(positions,np.arange(5),ramp[:,channel]).astype("uint8")
    rgba[:,:,3] = np.where(preview!=NODATA,230,0).astype("uint8")
    Image.fromarray(rgba).save(output/"preview.png")
    (output/"item.json").write_text(json.dumps(item,ensure_ascii=False),encoding="utf-8")
    result = {"artifactId":request["jobId"],"itemId":item["id"],"collection":item["collection"],"observedAt":item["properties"]["datetime"],
        "processedAt":datetime.now(timezone.utc).isoformat(),"bbox":bbox,"method":METHOD,"sourceFingerprint":fingerprint,"source":"Sentinel-2 L2A · Element 84 Earth Search",
        "sourceUrl":STAC+"/collections/sentinel-2-c1-l2a/items/"+item["id"],"resolutionM":20,"sourceBandResolutionM":10,
        "crs":str(data["crs"]),"statistics":data["statistics"],"candidates":candidates,
        "quality":"valid" if data["statistics"]["coverage"]>=.05 else "insufficient_coverage",
        "mask":{"acceptedScl":[4,5,6],"excludedScl":[0,1,2,3,7,8,9,10,11],"note":"仅保留植被、非植被和水体；云、阴影、雪及未分类均排除；无效像元不补零。"},
        "assets":{key:{"href":value["href"],"upstreamChecksum":value.get("file:checksum"),"calibration":value.get("raster:bands"),
                       "checksumScope":"源端声明的整文件校验和；本任务仅按区域读取，未声称完成整文件校验"} for key,value in data["assets"].items()},
        "files":{name:{"sha256":hashlib.sha256((output/name).read_bytes()).hexdigest(),"bytes":(output/name).stat().st_size} for name in ["ndvi.tif","preview.png","item.json"]},
        "notes":["20 m 为本次处理网格，B04/B08 原始采样 10 m；最近有效影像不是实时画面。",
                 "NDVI 为独立遥感证据，不自动改变年度 EEI；跨 MODIS 年度产品不可直接作同口径变化。",
                 "仅核验指定 AOI；不能据此宣称全流域无云覆盖。"]}
    (output/"result.json").write_text(json.dumps(result,ensure_ascii=False,allow_nan=False),encoding="utf-8")
    return {"unchanged":False,"result":result}


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        print("sentinel-ready")
        sys.exit(0)
    try:
        result = process(json.load(sys.stdin))
        print(json.dumps({"complete":result},ensure_ascii=True,allow_nan=False),flush=True)
    except Exception as error:
        print(json.dumps({"error":str(error)},ensure_ascii=True),flush=True)
        sys.exit(1)
