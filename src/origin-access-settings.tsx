import { originAirports, type OriginAirport } from './flight-model';
import type { FerryTransfer, OriginAccess } from './origin-transfer';
import { nonNegative } from './transfer-cost';

const blankFerry: FerryTransfer = { departure: '', arrival: '', toPort: null, fromPort: null, checkIn: 45, fare: null };
const blankGround = { outMinutes: null, backMinutes: null, outFare: null, backFare: null };

export function OriginAccessSettings({ origins, values, onChange, fi }: {
  origins: OriginAirport[];
  values: Partial<Record<OriginAirport, OriginAccess>>;
  onChange: (airport: OriginAirport, access: OriginAccess) => void;
  fi: boolean;
}) {
  return origins.filter(airport => airport !== 'HEL').map(airport => {
    const access = values[airport];
    const ground = access && !('outbound' in access) ? access : blankGround;
    const ferry = access && 'outbound' in access ? access : { outbound: blankFerry, inbound: blankFerry };
    return <details key={airport} className="transfer-settings">
      <summary>{originAirports[airport]} · {fi ? 'Liitynnän manuaaliset tiedot' : 'Manual transfer details'}</summary>
      {airport === 'TLL' ? <>
        <p className="note">{fi
          ? 'Käytä valitun laivavuoron paikallisaikoja. Satamasiirtymissä huomioi odotus, kävely ja laivasta poistuminen. Anna hinta koko seurueelle, laiva ja siirtymät yhteensä.'
          : 'Use the sailing’s local times. Include waiting, walking and disembarkation in port transfer times. Enter the whole party’s ferry and transfer cost.'} <a
          href="https://www.portofhelsinki.fi/matkustajille/matkustajatietoa/lahtevat-ja-saapuvat-matkustajalaivat/"
          target="_blank" rel="noreferrer">{fi ? 'Laiva-aikataulut' : 'Ferry timetables'}</a></p>
        {(['outbound', 'inbound'] as const).map(direction => <fieldset key={direction} className="fields">
          <legend>{direction === 'outbound' ? 'Helsinki–Tallinn' : 'Tallinn–Helsinki'}</legend>
          {([
            ['departure', fi ? 'Laivan lähtö' : 'Ferry departure'],
            ['arrival', fi ? 'Laivan saapuminen' : 'Ferry arrival'],
            ['toPort', fi ? 'Matka lähtösatamaan (min)' : 'Travel to port (min)'],
            ['fromPort', fi ? 'Matka saapumissatamasta (min)' : 'Travel from port (min)'],
            ['checkIn', fi ? 'Varaus ennen laivan lähtöä (min)' : 'Time at port before departure (min)'],
            ['fare', fi ? 'Laiva ja siirtymät (€)' : 'Ferry and transfers (€)'],
          ] as const).map(([field, label]) => {
            const dated = field === 'departure' || field === 'arrival';
            return <label key={field}>{label}<input type={dated ? 'datetime-local' : 'text'} inputMode={dated ? undefined : 'decimal'}
              value={ferry[direction][field] ?? ''} onChange={event => {
                const value = event.target.value;
                onChange(airport, { ...ferry, [direction]: { ...ferry[direction], [field]: dated ? value : nonNegative(value) } });
              }} /></label>;
          })}
        </fieldset>)}
      </> : <div className="fields">{([
        ['outMinutes', fi ? 'Kotoa terminaaliin (min)' : 'Home to terminal (min)'],
        ['backMinutes', fi ? 'Terminaalista kotiin (min)' : 'Terminal to home (min)'],
        ['outFare', fi ? 'Menon seuruehinta (€)' : 'Outbound party cost (€)'],
        ['backFare', fi ? 'Paluun seuruehinta (€)' : 'Return party cost (€)'],
      ] as const).map(([field, label]) => <label key={field}>{label}<input inputMode="decimal" value={ground[field] ?? ''}
        onChange={event => onChange(airport, { ...ground, [field]: nonNegative(event.target.value) })} /></label>)}</div>}
    </details>;
  });
}
