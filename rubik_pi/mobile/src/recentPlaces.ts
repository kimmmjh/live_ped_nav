import Storage from 'expo-sqlite/kv-store';
import type { Place } from './PlaceSearch';

const key = 'recent-places-v1';
const limit = 8;

const samePlace = (a: Place, b: Place) =>
  a.name === b.name && Math.abs(a.latitude - b.latitude) < 1e-6 && Math.abs(a.longitude - b.longitude) < 1e-6;

const isPlace = (value: unknown): value is Place => {
  const place = value as Place;
  return !!place && typeof place.name === 'string' && typeof place.address === 'string'
    && Number.isFinite(place.latitude) && Number.isFinite(place.longitude);
};

// Recently chosen search results, newest first. Storage failures fall back to an empty list.
export function loadRecentPlaces(): Place[] {
  try {
    const parsed: unknown = JSON.parse(Storage.getItemSync(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isPlace).slice(0, limit) : [];
  } catch {
    return [];
  }
}

function save(places: Place[]) {
  try {
    Storage.setItemSync(key, JSON.stringify(places.slice(0, limit)));
  } catch {
    // Recent places are a convenience; ignore storage errors.
  }
  return places.slice(0, limit);
}

export function rememberPlace(place: Place): Place[] {
  const { name, address, latitude, longitude } = place;
  const entry = { name, address, latitude, longitude };
  return save([entry, ...loadRecentPlaces().filter(item => !samePlace(item, entry))]);
}

export function forgetPlace(place: Place): Place[] {
  return save(loadRecentPlaces().filter(item => !samePlace(item, place)));
}
