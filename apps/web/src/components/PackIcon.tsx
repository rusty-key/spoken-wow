"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { withLang } from "@/lib/lang";
import { decodeIcon, encodeIcon, ICON_SIZE, shrink, SOURCE_SIZE } from "@/lib/pack-icons/tga";
import type { ReleaseSection } from "@/lib/releases/sections";
import { send } from "@/lib/send";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

// An image smaller than the kept source would be blown up and blurred.
const MIN_SOURCE = SOURCE_SIZE;
const MAX_MB = 5;

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The image's centre square as a SOURCE_SIZE PNG and its pixels, or why the image will not do. */
async function iconSource(file: File): Promise<{ png: Blob; rgba: Uint8Array } | { width: number; height: number } | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  try {
    const { width, height } = bitmap;
    if (width < MIN_SOURCE || height < MIN_SOURCE) return { width, height };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SOURCE_SIZE;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const side = Math.min(width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SOURCE_SIZE, SOURCE_SIZE);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!png) return null;
    return { png, rgba: new Uint8Array(context.getImageData(0, 0, SOURCE_SIZE, SOURCE_SIZE).data.buffer) };
  } finally {
    bitmap.close();
  }
}

/** An icon file as the game would draw it; a dashed square, holding `placeholder`, for none. */
export function IconPreview({ tga, className, placeholder }: { tga: string | null; className?: string; placeholder?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const icon = useMemo(() => (tga ? decodeIcon(fromBase64(tga)) : null), [tga]);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!icon || !context) return;
    context.putImageData(new ImageData(new Uint8ClampedArray(icon.rgba), icon.size, icon.size), 0, 0);
  }, [icon]);
  if (!icon) {
    return (
      <span
        className={cn(
          "text-muted-foreground flex shrink-0 items-center justify-center rounded border border-dashed text-sm",
          className ?? "size-16",
        )}
      >
        {placeholder}
      </span>
    );
  }
  return <canvas ref={canvas} width={icon.size} height={icon.size} className={cn("rounded", className ?? "size-16")} />;
}

/** A section's pack icon on its release card: the team's own, or an empty square for the default. */
export default function PackIcon({ section, initial, onChange }: { section: ReleaseSection; initial: string | null; onChange: () => void }) {
  const words = useUiText();
  const t = words.releases.icons;
  const name = words.menu.sectionsNav[section];
  const place = usePlace();
  const [icon, setIcon] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = fill(t.set, { section: name });

  // Busy while an image is read too, or a second pick meanwhile would race the first.
  async function busyWhile(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  }

  async function sent(method: "PUT" | "DELETE", body?: unknown): Promise<boolean> {
    const result = await send(withLang(place, `/api/releases/icons/${section}`), method, body);
    if (!result.ok) setError(result.error);
    else onChange();
    return result.ok;
  }

  const upload = (file: File) =>
    busyWhile(async () => {
      if (file.size > MAX_MB * 1024 * 1024) return setError(fill(t.tooBig, { mb: MAX_MB }));
      const read = await iconSource(file);
      if (!read) return setError(t.unreadable);
      if (!("png" in read)) return setError(fill(t.tooSmall, { width: read.width, height: read.height, min: MIN_SOURCE }));
      const source = toBase64(new Uint8Array(await read.png.arrayBuffer()));
      // The server makes the game's file the same way, so the preview is what ships.
      if (await sent("PUT", { source })) setIcon(toBase64(encodeIcon(shrink(read.rgba, SOURCE_SIZE, ICON_SIZE))));
    });

  const reset = () =>
    busyWhile(async () => {
      if (await sent("DELETE")) setIcon(null);
    });

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        className="hover:border-primary/60 focus-visible:ring-ring size-7 shrink-0 rounded focus-visible:ring-2 focus-visible:outline-none"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <IconPreview tga={icon} className="size-7" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fill(t.title, { section: name })}</DialogTitle>
            <DialogDescription>{t.lede}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-4">
            <IconPreview tga={icon} className="size-32" placeholder={t.default} />
            <p className="text-muted-foreground text-sm">{fill(t.requirements, { min: MIN_SOURCE, mb: MAX_MB })}</p>
          </div>
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            {icon ? (
              <Button variant="ghost" disabled={busy} onClick={() => void reset()}>
                {t.reset}
              </Button>
            ) : null}
            <label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // Cleared, so choosing the same file again still uploads it.
                  event.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <Button asChild disabled={busy}>
                <span className={busy ? "pointer-events-none opacity-50" : "cursor-pointer"}>{t.upload}</span>
              </Button>
            </label>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
