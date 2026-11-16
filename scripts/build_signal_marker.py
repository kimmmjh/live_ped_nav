"""Generate small, cached map icons using geometric shapes (no extra dependencies)."""
from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1] / 'mobile/assets'
SCALE = 4
WIDTH, HEIGHT = 20, 28


def draw(selected=False):
    border = (124, 58, 237, 255) if selected else (255, 255, 255, 255)
    def rounded(x, y, left, top, right, bottom, radius):
        cx = max(left + radius, min(x, right - radius))
        cy = max(top + radius, min(y, bottom - radius))
        return left <= x <= right and top <= y <= bottom and (x-cx)**2 + (y-cy)**2 <= radius**2
    rows = []
    for py in range(HEIGHT * SCALE):
        row = bytearray([0])
        for px in range(WIDTH * SCALE):
            x, y = (px + .5) / SCALE, (py + .5) / SCALE
            color = (0, 0, 0, 0)
            if rounded(x, y, 8, 20, 12, 27, 1): color = border
            if rounded(x, y, 9, 20, 11, 26, .5): color = (51, 65, 85, 255)
            if rounded(x, y, 2, 1, 18, 23, 5): color = border
            if rounded(x, y, 3.5, 2.5, 16.5, 21.5, 3.5): color = (30, 41, 59, 255)
            for cy, lamp in [(8, (248, 113, 113, 255)), (16, (74, 222, 128, 255))]:
                if (x-10)**2 + (y-cy)**2 <= 3**2: color = lamp
            row.extend(color)
        rows.append(bytes(row))
    def chunk(kind, data):
        return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', WIDTH*SCALE, HEIGHT*SCALE, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))


if __name__ == '__main__':
    for selected in (False, True):
        (ROOT / ('signal-marker-selected.png' if selected else 'signal-marker.png')).write_bytes(draw(selected))
