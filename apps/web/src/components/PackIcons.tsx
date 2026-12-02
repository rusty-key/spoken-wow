"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { withLang } from "@/lib/lang";
import type { PackIcons as Icons } from "@/lib/pack-icons/store";
import { decodeIcon, encodeIcon, ICON_SIZE } from "@/lib/pack-icons/tga";
import { RELEASE_SECTIONS, SECTION_LABELS, type ReleaseSection } from "@/lib/releases/sections";
import { send } from "@/lib/send";


const COLLAPSED_KEY = "spoken.packIcons.collapsed";

const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The image's centre square at ICON_SIZE, as RGBA; null when the browser cannot read the file. */
async function iconPixels(file: File): Promise<Uint8Array | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const side = Math.min(bitmap.width, bitmap.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE);
  bitmap.close();
  return new Uint8Array(context.getImageData(0, 0, ICON_SIZE, ICON_SIZE).data.buffer);
}

/** An icon file as the game would draw it. */
export function IconPreview({ tga }: { tga: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const rgba = decodeIcon(fromBase64(tga));
    const context = canvas.current?.getContext("2d");
    if (!rgba || !context) return;
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), ICON_SIZE, ICON_SIZE), 0, 0);
  }, [tga]);
  return <canvas ref={canvas} width={ICON_SIZE} height={ICON_SIZE} className="size-16 rounded" />;
}

/** The release page's pack icons: one per section, each shipping with that section's next release. */
export default function PackIcons({ initial, onChange }: { initial: Icons; onChange: () => void }) {
  const t = useUiText().releases.icons;
  const place = usePlace();
  const [icons, setIcons] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    try {
      if (window.localStorage?.getItem(COLLAPSED_KEY)) setOpen(false);
    } catch {
      // Storage blocked: the panel starts open.
    }
  }, []);

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      if (next) window.localStorage?.removeItem(COLLAPSED_KEY);
      else window.localStorage?.setItem(COLLAPSED_KEY, "1");
    } catch {
      // Storage blocked: the choice lasts for this page.
    }
  }

  async function sent(section: ReleaseSection, method: "PUT" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await send(withLang(place, `/api/releases/icons/${section}`), method, body);
    setBusy(false);
    if (!result.ok) setError(result.error);
    else onChange();
    return result.ok;
  }

  async function upload(section: ReleaseSection, file: File) {
    const pixels = await iconPixels(file);
    if (!pixels) {
      setError(t.unreadable);
      return;
    }
    if (await sent(section, "PUT", { pixels: toBase64(pixels) })) {
      setIcons((current) => ({ ...current, [section]: toBase64(encodeIcon(pixels)) }));
    }
  }

  async function reset(section: ReleaseSection) {
    if (!(await sent(section, "DELETE"))) return;
    setIcons(({ [section]: _, ...rest }) => rest);
  }

  return (
    <section className="mb-8 max-w-3xl">
      <h2 className="mb-1 font-medium">
        <button
          type="button"
          className="flex items-center gap-1"
          aria-expanded={open}
          aria-controls="pack-icons"
          onClick={toggle}
        >
          <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? "" : "-rotate-90"}`} />
          {t.title}
        </button>
      </h2>
      <div id="pack-icons" hidden={!open}>
        <p className="text-muted-foreground mb-1 text-sm">{t.lede}</p>
        <p className="text-muted-foreground mb-3 text-sm">{t.hint}</p>
        {error ? (
          <p role="alert" className="mb-2 text-sm text-red-400">
            {error}
          </p>
        ) : null}
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {RELEASE_SECTIONS.map((section) => {
            const icon = icons[section];
            return (
              <li key={section} className="flex flex-col items-center gap-2 text-sm">
                <span className="font-medium">{SECTION_LABELS[section]}</span>
                {icon ? (
                  <IconPreview tga={icon} />
                ) : (
                  <span className="text-muted-foreground flex size-16 items-center justify-center rounded border border-dashed text-xs">
                    {t.default}
                  </span>
                )}
                <label>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={busy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      // Cleared, so choosing the same file again still uploads it.
                      event.target.value = "";
                      if (file) void upload(section, file);
                    }}
                  />
                  <Button asChild size="sm" variant="outline" disabled={busy}>
                    <span className={busy ? "pointer-events-none opacity-50" : "cursor-pointer"}>{t.upload}</span>
                  </Button>
                </label>
                {icon ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void reset(section)}>
                    {t.reset}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
