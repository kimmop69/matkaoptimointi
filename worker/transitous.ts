import { Temporal } from '@js-temporal/polyfill';
import type { WalkLimit } from '../src/model';
import { manTerminalWalkMetres, stationTransfer, ukTransitAirports, type UkRouteOption, type UkTransitAirport } from '../src/uk-transfer';

const library = '52.681316,-1.933385';
const manchesterStation = '53.365543,-2.272369';

type Leg = {
  mode: string;
  distance?: number;
  duration?: number;
  agencyName?: string;
  routeShortName?: string;
  from?: { name?: string };
  to?: { name?: string };
};
type Itinerary = { startTime: string; endTime: string; transfers?: number; legs: Leg[] };

function routeOption(itinerary: Itinerary, limit: Temporal.Instant, outbound: boolean, stationWalk: number, walkLimit: WalkLimit, terminal: number): UkRouteOption | null {
  const departure = Temporal.Instant.from(itinerary.startTime);
  const arrival = Temporal.Instant.from(itinerary.endTime);
  if (Temporal.Instant.compare(departure, arrival) >= 0 ||
      (outbound ? Temporal.Instant.compare(departure, limit) < 0 : Temporal.Instant.compare(arrival, limit) > 0) ||
      !Array.isArray(itinerary.legs)) return null;

  let total = terminal;
  let consecutive = outbound ? terminal : 0;
  let longest = terminal;
  let unknown = false;
  const journeyParts: string[] = [];
  for (const leg of itinerary.legs) {
    if (typeof leg.mode !== 'string') return null;
    if (leg.mode === 'WALK') {
      if (typeof leg.distance !== 'number' || !Number.isFinite(leg.distance) || leg.distance < 0 ||
          (leg.distance === 0 && leg.duration !== 0)) {
        unknown = true;
        continue;
      }
      total += leg.distance;
      consecutive += leg.distance;
      longest = Math.max(longest, consecutive);
    } else {
      consecutive = 0;
      const service = [leg.agencyName, leg.routeShortName].filter(Boolean).join(' ');
      const stops = [leg.from?.name, leg.to?.name].filter(Boolean).join(' – ');
      journeyParts.push([service || leg.mode, stops].filter(Boolean).join(' · '));
    }
  }
  if (!journeyParts.length) return null;
  if (!outbound) longest = Math.max(longest, consecutive + terminal);

  return {
    singleFareGbp: null,
    route: {
      stationDeparture: departure.toString(), stationArrival: arrival.toString(),
      ...stationTransfer(departure, arrival, outbound, stationWalk),
      journeyParts, longestWalk: Math.ceil(longest), totalWalk: unknown ? null : Math.ceil(total),
      changes: typeof itinerary.transfers === 'number' && Number.isInteger(itinerary.transfers) && itinerary.transfers >= 0
        ? itinerary.transfers : null,
      walking: longest > walkLimit ? 'over_limit' : unknown ? 'unknown' : 'within_reported_limit',
    },
  };
}

export async function transitousRoutes(airport: UkTransitAirport, limit: Temporal.Instant, outbound: boolean,
  walk: number, walkLimit: WalkLimit, contact: string, fetcher: typeof fetch): Promise<UkRouteOption[]> {
  const { lat, lng } = ukTransitAirports[airport];
  const station = airport === 'MAN' ? manchesterStation : `${lat},${lng}`;
  const url = new URL('https://api.transitous.org/api/v6/plan');
  url.search = new URLSearchParams({
    fromPlace: outbound ? station : library,
    toPlace: outbound ? library : station,
    time: limit.toString(),
    arriveBy: String(!outbound),
  }).toString();
  const reply = await fetcher(url, {
    headers: { Accept: 'application/json', 'User-Agent': `Matkaoptimointi/0.1 (${contact})` },
    redirect: 'manual', signal: AbortSignal.timeout(12_000),
  });
  if (!reply.ok) throw new Error('Transitous request failed');
  const body = await reply.json() as { itineraries?: unknown };
  if (!Array.isArray(body.itineraries)) throw new Error('Invalid Transitous response');

  return body.itineraries.flatMap(itinerary => {
    try {
      const manchester = airport === 'MAN';
      const option = routeOption(itinerary, limit, outbound, manchester ? walk : 0, walkLimit,
        manchester ? manTerminalWalkMetres : 0);
      return option ? [option] : [];
    } catch { return []; }
  }).sort((a, b) => Number(b.route.walking === 'within_reported_limit') - Number(a.route.walking === 'within_reported_limit'));
}
