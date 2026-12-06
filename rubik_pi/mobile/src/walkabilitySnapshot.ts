import { fetchSignalApi } from './signalApi';
import { bundledRoadNetworkSha256, compatibleRoadNetworkSha256 } from './walkNetwork';
import { readWalkabilityLinks, type LinkWalkability } from './walkability';

export type WalkabilitySnapshot = {
  links: Map<number, LinkWalkability>;
  etag: string | undefined;
};

type SnapshotFailure = 'unsupported' | 'unauthorized' | 'unavailable' | 'incompatible' | 'error';
type SnapshotResult = { status: 'ready'; snapshot: WalkabilitySnapshot; cache?: string }
  | { status: SnapshotFailure };

const strongEtag = (value: unknown) => typeof value === 'string' && /^"[\x21\x23-\x7e]{1,128}"$/.test(value)
  ? value : undefined;

function decodeSnapshot(value: unknown, etag: unknown): SnapshotResult {
  if (!value || typeof value !== 'object') return { status: 'error' };
  const { version, network_sha256, links } = value as Record<string, unknown>;
  if (version !== 1 || typeof network_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(network_sha256)) {
    return { status: 'error' };
  }
  if (network_sha256 !== bundledRoadNetworkSha256 && !compatibleRoadNetworkSha256.includes(network_sha256)) {
    return { status: 'incompatible' };
  }
  const byId = readWalkabilityLinks(links);
  if (!byId) return { status: 'error' };
  return { status: 'ready', snapshot: { links: byId, etag: strongEtag(etag) } };
}

export function readCachedWalkability(raw: string | null): WalkabilitySnapshot | undefined {
  if (!raw) return undefined;
  try {
    const { data, etag } = JSON.parse(raw);
    const parsed = decodeSnapshot(data, etag);
    if (parsed.status === 'ready') return parsed.snapshot;
  } catch {
    // An incomplete local cache can be recovered by the next download.
  }
}

export async function fetchWalkabilitySnapshot(previous: WalkabilitySnapshot | undefined, signal: AbortSignal): Promise<SnapshotResult> {
  try {
    const response = await fetchSignalApi(`/v1/walkability/snapshot?network_sha256=${bundledRoadNetworkSha256}`, {
      signal, headers: previous?.etag ? { 'If-None-Match': previous.etag } : undefined,
    });
    if (response.status === 304) return previous?.etag ? { status: 'ready', snapshot: previous } : { status: 'error' };
    if (response.status === 404 || response.status === 501) return { status: 'unsupported' };
    if (response.status === 401 || response.status === 403) return { status: 'unauthorized' };
    if (response.status === 503) return { status: 'unavailable' };
    if (!response.ok) return { status: 'error' };
    const etag = response.headers.get('ETag');
    const data: { network_sha256?: unknown } | null = await response.json();
    const parsed = decodeSnapshot(data, etag);
    if (parsed.status !== 'ready') return parsed;
    // Only persist the three validated public fields per link.
    const cache = JSON.stringify({ data: { version: 1, network_sha256: data?.network_sha256,
      links: [...parsed.snapshot.links.values()] }, etag: parsed.snapshot.etag });
    return { ...parsed, cache };
  } catch {
    return { status: 'error' };
  }
}
