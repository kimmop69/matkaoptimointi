import { useState } from 'react';
import { effectiveGbpRate, type GbpRate } from './gbp';

const fi = {
  title: 'Puntahinnat ja maksukulut',
  help: 'Merkitse puntahinta muodossa £37,40. Pelkkä luku tarkoittaa euroja. Voit antaa oman maksukurssin tai hakea EKP:n viitekurssin ja syöttää korttisi valuuttalisän.',
  fetch: 'Hae EKP:n viitekurssi', loading: 'Haetaan kurssia…', failed: 'Viitekurssia ei saatu. Voit syöttää oman maksukurssin.',
  manual: 'Oma maksukurssi (1 GBP euroina, sisältää valuuttalisän)', fee: 'Kortin valuuttalisä (%)',
  noTotal: 'Puntahinta jää avoimeksi, kunnes maksukurssi tai viitekurssi ja valuuttalisä ovat tiedossa. Syötä 0 %, jos kortilla ei ole valuuttalisää.',
  reference: 'EKP:n viitekurssi', estimate: 'Laskelmassa käytetty kurssi', source: 'EKP:n päivittäiset viitekurssit',
  note: 'Viitekurssiin perustuva muunnos on arvio. Lisää mahdollinen kiinteä maksukulu matkan muihin kuluihin.',
};
const en: typeof fi = {
  title: 'Sterling prices and payment charges',
  help: 'Enter sterling prices as £37.40. A number on its own means euros. Enter your effective payment rate or fetch the ECB reference rate and enter your card’s currency markup.',
  fetch: 'Get the ECB reference rate', loading: 'Fetching the rate…', failed: 'The reference rate was unavailable. You can enter your own rate.',
  manual: 'Your payment rate (1 GBP in euros, including markup)', fee: 'Card currency markup (%)',
  noTotal: 'Sterling prices remain unknown without a payment rate, or a reference rate and markup. Enter 0% if your card has no markup.',
  reference: 'ECB reference rate', estimate: 'Rate used in the comparison', source: 'ECB daily reference rates',
  note: 'Conversions based on the reference rate are estimates. Add any fixed payment fee to the other journey costs.',
};
const source = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';

export function GbpSettings({ language, onRate }: { language: 'fi' | 'en-GB'; onRate: (rate: number | null) => void }) {
  const words = language === 'fi' ? fi : en;
  const [reference, setReference] = useState<GbpRate | null>(null);
  const [manual, setManual] = useState('');
  const [fee, setFee] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const rate = effectiveGbpRate(manual, reference, fee);
  const display = (amount: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 6 }).format(amount);

  async function load() {
    setStatus('loading');
    try {
      const response = await fetch('/api/rates/gbp');
      if (!response.ok) throw new Error('GBP rate unavailable');
      const result = await response.json() as GbpRate;
      setReference(result);
      onRate(effectiveGbpRate(manual, result, fee));
      setStatus('idle');
    } catch {
      setStatus('failed');
    }
  }

  return <details className="transfer-settings">
    <summary>{words.title}</summary>
    <p className="note">{words.help}</p>
    <fieldset disabled={status === 'loading'}>
      <div className="fields journey-times">
        <label>{words.manual}<input inputMode="decimal" value={manual} onChange={event => {
          const value = event.target.value;
          setManual(value);
          onRate(effectiveGbpRate(value, reference, fee));
        }} /></label>
        <label>{words.fee}<input inputMode="decimal" value={fee} onChange={event => {
          const value = event.target.value;
          setFee(value);
          onRate(effectiveGbpRate(manual, reference, value));
        }} /></label>
      </div>
      <button className="transfer-run" type="button" onClick={load}>{words.fetch}</button>
    </fieldset>
    {status !== 'idle' && <p role="status">{status === 'loading' ? words.loading : words.failed}</p>}
    {reference && <p>{words.reference} {reference.date} · 1 £ = {display(reference.eurPerGbp)} €</p>}
    <p className="note">{rate === null ? words.noTotal : `${words.estimate} 1 £ = ${display(rate)} €. ${words.note}`} <a href={source} target="_blank" rel="noreferrer">{words.source}</a></p>
  </details>;
}
