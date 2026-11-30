"""Cached public Mapzen Terrain Tiles; route terrain estimates, not surveyed sidewalks."""
from collections import OrderedDict
from io import BytesIO
import math
import os
from pathlib import Path
import time
import requests

ZOOM = 12  # About 30m per pixel in Seoul; higher zoom does not improve source accuracy.
CACHE = Path(__file__).resolve().parents[1] / '.cache' / 'terrain'
SOURCE = 'Mapzen Terrain Tiles · USGS SRTM/GMTED2010'


class TerrainTiles:
    def __init__(self, cache=CACHE):
        self.cache = Path(cache)
        self.images = OrderedDict()
        self.failures = {}

    def tile(self, x, y, deadline):
        from PIL import Image
        key = (x, y)
        if key in self.images:
            self.images.move_to_end(key)
            return self.images[key]
        if self.failures.get(key, 0) > time.monotonic():
            raise OSError('Terrain tile temporarily unavailable')
        path = self.cache / f'{ZOOM}-{x}-{y}.png'
        def decode(raw):
            image = Image.open(BytesIO(raw))
            if image.size != (256, 256) or image.mode not in ('RGB', 'RGBA'):
                raise ValueError('Unexpected terrain tile')
            return image.convert('RGB')
        try:
            try:
                image = decode(path.read_bytes())
            except (OSError, ValueError):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('Terrain deadline exceeded')
                url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/{x}/{y}.png'
                with requests.get(url, timeout=min(3, remaining), stream=True) as response:
                    response.raise_for_status()
                    parts, size = [], 0
                    for chunk in response.iter_content(65536):
                        size += len(chunk)
                        if size > 1024 * 1024:
                            raise ValueError('Terrain tile too large')
                        parts.append(chunk)
                    raw = b''.join(parts)
                if len(raw) > 1024 * 1024:
                    raise ValueError('Terrain tile too large')
                image = decode(raw)
                try:
                    self.cache.mkdir(parents=True, exist_ok=True)
                    temporary = path.with_suffix('.tmp')
                    temporary.write_bytes(raw)
                    os.replace(temporary, path)
                except OSError:
                    pass  # Read-only cache must not prevent a valid profile.
            self.images[key] = image
            while len(self.images) > 64:
                self.images.popitem(last=False)
            return image
        except (OSError, ValueError):
            self.failures[key] = time.monotonic() + 60
            raise

    def elevation(self, longitude, latitude, deadline):
        size = 256 * 2 ** ZOOM
        latitude = max(-85.0511, min(85.0511, latitude))
        px = (longitude + 180) / 360 * size - 0.5
        py = (1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) / 2 * size - 0.5
        x, y = math.floor(px), math.floor(py)
        tx, ty = px - x, py - y
        def pixel(ix, iy):
            ix, iy = ix % size, max(0, min(size - 1, iy))
            r, g, b = self.tile(ix // 256, iy // 256, deadline).getpixel((ix % 256, iy % 256))
            value = r * 256 + g + b / 256 - 32768
            if not -500 <= value <= 9000:
                raise ValueError('Missing elevation')
            return value
        return (pixel(x, y) * (1 - tx) + pixel(x + 1, y) * tx) * (1 - ty) + (pixel(x, y + 1) * (1 - tx) + pixel(x + 1, y + 1) * tx) * ty


def route_profile(coordinates, terrain, deadline):
    from .routing import cumulative, point_at, slice_line
    lengths = cumulative(coordinates)
    total = lengths[-1]
    if total < 1:
        return {'status': 'unavailable', 'reason': '경로가 너무 짧습니다.', 'source': SOURCE}
    # Uniform intervals avoid tiny tail segments and bound mobile rendering costs.
    count = min(160, max(1, math.ceil(total / 40)))
    distances = [total * i / count for i in range(count + 1)]
    heights = [terrain.elevation(*point_at(coordinates, lengths, d), deadline) for d in distances]
    if not all(math.isfinite(h) for h in heights):
        raise ValueError('Invalid elevation')
    segments, ascent, descent = [], 0.0, 0.0
    for i in range(count):
        delta = heights[i + 1] - heights[i]
        ascent += max(0, delta)
        descent += max(0, -delta)
        segments.append({'grade_percent': round(delta / (distances[i + 1] - distances[i]) * 100, 2),
                         'coordinates': slice_line(coordinates, distances[i] / total, distances[i + 1] / total)})
    return {'status': 'ready', 'source': SOURCE, 'estimated': True,
            'ascent_m': round(ascent, 1), 'descent_m': round(descent, 1),
            'samples': [{'distance_m': round(d, 2), 'elevation_m': round(h, 2)} for d, h in zip(distances, heights)],
            'segments': segments}


def attach_profiles(routes, terrain):
    deadline = time.monotonic() + 10
    for route in routes:
        try:
            route['elevation'] = route_profile(route['coordinates'], terrain, deadline)
        except (OSError, ValueError, ImportError):
            route['elevation'] = {'status': 'unavailable', 'reason': '고도 데이터를 불러오지 못했습니다.', 'source': SOURCE}
