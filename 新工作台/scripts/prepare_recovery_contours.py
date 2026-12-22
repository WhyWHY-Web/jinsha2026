"""Derive display-only contours and a locator from the verified recovery DEMs.

Run with the same external cache directory as recovery_grid.py. Requires
contourpy, numpy, Pillow, pyproj, rasterio, scipy and shapely. No network access.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import contourpy
import numpy as np
from PIL import Image
from pyproj import Transformer
from rasterio.transform import from_bounds, from_origin
from rasterio.warp import reproject, Resampling, transform_bounds
from scipy.ndimage import gaussian_filter
from shapely.geometry import LineString, box

APP = Path(__file__).resolve().parents[1]
UNIT = 5  # SVG path units in metres, relative to the north-west DEM corner.


def elevation(area, cache, source):
    folder = APP / 'public/nearby/v1'
    packages = json.loads((folder / 'manifest.json').read_bytes())['packages']
    meta = next((p['elevation'] for p in packages if p['id'] == area), None)
    if not meta:
        folder = cache / area
        meta = json.loads((folder / 'elevation.json').read_bytes())
    file = folder / (area + '-elevation.png')
    provenance = source['provenance']
    if hashlib.sha256(file.read_bytes()).hexdigest() != meta['sha256'] or meta['sha256'] != provenance['dem']:
        raise ValueError('Unexpected DEM for ' + area)
    rgb = np.array(Image.open(file), dtype=float)
    z = rgb[:, :, 0] * 256 + rgb[:, :, 1] + rgb[:, :, 2] / 256 - 32768
    t = source['terrain']
    grid = np.empty((t['height'], t['width']))
    reproject(z, grid, src_crs='EPSG:3857', dst_crs=provenance['site']['utm'],
              src_transform=from_bounds(*transform_bounds(4326, 3857, *meta['bounds']), *z.shape[::-1]),
              dst_transform=from_origin(t['west'], t['north'], t['step'], t['step']),
              dst_nodata=np.nan, resampling=Resampling.bilinear)
    return grid


def path(line):
    return 'M' + ' '.join(f'{round(x)} {round(y)}' for x, y in line.coords)


def contours(grid, step):
    # Contour samples lie at pixel centres. Smooth only the display copy.
    h, w = grid.shape
    generator = contourpy.contour_generator(x=(np.arange(w) + .5) * step / UNIT,
                                             y=(np.arange(h) + .5) * step / UNIT,
                                             z=gaussian_filter(grid, .68))
    for z in range(50, int(np.nanmax(grid)) + 1, 50):
        paths, labels = [], []
        for points in generator.lines(z):
            line = LineString(points).simplify(7 / UNIT, preserve_topology=False)
            if line.length * UNIT < 150:
                continue
            paths.append(path(line))
            if line.length * UNIT >= 450:
                for d in np.arange(225, line.length * UNIT - 100, 800):
                    p = line.interpolate(d / UNIT)
                    labels.append([round(p.x), round(p.y)])
        if paths:
            yield dict(z=z, path=''.join(paths), labels=labels)


def build(area, cache, mainstem):
    source = json.loads(gzip.decompress((APP / f'data/recovery/{area}.json.gz').read_bytes()))
    t = source['terrain']
    p = source['provenance']
    site = p['site']
    project = Transformer.from_crs(4326, site['utm'], always_xy=True).transform
    grid = elevation(area, cache, source)
    for cell in source['cells']:
        x, y = project(cell['lon'], cell['lat'])
        if np.hypot(x - cell['east'], y - cell['north']) > 1:
            raise ValueError('Inconsistent projected coordinates for ' + cell['id'])

    def local(lon, lat):
        x, y = project(lon, lat)
        return (x - t['west']) / UNIT, (t['north'] - y) / UNIT

    extent = box(0, 0, t['width'] * t['step'] / UNIT, t['height'] * t['step'] / UNIT)
    river = []
    for feature in mainstem:
        coords = feature['geometry']['coordinates']
        line = LineString([local(*point) for point in coords]).intersection(extent)
        if not line.is_empty:
            river.extend(line.geoms if line.geom_type == 'MultiLineString' else [line])
    data = dict(dem=p['dem'], unit=UNIT, center=local(site['lon'], site['lat']),
                river=''.join(path(line) for line in river), lines=list(contours(grid, t['step'])))
    if river:
        longest = max(river, key=lambda line: line.length)
        data['riverLabel'] = list(longest.interpolate(.5, normalized=True).coords[0])
    output = APP / f'src/assets/recovery/contours-{area}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(json.dumps(data, separators=(',', ':'), allow_nan=False).encode() + b'\n')
    print(area, len(source['cells']), 'centres checked,', len(data['lines']), 'contour levels')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    river = json.loads((APP / 'data/river-mainstem.geojson').read_bytes())['features']
    for name in ('shigu', 'benzilan', 'muli', 'xiluodu', 'yanyuan'):
        build(name, args.cache, river)
