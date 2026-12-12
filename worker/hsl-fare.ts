import type { Fare, Search } from '../src/model';

const zonesBySize: Record<string, number> = {
  AB: 0, BC: 0, CD: 0, DE: 0,
  ABC: 1, BCD: 1, CDE: 1,
  ABCD: 2, BCDE: 2,
  ABCDE: 3,
};

const tariffs = [
  {
    from: '2026-06-02',
    through: '2026-12-31',
    adultCents: [330, 450, 500, 610],
    childCents: [165, 225, 250, 305],
    source: 'https://www.hsl.fi/liput-ja-hinnat/kertaliput/kertalipun-hinta',
  },
  {
    from: '2027-01-01',
    through: '2027-12-31',
    adultCents: [335, 460, 510, 620],
    childCents: [165, 225, 250, 305],
    source: 'https://staticfiles.hsl.fi/globalassets/julkaisuarkisto/2026/lippujen-hinnat_a4_01012027_fi.pdf',
  },
];

export type FareProductUse = {
  id?: unknown;
  product?: { id?: unknown; name?: unknown; riderCategory?: { id?: unknown } | null; medium?: { id?: unknown } | null; price?: { amount?: unknown; currency?: { code?: unknown } } } | null;
};

const travelDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit',
});

function knownSingleTicket(fares: FareProductUse[] | null | undefined) {
  if (!Array.isArray(fares) || fares.length !== 1) return null;
  const fare = fares[0];
  const product = fare?.product;
  if (typeof fare?.id !== 'string' || !fare.id || typeof product?.id !== 'string' || product.name !== 'regular') {
    return null;
  }
  const zones = /^HSL:([A-E]+)$/.exec(product.id)?.[1];
  if (!zones || !Object.hasOwn(zonesBySize, zones)) return null;
  return { useId: fare.id, zones };
}

export function priceHslSingleTicket(
  transitTickets: Array<FareProductUse[] | null | undefined>,
  firstBoardingTime: string,
  party: Pick<Search, 'adults' | 'childAges'>,
): Fare {
  const unknown = { status: 'unknown', amountEur: null } as const;
  const firstTicket = knownSingleTicket(transitTickets[0]);
  if (!firstTicket) return unknown;
  if (transitTickets.some(fares => {
    const ticket = knownSingleTicket(fares);
    return ticket?.useId !== firstTicket.useId || ticket.zones !== firstTicket.zones;
  })) return unknown;

  const date = travelDate.format(new Date(firstBoardingTime));
  const tariff = tariffs.find(({ from, through }) => from <= date && date <= through);
  if (!tariff) return unknown;

  const zoneIndex = zonesBySize[firstTicket.zones];
  const payingChildren = party.childAges.filter(age => age >= 7).length;
  return {
    status: 'published_tariff',
    amountEur: (party.adults * tariff.adultCents[zoneIndex] + payingChildren * tariff.childCents[zoneIndex]) / 100,
    zones: firstTicket.zones,
    source: tariff.source,
  };
}
