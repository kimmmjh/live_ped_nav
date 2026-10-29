"""Copy only public intersection metadata into the app. Makes no API requests."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    source = json.loads((ROOT / 'demos/data/intersections.json').read_text())
    locations = []
    for identity, row in source['locations'].items():
        lat, lon = float(row['latitude']), float(row['longitude'])
        if not identity.isdigit() or not (math.isfinite(lat) and math.isfinite(lon)
                                         and -90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError(f'Invalid intersection: {identity}')
        locations.append({'id': identity, 'name': str(row['name']),
                          'latitude': lat, 'longitude': lon})
    result = {'updated_at': source['updated_at'], 'coverage': source.get('coverage', 'unverified'),
              'location_kind': 'intersection_center', 'count': len(locations), 'locations': locations}
    target = ROOT / 'mobile/assets/intersections.json'
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Saved {len(locations)} intersections to {target.relative_to(ROOT)} (no API calls)')


if __name__ == '__main__':
    main()
