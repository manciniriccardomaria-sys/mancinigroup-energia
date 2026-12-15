"use client";

import { useMemo, useState } from "react";
import { activeFrontlineOffers, defaultFrontlineVolume, estimateFrontlineSplit } from "@/lib/frontline-commission-estimate";
import { formatEuro } from "@/lib/normalize";
import type { StoreData } from "@/lib/types";

type Props = Pick<StoreData, "managedOffers" | "agencyCommissionTariffs"> & { date: string };

export function FrontlineCommissionView({ managedOffers, agencyCommissionTariffs, date }: Props) {
  const [supplier, setSupplier] = useState("");
  const [commodity, setCommodity] = useState("");
  const [volumes, setVolumes] = useState<Record<string, string>>({});
  const offers = useMemo(() => activeFrontlineOffers(managedOffers, agencyCommissionTariffs, date)
    .sort((a, b) => a.supplier.localeCompare(b.supplier) || a.tariff.offerEasy.localeCompare(b.tariff.offerEasy, "it", { numeric: true })),
  [managedOffers, agencyCommissionTariffs, date]);
  const visible = offers.filter(row => (!supplier || row.supplier === supplier) &&
    (!commodity || row.tariff.commodity === commodity));

  return <section className="panel" aria-labelledby="frontline-commission-title">
    <h2 id="frontline-commission-title">Offerte attive e gettoni frontline</h2>
    <p className="muted-text">Stime per POD/PDR con due anni di fornitura regolare, IVA, bonus SEPA e Opzione Post esclusi. Puoi cambiare il consumo annuo di ogni offerta.</p>
    <div className="agency-fields agency-filters">
      <label><span id="frontline-supplier">Fornitore</span><select aria-labelledby="frontline-supplier" value={supplier} onChange={event => setSupplier(event.target.value)}>
        <option value="">Tutti</option><option>Alperia</option><option>MET</option>
      </select></label>
      <label><span id="frontline-commodity">Fornitura</span><select aria-labelledby="frontline-commodity" value={commodity} onChange={event => setCommodity(event.target.value)}>
        <option value="">Tutte</option><option value="luce">Luce</option><option value="gas">Gas</option>
      </select></label>
    </div>
    <div className="table-wrap" role="region" aria-label="Stime per offerta" tabIndex={0}>
      <table className="agency-data frontline-commission-table">
        <colgroup span={2} /><colgroup span={3} /><colgroup span={3} />
        <thead>
          <tr>
            <th scope="col" rowSpan={2}>Offerta</th><th scope="col" rowSpan={2}>Consumo annuo</th>
            <th scope="colgroup" colSpan={3}>1° anno</th><th scope="colgroup" colSpan={3}>2° anno</th>
          </tr>
          <tr>
            <th scope="col">Agenzia</th><th scope="col">Frontline</th><th scope="col">Residuo agenzia</th>
            <th scope="col">Agenzia</th><th scope="col">Frontline</th><th scope="col">Residuo agenzia</th>
          </tr>
        </thead>
        <tbody>
          {visible.map(({ tariff, supplier, offer }) => {
            const unit = tariff.commodity === "luce" ? "kWh" : "Smc";
            const initialVolume = defaultFrontlineVolume(tariff, offer);
            const value = volumes[tariff.code] ?? String(initialVolume);
            const annualVolume = Number(value);
            const validVolume = value !== "" && Number.isFinite(annualVolume) && annualVolume >= 0;
            const estimate = offer && validVolume ? estimateFrontlineSplit(offer, annualVolume) : undefined;
            return <tr key={tariff.code}>
              <th scope="row">{tariff.offerEasy}
                <small className="muted-text">{supplier} · {tariff.commodity === "luce" ? "Luce" : "Gas"} · {tariff.customerType === "RES" ? "Residenziale" : "Business"}</small>
                {offer && <small className="muted-text">{offer.source}</small>}
                {estimate?.warnings.map(warning => <small className="agency-warning" key={warning}>{warning}</small>)}
              </th>
              <td>{offer && <div className="frontline-volume">
                <input type="number" min={0} step="any" value={value}
                  aria-label={`Consumo annuo ${tariff.offerEasy} (${unit})`}
                  onChange={event => {
                    const value = event.currentTarget.value;
                    setVolumes(previous => ({ ...previous, [tariff.code]: value }));
                  }} />
                <span>{unit}</span>
              </div>}</td>
              {estimate ? [estimate.first, estimate.second].map((year, index) =>
                <CommissionYear key={index} {...year} />) :
                <td colSpan={6}>{offer ? "Inserisci un consumo valido" : "Provvigione d’agenzia da confermare"}</td>}
            </tr>;
          })}
          {!visible.length && <tr><td className="empty-state" colSpan={8}>Nessuna offerta attiva per i filtri selezionati.</td></tr>}
        </tbody>
      </table>
    </div>
    <details className="agency-scenario-extra">
      <summary>Come sono calcolati i gettoni proposti</summary>
      <ul>
        <li>Residenziale al 1° anno. Gettone di 10 € da 20 €, 15 € da 30 €, 20 € da 37,50 € e 25 € da 50 € di provvigione d’agenzia.</li>
        <li>Residenziale al 2° anno. Gettone di 10 € da 30 € di provvigione d’agenzia.</li>
        <li>Business e condomìni. Per ciascun anno, il 30% della provvigione d’agenzia da 30 € in su, arrotondato per difetto a multipli di 5 €, fino a 100 €.</li>
        <li>La proposta prevede almeno 10 mesi di fornitura attiva e una liquidazione basata sull’incassato, dopo eventuali storni e conguagli. Il residuo è prima dei costi interni.</li>
      </ul>
      <p className="muted-text">Per MET il calcolo usa il catalogo provvigionale d’agenzia. Il prospetto originario riporta 5 € in meno sul gettone per Family, Home e 4Home. Per Family il gettone frontline resta a 10 € in attesa di conferma dall’estratto.</p>
    </details>
  </section>;
}

function CommissionYear({ agency, frontline, remainder }: { agency: number; frontline: number; remainder: number }) {
  return <><td>{formatEuro(agency)}</td><td>{formatEuro(frontline)}</td><td><strong>{formatEuro(remainder)}</strong></td></>;
}
