"use client";

import { Loader2, X } from "lucide-react";
import { useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import type { VoiceOffer } from "@/lib/voice-offers/store";

import { errorText } from "./activity";
import { send, useWorkbench, useWorkbenchPlace } from "./context";
import ErrorText from "./ErrorText";
import InlineConfirm from "./InlineConfirm";
import PlayButton from "./PlayButton";

function Offer({ offer }: { offer: VoiceOffer }) {
  const t = useUiText().voiceDesign;
  const { viewer, dropOffer } = useWorkbench();
  const place = useWorkbenchPlace();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function dismiss() {
    setBusy(true);
    setError(null);
    try {
      await send(withLang(place, `/api/voices/offers/${offer.id}`), { method: "DELETE" });
      dropOffer(offer.slot, offer.id);
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <li className="vd-offer">
      <PlayButton
        live
        clip={{ src: withLang(place, `/api/voices/offers/audio/${offer.sha256}`), title: offer.slot, meta: fill(t.offerBy, { name: offer.by }), subtitle: offer.prompt }}
      >
        {t.offerPlay}
      </PlayButton>
      <div className="vd-offer-about">
        <p>
          {fill(t.offerBy, { name: offer.by })}
          {offer.email ? (
            <>
              {" · "}
              <a className="vd-link" href={`mailto:${offer.email}`}>
                {offer.email}
              </a>
            </>
          ) : null}
          {" · "}
          {/* The day as stored, so the server and the browser write the same one. */}
          <time dateTime={offer.createdAt}>{offer.createdAt.slice(0, 10)}</time>
        </p>
        {offer.link ? (
          <p>
            <a className="vd-link" href={offer.link} target="_blank" rel="noopener noreferrer">
              {t.offerLink}
            </a>{" "}
            <span className="vd-muted">{fill(t.offerLinkHelp, { button: t.pickVoice })}</span>
          </p>
        ) : (
          <p className="vd-muted">{t.offerNoLink}</p>
        )}
        {offer.prompt ? <p className="vd-offer-prompt">{offer.prompt}</p> : null}
        {error ? <ErrorText message={error} /> : null}
      </div>
      {viewer.designs ? (
        <InlineConfirm
          question={t.offerDismissConfirm}
          label={t.offerDismiss}
          open={asking}
          working={busy}
          disabled={busy}
          Icon={X}
          onCancel={() => setAsking(false)}
          onConfirm={() => void dismiss()}
          trigger={
            <button type="button" className="bs-btn bs-btn-text" onClick={() => setAsking(true)}>
              <X size={14} aria-hidden="true" />
              {t.offerDismiss}
            </button>
          }
        />
      ) : null}
    </li>
  );
}

/** Voices players designed for this slot and sent from /listen, to hear beside its own versions. */
export default function Offers({ offers }: { offers: VoiceOffer[] }) {
  const t = useUiText().voiceDesign;
  return (
    <ul className="vd-offers" aria-label={t.offers}>
      {offers.map((offer) => (
        <Offer key={offer.id} offer={offer} />
      ))}
    </ul>
  );
}
