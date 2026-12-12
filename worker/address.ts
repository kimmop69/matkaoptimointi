import type { AddressLocation } from '../src/model';
import { ProviderRateLimit } from './digitransit';

// A search window around the HSL region. The HSL router determines service coverage.
const area = { minLat: 59.9, maxLat: 60.75, minLon: 23.8, maxLon: 26.0 };

const finland = { minLat: 59.7, maxLat: 70.2, minLon: 19, maxLon: 32 };
export function parseAddressLocation(value: unknown, nationwide = false): AddressLocation | null {
  if (!value || typeof value !== 'object') return null;
  const boundary = nationwide ? finland : area;
  const { label, latitude, longitude } = value as Record<string, unknown>;
  if (typeof label !== 'string' || !label.trim() || label.length > 200 ||
      typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < boundary.minLat || latitude > boundary.maxLat ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < boundary.minLon || longitude > boundary.maxLon) return null;
  return { label: label.trim(), latitude, longitude };
}

type GeocodeFeature = {
  geometry?: { type?: string; coordinates?: unknown[] };
  properties?: { label?: unknown; layer?: string };
};

export async function findAddresses(apiKey: string, text: string, language: 'fi' | 'en', request: typeof fetch, nationwide = false) {
  const boundary = nationwide ? finland : area;
  const url = new URL('https://api.digitransit.fi/geocoding/v1/search');
  url.search = new URLSearchParams({
    text, lang: language, layers: 'address', size: '5',
    'boundary.rect.min_lat': String(boundary.minLat), 'boundary.rect.max_lat': String(boundary.maxLat),
    'boundary.rect.min_lon': String(boundary.minLon), 'boundary.rect.max_lon': String(boundary.maxLon),
  }).toString();
  const response = await request(url, {
    redirect: 'manual', signal: AbortSignal.timeout(10_000),
    headers: { 'digitransit-subscription-key': apiKey },
  });
  if (response.status === 429) throw new ProviderRateLimit();
  if (!response.ok) throw new Error('Address provider unavailable');

  const result = await response.json() as { features?: GeocodeFeature[] };
  if (!Array.isArray(result?.features)) throw new Error('Invalid address response');
  const matches = new Map<string, AddressLocation>();
  for (const feature of result.features) {
    if (feature?.geometry?.type !== 'Point' || feature.properties?.layer !== 'address') continue;
    const [longitude, latitude] = feature.geometry.coordinates ?? [];
    const location = parseAddressLocation({ label: feature.properties.label, latitude, longitude }, nationwide);
    if (location && !matches.has(location.label)) matches.set(location.label, location);
  }
  return [...matches.values()].slice(0, 5);
}
