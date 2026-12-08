"use client";

import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { withLang } from "@/lib/lang";
import { DONATION_URL_MAX, donationUrl } from "@/lib/pack-donations/url";
import { send } from "@/lib/send";

/** The team's donation link for its packs in the page's language, below the release cards. */
export default function PackDonation({ initial }: { initial: string | null }) {
  const t = useUiText().releases.donation;
  const place = usePlace();
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);

  async function save(url: string | null) {
    setBusy(true);
    setNote(null);
    const result = await send(withLang(place, "/api/releases/donation"), "PUT", { url });
    setBusy(false);
    if (!result.ok) return setNote({ error: true, text: result.error });
    const stored = (result.body as { url?: string | null } | null)?.url ?? null;
    setSaved(stored);
    setText(stored ?? "");
    setNote({ error: false, text: t.saved });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (text.trim() === "") return void save(null);
    const url = donationUrl(text);
    if (!url) return setNote({ error: true, text: t.invalid });
    void save(url);
  }

  const changed = text.trim() !== (saved ?? "");
  return (
    <section aria-labelledby="pack-donation" className="bg-card mt-5 rounded-lg border p-4">
      <h2 id="pack-donation" className="font-semibold">
        {t.title}
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">{t.lede}</p>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          type="url"
          inputMode="url"
          aria-labelledby="pack-donation"
          aria-invalid={note?.error || undefined}
          placeholder="https://ko-fi.com/…"
          maxLength={DONATION_URL_MAX}
          value={text}
          disabled={busy}
          onChange={(event) => {
            setText(event.target.value);
            setNote(null);
          }}
          className="min-w-64 flex-1"
        />
        <Button type="submit" disabled={busy || !changed}>
          {t.save}
        </Button>
        {saved && (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>
            {t.remove}
          </Button>
        )}
      </form>
      {note && (
        <p role={note.error ? "alert" : "status"} className={note.error ? "text-destructive mt-2 text-sm" : "text-muted-foreground mt-2 text-sm"}>
          {note.text}
        </p>
      )}
    </section>
  );
}
