export const ukAirports = {
  MAN: 'Manchester',
  BHX: 'Birmingham',
  LHR: 'London Heathrow',
  LGW: 'London Gatwick',
  STN: 'London Stansted',
  LTN: 'London Luton',
  LCY: 'London City',
  SEN: 'London Southend',
  EMA: 'East Midlands',
  EDI: 'Edinburgh',
  BRS: 'Bristol',
} as const;

export type UkAirport = keyof typeof ukAirports;
export const londonAirports = ['LHR', 'LGW', 'STN', 'LTN', 'LCY', 'SEN'] as const;
export const burntwoodAirports = ['MAN', 'BHX', 'EMA', ...londonAirports] as const;
export type BurntwoodAirport = typeof burntwoodAirports[number];
export const servesBurntwood = (airport: UkAirport): airport is BurntwoodAirport =>
  burntwoodAirports.some(code => code === airport);

// Finnish airports with published international services, plus Tallinn by ferry.
export const originAirports = {
  HEL: 'Helsinki-Vantaa', TMP: 'Tampere-Pirkkala', TKU: 'Turku', VAA: 'Vaasa',
  MHQ: 'Maarianhamina', OUL: 'Oulu', KEM: 'Kemi-Tornio', RVN: 'Rovaniemi', KTT: 'Kittilä',
  IVL: 'Ivalo', KAO: 'Kuusamo', TLL: 'Tallinn',
} as const;
export type OriginAirport = keyof typeof originAirports;

export type AirportPair = { outboundAirport: UkAirport; returnAirport: UkAirport };
export type RoutedFlightOffer = FlightOffer & AirportPair & { originAirport: OriginAirport };

export function flightAirportPairs(airports: UkAirport[], mixed: boolean): AirportPair[] {
  const destinations = [...new Set(airports)];
  const same = destinations.map(airport => ({ outboundAirport: airport, returnAirport: airport }));
  if (!mixed) return same;
  return [...same, ...destinations.flatMap(outboundAirport => destinations
    .filter(returnAirport => outboundAirport !== returnAirport)
    .map(returnAirport => ({ outboundAirport, returnAirport })))];
}

export type FlightLeg = {
  departure: string;
  arrival: string;
  minutes: number;
  numbers: string[];
};

export type FlightOffer = {
  outbound: FlightLeg;
  inbound: FlightLeg;
  price: { amount: number; currency: string; status: string } | null;
};

export type FlightResult = { offers: FlightOffer[]; observedAt: string | null };
