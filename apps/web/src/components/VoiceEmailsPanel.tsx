"use client";

import { useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { fill } from "@/lib/site-text/format";

export default function VoiceEmailsPanel({ initialWaiting }: { initialWaiting: number }) {
  const t = useUiText().adminTables.voiceEmails;
  const [waiting, setWaiting] = useState(initialWaiting);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function sendNow() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/voice-emails", { method: "POST" }).catch(() => null);
      if (!response?.ok) {
        setMessage({ text: t.failed, error: true });
        return;
      }
      const body = (await response.json()) as { sent: number; waiting: number };
      setWaiting(body.waiting);
      setMessage({ text: fill(t.sent, { n: body.sent }), error: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10">
      <h2 className="mb-1 font-medium">{t.title}</h2>
      <p className="text-muted-foreground mb-3 text-sm">{t.lede}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>{waiting === 0 ? t.none : fill(t.waiting, { n: waiting })}</span>
        <Button size="sm" variant="outline" disabled={busy || waiting === 0} onClick={sendNow}>
          {t.send}
        </Button>
        {message && (
          <span role={message.error ? "alert" : "status"} className={message.error ? "text-destructive" : "text-muted-foreground"}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}
