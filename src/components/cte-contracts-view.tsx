"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import styles from "./cte-contracts-view.module.css";
import { cteCatalog as catalog, type CteOffer } from "@/lib/quote-cte";
import { selectableQuoteOffers } from "@/lib/quote-calculator";
import type { ManagedOffer } from "@/lib/offers";
import { CteDocumentButton } from "./cte-document-button";

const providers = [
  { id: "met", label: "MET Energia Italia" },
  { id: "alperia", label: "Alperia Felix" }
] as const;

const audiences = [
  { id: "residenziale", label: "Residenziale" },
  { id: "business", label: "Business" }
] as const;

const prices = [
  { id: "fisso", label: "Prezzo fisso" },
  { id: "variabile", label: "Prezzo variabile" },
  { id: "misto", label: "Prezzo misto" }
] as const;

const commodities = [
  { id: "luce", label: "Luce" },
  { id: "gas", label: "Gas" }
] as const;

type Provider = typeof providers[number]["id"];
type Audience = typeof audiences[number]["id"];
type Offer = CteOffer;

function DocumentLink({ provider, file, label, title }: {
  provider: Provider;
  file: string;
  label: string;
  title?: string;
}) {
  return <CteDocumentButton provider={provider} file={file} label={label} title={title} className={styles.documentLink} />;
}

function OfferDocuments({ offer, provider }: { offer: Offer; provider: Provider }) {
  return (
    <li className={styles.offer}>
      <div className={styles.offerHeading}>
        <div>
          <strong>{offer.name}</strong>
          <small>{offer.validUntil
            ? `Valida fino al ${offer.validUntil.split("-").reverse().join("/")}`
            : `Valida dal ${offer.validFrom.split("-").reverse().join("/")}`}</small>
        </div>
        {offer.documents.length === 1 && (
          <DocumentLink provider={provider} file={offer.documents[0].file} label="CTE PDF" title={`CTE PDF · ${offer.name}`} />
        )}
      </div>
      {offer.documents.length > 1 && (
        <details className={styles.zones}>
          <summary><ChevronDown size={16} aria-hidden="true" /> CTE per ambito tariffario</summary>
          <ul className={styles.zoneLinks}>
            {offer.documents.map((document) => (
              <li key={document.file}>
                <DocumentLink
                  provider={provider}
                  file={document.file}
                  label={document.zone ?? "CTE PDF"}
                  title={`CTE PDF · ${offer.name}${document.zone ? ` · ${document.zone}` : ""}`}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
      {offer.enrollmentForm && <DocumentLink provider={provider} file={offer.enrollmentForm} label="Modulo di adesione CER" />}
    </li>
  );
}

export function CteContractsView({ offers }: { offers: ManagedOffer[] }) {
  const [audience, setAudience] = useState<Audience>("residenziale");
  const selectableCodes = new Set(commodities.flatMap(({ id }) =>
    selectableQuoteOffers(id, offers.filter((offer) => offer.pricingType === "fixed")).concat(
      selectableQuoteOffers(id, offers.filter((offer) => offer.pricingType !== "fixed"))
    ).map(({ code }) => code)
  ));
  const activeOffers = catalog.offers.filter((offer) =>
    selectableCodes.has(offer.code) && offer.audience === audience
  );
  const visiblePrices = prices.filter(({ id }) => activeOffers.some((offer) => offer.price === id));

  return (
    <div className={styles.catalog}>
      <fieldset className={styles.audience}>
        <legend>Tipo di clientela</legend>
        <div className={styles.audienceOptions}>
          {audiences.map(({ id, label }) => (
            <label key={id}>
              <input type="radio" name="cte-audience" value={id} checked={audience === id} onChange={() => setAudience(id)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className={styles.providers}>
        {providers.map((provider) => {
          const contract = catalog.contracts.find((item) => item.provider === provider.id && item.audience === audience);
          const offers = activeOffers.filter((offer) => offer.provider === provider.id);
          return (
            <section key={provider.id} className={`panel ${styles.provider}`} aria-labelledby={`cte-${provider.id}`}>
              <h2 id={`cte-${provider.id}`}>{provider.label}</h2>
              {contract && (
                <div className={styles.contract}>
                  <h3>Modello di contratto</h3>
                  <DocumentLink provider={provider.id} file={contract.file} label={contract.name} />
                  <small>Modulo PDF compilabile per luce e gas</small>
                </div>
              )}
              {offers.length === 0 && <p className={styles.empty}>Nessuna CTE per le offerte selezionabili.</p>}
              {visiblePrices.map((price) => {
                const priceOffers = offers.filter((offer) => offer.price === price.id);
                if (!priceOffers.length) return null;
                return (
                  <section key={`${audience}-${price.id}`} className={styles.priceGroup}>
                    <h3>{price.label}</h3>
                    {commodities.map((commodity) => {
                      const commodityOffers = priceOffers.filter((offer) => offer.commodity === commodity.id);
                      if (!commodityOffers.length) return null;
                      return (
                        <div key={commodity.id} className={styles.commodity}>
                          <h4>{commodity.label}</h4>
                          <ul className={styles.offers}>
                            {commodityOffers.map((offer) => <OfferDocuments key={offer.name} offer={offer} provider={provider.id} />)}
                          </ul>
                        </div>
                      );
                    })}
                  </section>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
