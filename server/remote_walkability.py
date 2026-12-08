"""Read confirmed walking-link states from a separate Rubik Pi server."""
import threading
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import requests


class RemoteWalkability:
    def __init__(self, url, token, network_hash):
        parsed = urlsplit(url)
        if not parsed.hostname or parsed.username or parsed.password or not (
            parsed.scheme == 'https' or
            (parsed.scheme == 'http' and (not token or parsed.hostname in ('localhost', '127.0.0.1', '::1')))
        ):
            raise ValueError('Use HTTP(S) for public snapshots and HTTPS or loopback for authenticated snapshots')
        # Ask for this server's walking network. After an additive network update the upstream
        # answers an unversioned request for the oldest network, whose fingerprint would not match.
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        query.setdefault('network_sha256', network_hash)
        self.url = urlunsplit(parsed._replace(query=urlencode(query)))
        self.token = token
        self.network_hash = network_hash
        self.states = None
        self.etag = None
        self.refresh_at = 0
        self.lock = threading.Lock()

    def snapshot(self):
        with self.lock:
            if self.states is not None and time.monotonic() < self.refresh_at:
                return self.states
            headers = {'Authorization': f'Bearer {self.token}'} if self.token else {}
            if self.etag:
                headers['If-None-Match'] = self.etag
            try:
                with requests.get(self.url, headers=headers, timeout=5, allow_redirects=False) as response:
                    if response.status_code == 200:
                        states = self.decode(response.json())
                        self.states = states
                        self.etag = response.headers.get('ETag')
                    elif response.status_code != 304 or not self.etag or self.states is None:
                        raise ValueError('Unexpected Rubik Pi response')
            except (ValueError, requests.RequestException) as error:
                raise OSError('Cannot verify Rubik Pi walkability snapshot') from error
            self.refresh_at = time.monotonic() + 20
            return self.states

    def decode(self, document):
        if (not isinstance(document, dict) or type(document.get('version')) is not int
                or document['version'] != 1 or document.get('network_sha256') != self.network_hash
                or not isinstance(document.get('links'), list)):
            raise ValueError('Incompatible walking network snapshot')
        states = {}
        for row in document['links']:
            if not isinstance(row, dict):
                raise ValueError('Invalid link')
            road, status, stamp = (row.get(k) for k in ('road_id', 'status', 'observed_at_ms'))
            if (type(road) is not int or road <= 0 or road in states or status not in ('passable', 'blocked')
                    or type(stamp) is not int or stamp <= 0):
                raise ValueError('Invalid link state')
            states[road] = dict(road_id=road, status=status, observed_at_ms=stamp)
        return states

    def snapshot_document(self, requested_network=None):
        # A remote snapshot is already for the current network; only the local store keeps legacy versions.
        return {'version': 1, 'network_sha256': self.network_hash, 'links': list(self.snapshot().values())}
