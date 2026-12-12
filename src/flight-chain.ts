import { chosenHomeInBothDirections, regionalTravellerPairs, transitLegs } from './regional-transfers';
import type { FlightTraveller, WorkPair } from './work-transfer-settings';
import { checkJourney, doorToDoorMinutes, finnishAirportTimes, journeyCost, longestHslWalk, rankJourneys, timedFinnishLeg, type FinnishLeg } from './journey';
import { deadlineStatus, type journeyDeadlines } from './journey-deadlines';
import { isUkTransitAirport, londonTime, travelineTime, type UkRouteResult } from './uk-transfer';
import { workImpacts, type WorkProfile } from './workdays';
import type { AirportPair, BurntwoodAirport, FlightOffer, OriginAirport } from './flight-model';
import type { AddressLocation, FareComponent, DrivingEstimate, HslResult, Search, WalkLimit } from './model';
import { ukFareInEur } from './gbp';
import { drivingCost, parkingDuration, parkingPrice, roundTrip, type ParkingArea } from './transfer-cost';
import { ferryLeg, type OriginAccess } from './origin-transfer';
import { Temporal } from '@js-temporal/polyfill';

type RoadTiming = { label: string; outMinutes: number | null; backMinutes: number | null };
type RoadTransfer = RoadTiming & { outbound: number | null; inbound: number | null };
export type GroundSettings = { taxis: RoadTransfer[]; car: RoadTiming & {
  kilometres: number | null; consumption: number | null; unitPrice: number | null;
  parkingArea: ParkingArea; parkingQuote: number | null;
} };

type Settings = {
  adults: number;
  childAges: number[];
  outboundAddress: AddressLocation | null;
  inboundAddress: AddressLocation | null;
  walkLimit: WalkLimit;
  before: number;
  after: number;
  walk: number;
  deadlines: ReturnType<typeof journeyDeadlines>;
  profiles: WorkProfile[];
  eurPerGbp?: number | null;
  ground?: GroundSettings;
  airport?: BurntwoodAirport;
  travellers?: FlightTraveller[];
  allowed?: boolean;
  originAccess?: Partial<Record<OriginAirport, OriginAccess>>;
};

const ukTaxiRoutes: Partial<Record<BurntwoodAirport, { amount: number; minutes: number }>> = {
  MAN: { amount: 120, minutes: 79 },
  BHX: { amount: 63, minutes: 34 },
  EMA: { amount: 80, minutes: 47 },
};

type UkLeg = { departure: string; arrival: string; singleFare: number | null; partyFare: number | null;
  mode: 'transit' | 'taxi'; changes: number | null; walk: number | null; longest: number | null };

type Chain = { minutes: number; known: number | null; lost: number | null; ukFareGbp: number | null;
  ukPartyFareGbp: number | null; estimate: number | null; homeDeparture: string; homeArrival: string;
  finOut: string; finBack: string; ukOut: UkLeg['mode']; ukBack: UkLeg['mode'];
  destinationArrival: string; destinationDeparture: string; stayMinutes: number;
  transferFares?: { outbound: FareComponent[]; inbound: FareComponent[] };
  changes: number | null; totalWalk: number | null; longestWalk: number | null };

export type FlightChain = {
  offer: FlightOffer; originAirport: OriginAirport; airports: AirportPair; chain: Chain | null; alternatives?: Chain[]; unavailable: boolean; partial?: boolean; missingOriginAccess?: boolean; ukTimetableUnavailable?: boolean; ukSource?: 'Transitous';
};

function ukTaxi(airport: BurntwoodAirport, flightTime: string, margin: number, outbound: boolean, size: number): UkLeg | null {
  const route = ukTaxiRoutes[airport];
  if (!route) return null;
  const { amount, minutes } = route;
  const terminal = londonTime(flightTime).add({ minutes: outbound ? margin : -margin });
  const door = terminal.add({ minutes: outbound ? minutes : -minutes });
  const local = (time: Temporal.Instant) => time.toZonedDateTimeISO('Europe/London').toPlainDateTime().toString();
  return { departure: local(outbound ? terminal : door), arrival: local(outbound ? door : terminal),
    singleFare: null, partyFare: size <= 3 ? amount : null, mode: 'taxi', changes: 0, walk: null, longest: null };
}

export async function compareFlightChains(offers: (FlightOffer & Partial<Record<keyof AirportPair, BurntwoodAirport>> & { originAirport?: OriginAirport })[], settings: Settings, signal: AbortSignal): Promise<FlightChain[]> {
  const requests = new Map<string, Promise<unknown>>();
  class UkTimetableUnavailable extends Error {}
  function lookup<T>(path: string, input: object): Promise<T> {
    const body = JSON.stringify(input);
    const key = path + body;
    if (!requests.has(key)) requests.set(key, fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
    }).then(async reply => {
      if (!reply.ok) {
        if (path === '/api/uk/routes' && reply.status === 502) {
          const details = await reply.json().catch(() => null);
          if (details?.error === 'traveltime_timetable_unavailable') throw new UkTimetableUnavailable();
        }
        throw new Error('Transfer lookup failed');
      }
      return reply.json();
    }));
    return requests.get(key) as Promise<T>;
  }
  const query = (direction: Search['direction'], local: string, address: AddressLocation | null) => {
    const [date, time] = local.split('T');
    const { adults, childAges, walkLimit } = settings;
    return { direction, date, time, address: address ?? undefined, adults, childAges, walkLimit };
  };
  const recover = async <T,>(request: Promise<T>) => {
    try {
      return await request;
    } catch {
      signal.throwIfAborted();
      return null;
    }
  };
  const helsinkiTime = (instant: string) => Temporal.Instant.from(instant).toZonedDateTimeISO('Europe/Helsinki').toPlainDateTime().toString();
  const sum = (values: (number | null | undefined)[]) => values.every(value => value != null)
    ? values.reduce<number>((total, value) => total + value!, 0) : null;
  const results: FlightChain[] = [];
  for (const offer of offers) {
    signal.throwIfAborted();
    const outboundAirport = offer.outboundAirport ?? settings.airport ?? 'MAN';
    const returnAirport = offer.returnAirport ?? settings.airport ?? 'MAN';
    const originAirport = offer.originAirport ?? 'HEL';
    const originZone = originAirport === 'TLL' ? 'Europe/Tallinn' : 'Europe/Helsinki';
    const airports = { outboundAirport, returnAirport };
    try {
      const { before, after, walk, walkLimit, deadlines } = settings;
      const airport = finnishAirportTimes(offer.outbound.departure, offer.inbound.arrival, before, after, originZone);
      const outbound = travelineTime('outbound', offer.outbound.arrival, after, outboundAirport === 'MAN' ? walk : 0);
      const returning = travelineTime('return', offer.inbound.departure, before, returnAirport === 'MAN' ? walk : 0);
      const outboundTransit = isUkTransitAirport(outboundAirport) ? outboundAirport : null;
      const returnTransit = isUkTransitAirport(returnAirport) ? returnAirport : null;
      if (!airport || !outbound || !returning) throw new Error('Invalid airport times');
      const { entry, exit } = airport;
      const outQuery = query('to_airport', entry, settings.outboundAddress);
      const backQuery = query('from_airport', exit, settings.inboundAddress);
      const regional = originAirport !== 'HEL' && originAirport !== 'TLL';
      const sharedAllowed = settings.allowed !== false && (!regional || (settings.travellers ?? []).every(chosenHomeInBothDirections));
      const regionalLookup = (outbound: boolean, address: AddressLocation | undefined, party: Pick<Search, 'adults' | 'childAges'>) =>
        recover(lookup<HslResult>('/api/hsl/search', {
          ...(outbound ? outQuery : backQuery), ...party, address, airport: originAirport,
        }));
      const car = originAirport === 'HEL' ? settings.ground?.car : undefined;
      const access = settings.originAccess?.[originAirport];
      const sameHome = (!settings.outboundAddress && !settings.inboundAddress) ||
        (settings.outboundAddress?.latitude === settings.inboundAddress?.latitude &&
          settings.outboundAddress?.longitude === settings.inboundAddress?.longitude);
      const carEnabled = sharedAllowed && sameHome && car?.outMinutes != null && car.backMinutes != null;
      const needDrive = carEnabled && car.kilometres === null && car.consumption !== null && car.unitPrice !== null;
      let ukTimetableUnavailable = false;
      const [outHsl, backHsl, uk, driveOut, driveBack, individual] = await Promise.all([
        originAirport === 'HEL' && sharedAllowed ? recover(lookup<HslResult>('/api/hsl/search', outQuery))
          : regional && sharedAllowed ? regionalLookup(true, settings.outboundAddress ?? undefined, outQuery) : null,
        originAirport === 'HEL' && sharedAllowed ? recover(lookup<HslResult>('/api/hsl/search', backQuery))
          : regional && sharedAllowed ? regionalLookup(false, settings.inboundAddress ?? undefined, backQuery) : null,
        outboundTransit || returnTransit ? recover(lookup<UkRouteResult>('/api/uk/routes', {
          airport: outboundTransit ?? returnTransit,
          ...(outboundTransit && returnTransit && outboundTransit !== returnTransit ? { returnAirport: returnTransit } : {}),
          outbound: outboundTransit ? outbound : null, return: returnTransit ? returning : null, walk, walkLimit,
        }).catch(error => {
          ukTimetableUnavailable = error instanceof UkTimetableUnavailable;
          throw error;
        })) : Promise.resolve({} as UkRouteResult),
        needDrive ? recover(lookup<DrivingEstimate>('/api/hsl/driving', outQuery)) : null,
        needDrive ? recover(lookup<DrivingEstimate>('/api/hsl/driving', backQuery)) : null,
        regional && settings.travellers ? regionalTravellerPairs(settings.travellers, regionalLookup) : [],
      ]);
      const partial = ((originAirport === 'HEL' || regional) && sharedAllowed && (!outHsl || !backHsl)) || !uk || uk.incomplete === true || Boolean(needDrive && (!driveOut || !driveBack));
      function finnishLegs(hsl: HslResult | null, outbound: boolean): FinnishLeg[] {
        if (!sharedAllowed) return [];
        if (originAirport !== 'HEL') {
          const legs = transitLegs(hsl, originAirport);
          if (!access) return legs;
          const leg = 'outbound' in access
            ? ferryLeg(outbound ? access.outbound : access.inbound, outbound)
            : timedFinnishLeg(originAirport, outbound ? access.outFare : access.backFare,
              outbound ? entry : exit, outbound ? access.outMinutes : access.backMinutes, outbound);
          return leg ? [...legs, leg] : legs;
        }
        const legs = transitLegs(hsl, 'HSL');
        for (const taxi of settings.ground?.taxis ?? []) {
          const leg = timedFinnishLeg(taxi.label, outbound ? taxi.outbound : taxi.inbound,
            outbound ? entry : exit, outbound ? taxi.outMinutes : taxi.backMinutes, outbound);
          if (leg) legs.push(leg);
        }
        return legs;
      }
      const fromLegs = finnishLegs(outHsl, true);
      const toLegs = finnishLegs(backHsl, false);
      const pairs: WorkPair[] = [...fromLegs.flatMap(outbound => toLegs.map(inbound => ({
        outbound, inbound, cost: roundTrip(outbound.cost, inbound.cost),
      }))), ...individual];
      const missingOriginAccess = originAirport !== 'HEL' && !pairs.length;
      if (carEnabled) {
        const from = timedFinnishLeg(car.label, null, airport.entry, car.outMinutes, true);
        const to = timedFinnishLeg(car.label, null, airport.exit, car.backMinutes, false);
        const days = parkingDuration(airport.entry, airport.exit);
        const energy = drivingCost(car.kilometres ?? roundTrip(driveOut?.kilometres ?? null, driveBack?.kilometres ?? null),
          car.consumption, car.unitPrice);
        if (from && to) pairs.push({ outbound: from, inbound: to, cost: roundTrip(energy, car.parkingQuote ?? parkingPrice(car.parkingArea, days)) });
      }
      const ukLegs = (outbound: boolean): UkLeg[] => {
        const airport = outbound ? outboundAirport : returnAirport;
        const routes = isUkTransitAirport(airport) ? uk?.[outbound ? 'outbound' : 'return'] ?? [] : [];
        const legs: UkLeg[] = routes
          .filter(({ route }) => route.walking === 'within_reported_limit')
          .map(({ route, singleFareGbp }) => ({
            ...route, singleFare: singleFareGbp, partyFare: settings.adults === 1 && settings.childAges.length === 0 ? singleFareGbp : null,
            mode: 'transit', walk: route.totalWalk, longest: route.longestWalk,
          }));
        const taxi = settings.ground ? ukTaxi(airport, outbound ? offer.outbound.arrival : offer.inbound.departure,
          outbound ? after : before, outbound, settings.adults + settings.childAges.length) : null;
        if (taxi) legs.push(taxi);
        return legs;
      };
      const outs = ukLegs(true);
      const backs = ukLegs(false);
      const candidates: Chain[] = [];
      for (const { outbound: from, inbound: to, cost, work, returnPlace } of pairs) {
        const impacts = work ?? workImpacts(from, to, settings.profiles);
        if (!impacts) continue;
        const loss = impacts.length ? journeyCost(impacts.map(impact => impact.lostIncome)).total : 0;
        for (const out of outs) for (const back of backs) {
          const check = checkJourney({
            airportArrival: Temporal.Instant.from(from.arrival).toZonedDateTimeISO(originZone).toPlainDateTime().toString(),
            airportDeparture: Temporal.Instant.from(to.departure).toZonedDateTimeISO(originZone).toPlainDateTime().toString(),
            outboundFlight: offer.outbound.departure, ukLanding: offer.outbound.arrival,
            ukTransferDeparture: out.departure, destinationArrival: out.arrival,
            destinationDeparture: back.departure, ukTransferArrival: back.arrival,
            returnFlight: offer.inbound.departure, finlandLanding: offer.inbound.arrival,
          }, before, after, originZone);
          const homeArrival = Temporal.Instant.from(to.arrival).epochMilliseconds;
          if (check.status !== 'valid' || deadlineStatus(deadlines, check.destinationArrival, homeArrival, returnPlace ?? 'home') !== 'met') continue;
          const outMinutes = doorToDoorMinutes(from, check.destinationArrival, 'outbound');
          const backMinutes = doorToDoorMinutes(to, check.destinationDeparture, 'return');
          if (outMinutes === null || backMinutes === null) continue;
          const transport = [offer.price?.currency === 'EUR' ? offer.price.amount : null, cost];
          const ukFareGbp = journeyCost([out.singleFare, back.singleFare]).total;
          const ukPartyFareGbp = journeyCost([out.partyFare, back.partyFare]).total;
          const estimate = journeyCost([...transport, loss,
            ukFareInEur({ amount: ukPartyFareGbp, currency: 'GBP' }, settings.eurPerGbp ?? null)]).total;
          const longest = [longestHslWalk(from.itinerary), longestHslWalk(to.itinerary), out.longest ?? null, back.longest ?? null];
          candidates.push({
            minutes: outMinutes + backMinutes,
            ...(from.fareComponents || to.fareComponents ? {
              transferFares: { outbound: from.fareComponents ?? [], inbound: to.fareComponents ?? [] },
            } : {}),
            known: journeyCost(transport).subtotal,
            lost: loss,
            ukFareGbp, ukPartyFareGbp, estimate,
            homeDeparture: helsinkiTime(from.departure),
            homeArrival: helsinkiTime(to.arrival),
            finOut: from.label, finBack: to.label, ukOut: out.mode, ukBack: back.mode,
            destinationArrival: out.arrival, destinationDeparture: back.departure,
            stayMinutes: (check.destinationDeparture - check.destinationArrival) / 60_000,
            changes: sum([from.itinerary ? from.itinerary.changes : 0, to.itinerary ? to.itinerary.changes : 0, out.changes, back.changes]),
            totalWalk: sum([from.itinerary?.walkingMetres, to.itinerary?.walkingMetres, out.walk, back.walk]),
            longestWalk: longest.some(value => value === null) ? null : Math.max(...longest.map(value => value ?? 0)),
          });
        }
      }
      const ranked = rankJourneys(candidates.map(candidate => ({ ...candidate, whole: candidate.estimate })));
      const chain = ranked.cheapest ?? ranked.fastest ?? null;
      const modes = new Map<string, NonNullable<typeof chain>>();
      for (const candidate of ranked.rows) {
        const key = JSON.stringify([candidate.finOut, candidate.ukOut, candidate.ukBack, candidate.finBack]);
        if (!modes.has(key)) modes.set(key, candidate);
      }
      const longestStay = ranked.rows.reduce<Chain | undefined>((best, candidate) =>
        !best || candidate.stayMinutes > best.stayMinutes ? candidate : best, undefined);
      const alternatives = [...new Set([ranked.fastest, ranked.balance, longestStay, ...modes.values()])]
        .filter((candidate): candidate is NonNullable<typeof chain> => candidate !== undefined && candidate !== chain);
      results.push({ offer, originAirport, airports, chain, alternatives, unavailable: !chain && partial, partial, missingOriginAccess, ...(uk?.source ? { ukSource: uk.source } : {}), ...(ukTimetableUnavailable ? { ukTimetableUnavailable } : {}) });
    } catch {
      signal.throwIfAborted();
      results.push({ offer, originAirport, airports, chain: null, unavailable: true });
    }
  }
  return results;
}

export function compareChainEstimates(a: Chain, b: Chain) {
  if (a.estimate !== null && b.estimate !== null) return a.estimate - b.estimate || a.minutes - b.minutes;
  if (a.estimate !== null) return -1;
  if (b.estimate !== null) return 1;
  return a.minutes - b.minutes;
}
