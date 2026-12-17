"""Build the three small, attributed first-view packages; never changes source data."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import time
from urllib.request import urlopen

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "nearby" / "v1"
STATIONS = json.loads((ROOT.parent / "系统/data/stations.json").read_text(encoding="utf-8"))["stations"]
ATTRIBUTION = "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)"


def latitude(y, scale):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / scale))))


def download(job):
    x, y, url = job
    for attempt in range(3):
        try:
            with urlopen(url, timeout=20) as response:
                raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError("Unexpectedly large source tile")
            image = Image.open(BytesIO(raw)).convert("RGB")
            assert image.size == (256, 256)
            return x, y, image, {"url": url, "sha256": sha256(raw).hexdigest(), "bytes": len(raw)}
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def mosaic(station, kind, zoom, count, output=OUTPUT):
    scale = 2 ** zoom
    x = math.floor((station["lon"] + 180) / 360 * scale) - (count - 1) // 2
    y = math.floor((1 - math.asinh(math.tan(math.radians(station["lat"]))) / math.pi) / 2 * scale) - (count - 1) // 2
    pattern = ("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"
               if kind == "imagery" else "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png")
    jobs = [(xx, yy, pattern.format(z=zoom, x=xx, y=yy)) for xx in range(x, x + count) for yy in range(y, y + count)]
    canvas = Image.new("RGB", (256 * count, 256 * count))
    sources = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for xx, yy, image, source in pool.map(download, jobs):
            canvas.paste(image, ((xx - x) * 256, (yy - y) * 256))
            sources.append(source)
    file = station["id"] + ("-imagery.webp" if kind == "imagery" else "-elevation.png")
    if kind == "imagery":
        canvas.save(output / file, "WEBP", quality=82, method=6)
    else:
        canvas.save(output / file, "PNG", optimize=True)  # Keep Terrarium RGB samples bit for bit.
    raw = (output / file).read_bytes()
    return {"file": file, "zoom": zoom, "x": x, "y": y, "count": count,
            "bounds": [x / scale * 360 - 180, latitude(y + count, scale), (x + count) / scale * 360 - 180, latitude(y, scale)],
            "sha256": sha256(raw).hexdigest(), "bytes": len(raw), "sources": sources}


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    packages = []
    for station in STATIONS:
        if station["id"] not in ("shigu", "gangtuo", "xiluodu"):
            continue
        print("Preparing " + station["id"], flush=True)
        packages.append({"id": station["id"], "name": station["name"], "center": [station["lon"], station["lat"]],
                         "imagery": mosaic(station, "imagery", 14, 4), "elevation": mosaic(station, "elevation", 12, 2)})
    manifest = {"version": "jinsha-nearby-v1", "preparedAt": datetime.now(timezone.utc).isoformat(),
                "crs": "EPSG:3857; bounds and cameras in EPSG:4326", "imageryYear": 2024,
                "imageryResolution": "10 m source sampling; horizontal accuracy not independently verified",
                "elevationResolution": "SRTM and other Mapzen open data; z12 delivery grid, not a new measurement",
                "heightDatum": "Mapzen Terrarium source datum; not independently surveyed",
                "cameraNote": "Registry station coordinates, not surveyed photographic camera positions",
                "imageryAttribution": ATTRIBUTION, "license": "CC BY-NC-SA 4.0",
                "licenseUrl": "https://cloudless.eox.at/license-non-commercial",
                "modifications": "Small XYZ mosaics, imagery encoded as WebP; elevation RGB unchanged",
                "elevationAttribution": "Mapzen Terrarium / SRTM and other open elevation data",
                "elevationLicenseUrl": "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
                "packages": packages}
    (OUTPUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for package in packages:
        print(package["id"], "imagery", package["imagery"]["bytes"], "elevation", package["elevation"]["bytes"], flush=True)


if __name__ == "__main__":
    main()
