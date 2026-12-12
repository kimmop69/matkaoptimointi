import { pathToFileURL } from 'node:url';
import { Temporal } from '@js-temporal/polyfill';

const station = '53.365543,-2.272369';
const library = '52.681316,-1.933385';
const origin = 'https://api.transitous.org/api/v6/plan';
const terminalWalkMetres = 407;
const defaultWalkingLimit = 500;

export function analyseJourney(journey, direction, terminalWalk = terminalWalkMetres, walkingLimit = defaultWalkingLimit) {
  const legs = journey.legs;
  if (!Array.isArray(legs) || legs.length === 0) throw new Error('Missing legs');
  const airportLeg = direction === 'outbound' ? 0 : legs.length - 1;
  let continuous = 0;
  let longest = 0;
  let uncertain = false;

  for (const [index, leg] of legs.entries()) {
    if (leg.mode !== 'WALK') {
      continuous = 0;
      continue;
    }
    const distance = leg.distance;
    if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0) {
      uncertain = true;
    } else {
      continuous += distance;
      if (distance === 0 && leg.duration > 0) uncertain = true;
    }
    if (index === airportLeg) continuous += terminalWalk;
    longest = Math.max(longest, continuous);
  }
  longest = Math.max(longest, terminalWalk);

  return {
    departure: journey.startTime,
    arrival: journey.endTime,
    durationMinutes: Math.round(journey.duration / 60),
    longestKnownWalkMetres: longest,
    walking: longest > walkingLimit ? 'over_limit' : uncertain ? 'uncertain' : 'within_reported_limit',
    lines: legs.filter(leg => leg.mode !== 'WALK').map(leg => ({
      mode: leg.mode, line: leg.routeShortName || null, operator: leg.agencyName || null,
    })),
    price: null,
  };
}

async function probe(direction, time, walkingLimit, contact) {
  const outbound = direction === 'outbound';
  const url = new URL(origin);
  url.search = new URLSearchParams({
    fromPlace: outbound ? station : library,
    toPlace: outbound ? library : station,
    time: Temporal.Instant.from(time).toString(),
    arriveBy: String(!outbound),
  });
  const result = await fetch(url, {
    headers: { 'User-Agent': `Matkaoptimointi/0.1 (${contact})`, Accept: 'application/json' },
    signal: AbortSignal.timeout(25_000),
    redirect: 'error',
  });
  if (!result.ok) throw new Error(`Transitous ${direction}: HTTP ${result.status}`);
  const body = await result.json();
  if (!Array.isArray(body.itineraries)) throw new Error(`Transitous ${direction}: unexpected response`);
  return body.itineraries.map(journey => analyseJourney(journey, direction, terminalWalkMetres, walkingLimit));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [outboundTime, returnTime, limit = String(defaultWalkingLimit)] = process.argv.slice(2);
  if (!outboundTime || !returnTime) {
    throw new Error('Pass the earliest station departure and latest station arrival as ISO timestamps with offsets.');
  }
  const walkingLimit = Number(limit);
  if (walkingLimit !== 500 && walkingLimit !== 750) throw new Error('Use a walking limit of 500 or 750 metres.');
  const contact = process.env.TRANSITOUS_CONTACT?.trim();
  if (!contact) throw new Error('Set TRANSITOUS_CONTACT to an email address or website for this application.');
  const [outbound, returning] = await Promise.all([
    probe('outbound', outboundTime, walkingLimit, contact), probe('return', returnTime, walkingLimit, contact),
  ]);
  console.log(JSON.stringify({
    sources: ['https://transitous.org/sources/', 'https://www.openstreetmap.org/copyright'],
    walkingLimitMetres: walkingLimit,
    walkingCaveat: 'The 407 m terminal walk is added conservatively to the airport-end walking leg. Station and terminal routing may overlap. Unreported station walking may affect the result.',
    outbound, return: returning,
  }, null, 2));
}
