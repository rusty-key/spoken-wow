"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { withLang } from "@/lib/lang";
import { decodeIcon, encodeIcon, ICON_SIZE, MAX_SOURCE_BYTES, MIN_SOURCE } from "@/lib/pack-icons/tga";
import type { ReleaseSection } from "@/lib/releases/sections";
import { send } from "@/lib/send";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

const MAX_MB = MAX_SOURCE_BYTES / 1024 / 1024;

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The image's centre square at ICON_SIZE as RGBA, or why the image will not do. */
async function iconPixels(file: File): Promise<{ pixels: Uint8Array } | { width: number; height: number } | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  const { width, height } = bitmap;
  if (width < MIN_SOURCE || height < MIN_SOURCE) {
    bitmap.close();
    return { width, height };
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    return null;
  }
  const side = Math.min(width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE);
  bitmap.close();
  return { pixels: new Uint8Array(context.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data.buffer) };
}

/** An icon file as the game would draw it. */
export function IconPreview({ tga, className }: { tga: string; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const icon = useMemo(() => decodeIcon(fromBase64(tga)), [tga]);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!icon || !context) return;
    context.putImageData(new ImageData(new Uint8ClampedArray(icon.rgba), icon.size, icon.size), 0, 0);
  }, [icon]);
  if (!icon) return <span className={cn("block rounded border border-dashed", className ?? "size-16")} />;
  return <canvas ref={canvas} width={icon.size} height={icon.size} className={cn("rounded", className ?? "size-16")} />;
}

/**
 * A section's pack icon on its release card: the team's own, or an empty square for the default.
 * A click opens where to set it, which ships with the section's next release.
 */
export default function PackIcon({ section, initial, onChange }: { section: ReleaseSection; initial: string | null; onChange: () => void }) {
  const words = useUiText();
  const t = words.releases.icons;
  const name = words.menu.sectionsNav[section];
  const place = usePlace();
  const [icon, setIcon] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sent(method: "PUT" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await send(withLang(place, `/api/releases/icons/${section}`), method, body);
    setBusy(false);
    if (!result.ok) setError(result.error);
    else onChange();
    return result.ok;
  }

  async function upload(file: File) {
    if (file.size > MAX_SOURCE_BYTES) return setError(fill(t.tooBig, { mb: MAX_MB }));
    // Busy while the image is read too, or a second pick meanwhile would race the first.
    setBusy(true);
    try {
      const read = await iconPixels(file);
      if (!read) return setError(t.unreadable);
      if (!("pixels" in read)) return setError(fill(t.tooSmall, { width: read.width, height: read.height, min: MIN_SOURCE }));
      if (await sent("PUT", { pixels: toBase64(read.pixels) })) setIcon(toBase64(encodeIcon(read.pixels)));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (await sent("DELETE")) setIcon(null);
  }

  return (
    <>
      <button
        type="button"
        aria-label={fill(t.set, { section: name })}
        title={fill(t.set, { section: name })}
        className="hover:border-primary/60 focus-visible:ring-ring size-7 shrink-0 rounded focus-visible:ring-2 focus-visible:outline-none"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {icon ? <IconPreview tga={icon} className="size-7" /> : <span className="block size-7 rounded border border-dashed" />}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fill(t.title, { section: name })}</DialogTitle>
            <DialogDescription>{t.lede}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-4">
            {icon ? (
              <IconPreview tga={icon} className="size-32" />
            ) : (
              <span className="text-muted-foreground flex size-32 shrink-0 items-center justify-center rounded border border-dashed text-sm">
                {t.default}
              </span>
            )}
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
