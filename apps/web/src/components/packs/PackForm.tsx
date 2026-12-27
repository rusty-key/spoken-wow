"use client";

import { useState, type ReactNode } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SECTIONS, validateFields, validateNewPack, type Section } from "@/lib/community/rules";
import type { Pack } from "@/lib/community/store";
import { GAME_LABELS, GAMES } from "@/lib/game";
import { send } from "@/lib/send";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

import { newest, TEXTAREA } from "./common";

const EMPTY = {
  id: "",
  lang: "",
  section: "",
  game: "",
  title: "",
  author: "",
  description: "",
  version: "",
  size: "",
  sha256: "",
  url: "",
  homepage: "",
  license: "",
};

type Draft = typeof EMPTY;

// What describes the pack carries over; what describes one zip has to be new for the next one.
function draftOf(pack: Pack | null): Draft {
  if (!pack) return EMPTY;
  const from = newest(pack);
  return {
    ...EMPTY,
    id: pack.id,
    lang: pack.lang,
    section: pack.section,
    game: pack.game,
    title: from?.title ?? "",
    author: from?.author ?? "",
    description: from?.description ?? "",
    homepage: from?.homepage ?? "",
    license: from?.license ?? "",
  };
}

// Keyed by any string: the draft's section is "" until one is chosen.
const TOC_KEY: Record<string, string> = {
  quests: "X-SpokenQuests-Language",
  places: "X-SpokenPlaces-Language",
  readables: "X-SpokenReadables-Language",
} satisfies Record<Section, string>;

function Code({ children }: { children: ReactNode }) {
  return <code className="bg-muted rounded px-1 py-0.5 font-mono text-[0.8rem] [overflow-wrap:anywhere]">{children}</code>;
}

/** The rules run here first to save a round trip; the server's per-field errors land in the same places. */
export default function PackForm({
  pack,
  onClose,
  onSent,
}: {
  /** Null for a new pack. */
  pack: Pack | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const t = useUiText().packs;
  const [draft, setDraft] = useState<Draft>(() => draftOf(pack));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // An edit clears that field's error: it answered a value that is no longer there.
  const set = (field: keyof Draft) => (value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors(({ [field]: _answered, ...rest }) => rest);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const { id: _id, lang: _lang, section: _section, game: _game, ...fields } = draft;
    const body = pack ? fields : draft;
    const checked = pack ? validateFields(body) : validateNewPack(body);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }

    setBusy(true);
    setErrors({});
    const result = await send(pack ? `/api/packs/${encodeURIComponent(pack.id)}/submissions` : "/api/packs", "POST", body);
    setBusy(false);

    if (result.ok) return onSent();
    if (!result.body) return setErrors({ form: t.unreachableRetry });
    setErrors(result.body.errors ?? { form: result.error });
  }

  const field = (name: keyof Draft, label: string, input: ReactNode, help?: ReactNode) => (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={`pack-${name}`}>{label}</Label>
      {input}
      {errors[name] && (
        <p id={`pack-${name}-error`} className="text-destructive text-xs">
          {errors[name]}
        </p>
      )}
      {help && <div className="text-muted-foreground space-y-1 text-xs">{help}</div>}
    </div>
  );

  const text = (name: keyof Draft, props: React.ComponentProps<"input"> = {}) => (
    <Input
      id={`pack-${name}`}
      value={draft[name]}
      onChange={(event) => set(name)(event.target.value)}
      aria-invalid={Boolean(errors[name])}
      aria-describedby={errors[name] ? `pack-${name}-error` : undefined}
      disabled={busy}
      {...props}
    />
  );

  const folder = `SpokenCommunity_${draft.id || "<id>"}`;
  const zip = `${folder}.zip`;
  const tocKey = TOC_KEY[draft.section] ?? TOC_KEY.quests;

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{pack ? t.newVersion : t.newPack}</DialogTitle>
          <DialogDescription>
            {pack
              ? `${pack.id} · ${pack.lang} · ${pack.section} · ${GAME_LABELS[pack.game]}. ${t.reviewedBy}`
              : t.reviewedBy}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} noValidate className="grid gap-5">
          {!pack && (
            <div className="grid gap-4 sm:grid-cols-[1fr_7rem_9rem]">
              {field(
                "id",
                t.packId,
                text("id", { placeholder: "elune-quests-de", autoComplete: "off", spellCheck: false }),
                <p>{t.packIdHint}</p>,
              )}
              {field("lang", t.language, text("lang", { placeholder: "deDE", maxLength: 4, autoComplete: "off" }))}
              {field(
                "section",
                t.section,
                <Select value={draft.section} onValueChange={set("section")} disabled={busy}>
                  <SelectTrigger id="pack-section" aria-invalid={Boolean(errors.section)} className="w-full">
                    <SelectValue placeholder={t.choose} />
                  </SelectTrigger>
                  <SelectContent>
                    {SECTIONS.map((section) => (
                      <SelectItem key={section} value={section}>
                        {section}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>,
              )}
              <div className="sm:col-span-3">
                {field(
                  "game",
                  t.game,
                  <Select value={draft.game} onValueChange={set("game")} disabled={busy}>
                    <SelectTrigger id="pack-game" aria-invalid={Boolean(errors.game)} className="w-full sm:w-48">
                      <SelectValue placeholder={t.choose} />
                    </SelectTrigger>
                    <SelectContent>
                      {GAMES.map((game) => (
                        <SelectItem key={game} value={game}>
                          {GAME_LABELS[game]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>,
                  <p>{t.gameHint}</p>,
                )}
              </div>
            </div>
          )}

          <p className="text-muted-foreground -mt-2 text-xs">
            {t.tocBefore} <Code>.toc</Code> {t.tocMiddle}{" "}
            <Code>
              ## {tocKey}: {draft.lang || "deDE"}
            </Code>
            .
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            {field("title", t.title, text("title", { maxLength: 80 }))}
            {field("author", t.author, text("author", { maxLength: 80 }))}
          </div>
          {field(
            "description",
            t.description,
            <textarea
              id="pack-description"
              rows={3}
              maxLength={400}
              value={draft.description}
              onChange={(event) => set("description")(event.target.value)}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "pack-description-error" : undefined}
              disabled={busy}
              className={TEXTAREA}
            />,
            <p>{t.covers}</p>,
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {field("version", t.version, text("version", { placeholder: "1.0.0", autoComplete: "off" }), (
              <p>
                {pack?.live ? fill(t.raiseAbove, { version: pack.live.version }) : t.raiseEveryZip}, so
                installed copies see an update.
              </p>
            ))}
            {field("size", t.size, text("size", { inputMode: "numeric", placeholder: "734003200", autoComplete: "off" }))}
            <div className="text-muted-foreground -mt-2 space-y-1 text-xs sm:col-span-2">
              <p>
                {t.sizeWindows} <Code>(Get-Item {zip}).Length</Code>
              </p>
              <p>
                {t.sizeMac} <Code>stat -f %z {zip}</Code>, {t.sizeLinux} <Code>stat -c %s {zip}</Code>
              </p>
            </div>
          </div>
          {field(
            "sha256",
            t.checksum,
            text("sha256", { autoComplete: "off", spellCheck: false, className: "font-mono" }),
            <>
              <p>
                {t.sizeWindowsLine} <Code>certutil -hashfile {zip} SHA256</Code>
              </p>
              <p>
                {t.macLinuxLine} <Code>sha256sum {zip}</Code>
              </p>
            </>,
          )}
          {field(
            "url",
            t.zipLink,
            text("url", {
              type: "url",
              placeholder: `https://github.com/you/your-pack/releases/download/v1.0.0/${zip}`,
              autoComplete: "off",
            }),
            <p>
              {t.zipLayout} <Code>{folder}</Code>, {t.zipLayoutInside} <Code>{folder}.toc</Code>
            </p>,
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {field("homepage", t.homepage, text("homepage", { type: "url", placeholder: "https://" }))}
            {field("license", t.license, text("license", { maxLength: 60, placeholder: "CC-BY-4.0" }))}
          </div>

          {errors.form && (
            <p role="alert" className="text-destructive text-sm">
              {errors.form}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={busy} className={cn(busy && "cursor-wait")}>
              {busy ? t.sending : t.sendForReview}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
