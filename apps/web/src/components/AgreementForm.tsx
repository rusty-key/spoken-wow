"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DAY_TIME, useLocalDates } from "@/components/useLocalDates";
import type { Agreement } from "@/lib/agreement/store";
import { REMOVAL_DAYS } from "@/lib/agreement/text";
import type { Lang } from "@/lib/lang";
import { send } from "@/lib/send";

type Props = {
  /** The hash of the text on the page, sent back so the server knows which words were read. */
  sha256: string;
  /** The page's language, which decided the translation shown. */
  lang: Lang;
  /** The account's address, which the agreement names unless the actor proves another. */
  email: string;
  defaultCredit: string;
  standing: Agreement | null;
  latest: Agreement | null;
  /** Where to send the actor once accepted, when they came here from an upload. */
  next: string | null;
};


/** Accepting the agreement, or, once accepted, its record, a fresh copy and withdrawing. */
export default function AgreementForm({ sha256, lang, email, defaultCredit, standing, latest, next }: Props) {
  const router = useRouter();
  const format = useLocalDates();
  const when = (iso: string) => format(iso, DAY_TIME);
  const [legalName, setLegalName] = useState("");
  const [creditName, setCreditName] = useState(defaultCredit);
  const [adult, setAdult] = useState(false);
  const [accept, setAccept] = useState(false);
  // A new version would otherwise name the account's address again, and notices would stop
  // reaching the one the actor chose and proved before.
  const proven = latest && latest.email.toLowerCase() !== email.toLowerCase() ? latest.email : null;
  const [otherEmail, setOtherEmail] = useState<string | null>(proven);
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const [note, setNote] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await send("/api/agreement", "POST", {
      legalName,
      creditName,
      adult,
      accept,
      sha256,
      lang,
      ...(otherEmail === null ? {} : { email: otherEmail, emailCode }),
    });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    if (next) return router.push(next);
    router.refresh();
  }

  async function sendCode() {
    if (!otherEmail) return;
    setBusy(true);
    setError(null);
    const result = await send("/api/agreement/email-code", "POST", { email: otherEmail });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setCodeSentTo(otherEmail);
    setEmailCode("");
  }

  async function withdraw() {
    setBusy(true);
    setError(null);
    const result = await send("/api/agreement", "DELETE", { note });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setWithdrawing(false);
    router.refresh();
  }

  async function copy() {
    setBusy(true);
    const result = await send("/api/agreement/copy", "POST");
    setBusy(false);
    setMessage(result.ok ? `A copy is on its way to ${latest?.email ?? email}.` : result.error);
  }

  const codeSent = codeSentTo === otherEmail;
  const emailReady =
    otherEmail === null ||
    otherEmail.trim().toLowerCase() === proven?.toLowerCase() ||
    (codeSent && emailCode.trim().length > 0);

  const failure = error && (
    <p role="alert" className="text-destructive text-sm">
      {error}
    </p>
  );

  // An acceptance of an earlier version still licenses the uploads made under it, so it can be
  // withdrawn and copied until it is, whether or not the current version has been accepted.
  const inForce = standing ?? (latest && !latest.withdrawnAt ? latest : null);
  const actions = inForce && (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href="/api/agreement/pdf" download>
            Download PDF
          </a>
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void copy()}>
          Email me my copy
        </Button>
        {!withdrawing && (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setWithdrawing(true)}>
            Withdraw
          </Button>
        )}
      </div>
      {message && <p className="text-muted-foreground">{message}</p>}
      {withdrawing && (
        <div className="flex flex-col gap-2 rounded-md border p-3">
          <p>
            Withdrawing ends your involvement. You cannot upload again until you accept again. Your recordings are
            removed and replaced in the next update, or within {REMOVAL_DAYS} days. Copies players already downloaded cannot be
            recalled.
          </p>
          <textarea
            aria-label="Note for the project (optional)"
            placeholder="Anything the project should know, such as keeping or removing your name in the credits (optional)"
            maxLength={2000}
            className="border-input bg-background min-h-20 rounded-md border px-3 py-2"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex gap-2">
            <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void withdraw()}>
              Withdraw from the agreement
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setWithdrawing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  if (standing) {
    return (
      <div className="flex max-w-xl flex-col gap-3 text-sm">
        <p>
          You accepted this agreement on <strong>{when(standing.acceptedAt)}</strong> as{" "}
          <strong>{standing.legalName}</strong>, credited as <strong>{standing.creditName}</strong>. Your uploads are
          licensed under it.
        </p>
        {actions}
        {failure}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3 text-sm">
      {latest?.withdrawnAt && (
        <p className="text-muted-foreground">
          You withdrew on {when(latest.withdrawnAt)}. Accept again to upload.{" "}
          <a href="/api/agreement/pdf" download className="text-foreground underline underline-offset-2">
            Download the copy you signed
          </a>
        </p>
      )}
      {inForce && (
        <div className="flex flex-col gap-3 rounded-md border p-3">
          <p>
            The agreement has changed since you accepted version {inForce.version} on {when(inForce.acceptedAt)}. Your
            earlier uploads stay licensed under it. Accept the new version below to keep uploading, or withdraw.
          </p>
          {actions}
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span>Legal name</span>
        <Input required maxLength={200} value={legalName} onChange={(event) => setLegalName(event.target.value)} />
        <span className="text-muted-foreground text-xs">Kept private. Only you and the project see it.</span>
      </label>
      <label className="flex flex-col gap-1">
        <span>Credit me as</span>
        <Input required maxLength={200} value={creditName} onChange={(event) => setCreditName(event.target.value)} />
        <span className="text-muted-foreground text-xs">Shown in the packs and the credits.</span>
      </label>
      {otherEmail === null ? (
        <p>
          <span className="text-muted-foreground">Email:</span> {email}{" "}
          <button type="button" className="text-muted-foreground underline underline-offset-2" onClick={() => setOtherEmail("")}>
            Use a different address
          </button>
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span>Email for the agreement</span>
            <div className="flex gap-2">
              <Input
                type="email"
                required
                maxLength={254}
                value={otherEmail}
                onChange={(event) => setOtherEmail(event.target.value)}
              />
              <Button type="button" variant="outline" disabled={busy || !otherEmail.trim()} onClick={() => void sendCode()}>
                {codeSentTo ? "Send a new code" : "Send code"}
              </Button>
            </div>
            <span className="text-muted-foreground text-xs">
              Notices and your signed copy go here.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => {
                  setOtherEmail(null);
                  setCodeSentTo(null);
                }}
              >
                Use {email} instead
              </button>
            </span>
          </label>
          {codeSent && (
            <label className="flex flex-col gap-1">
              <span>Code from the email sent to {codeSentTo}</span>
              <Input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={9}
                value={emailCode}
                onChange={(event) => setEmailCode(event.target.value)}
              />
            </label>
          )}
        </div>
      )}
      <label className="flex items-start gap-2">
        <Checkbox checked={adult} onCheckedChange={(value) => setAdult(value === true)} className="mt-0.5" />
        <span>I am 18 or older.</span>
      </label>
      <label className="flex items-start gap-2">
        <Checkbox checked={accept} onCheckedChange={(value) => setAccept(value === true)} className="mt-0.5" />
        <span>I have read the agreement above and accept it. This counts as my signature.</span>
      </label>
      {failure}
      <Button type="submit" disabled={busy || !adult || !accept || !emailReady} className="self-start">
        Accept the agreement
      </Button>
    </form>
  );
}
