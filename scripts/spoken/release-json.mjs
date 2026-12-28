#!/usr/bin/env node
// Prints the release.json that goes beside Spoken's zip on its GitHub release:
//
//   node scripts/spoken/release-json.mjs dist/Spoken-3.18.0.zip > dist/release.json
//
// WowUp's "Install from URL" takes a zip with no client in its name for Retail only, so without
// this file no Classic or Forever player can install Spoken from GitHub. WowUp reads the format
// of the BigWigs packager (https://github.com/BigWigsMods/packager).
//
// The clients come from the .toc files inside the zip, so the file cannot promise a client the
// zip does not load on.
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

// The packager calls every interface it does not know Retail. Here an unknown one stops the
// release: a new client listed as Retail would leave its players with the same missing zip.
const FLAVORS = [
  [/^11\d{3}$/, "classic"],
  [/^16\d{3}$/, "forever"],
  [/^20\d{3}$/, "bcc"],
  [/^1[2-9]\d{4}$/, "mainline"],
];

function flavorOf(number) {
  const flavor = FLAVORS.find(([pattern]) => pattern.test(number))?.[1];
  if (!flavor) throw new Error(`no WowUp flavor for ## Interface: ${number}; add it to FLAVORS`);
  return flavor;
}

/** The release.json of one zip, from the text of its main addon's .toc files. */
export function releaseJson(filename, version, tocs) {
  const metadata = tocs.flatMap((toc) => {
    const line = /^## Interface:[ \t]*(.+?)\s*$/m.exec(toc)?.[1];
    if (!line) throw new Error("a .toc has no ## Interface line");
    return line.split(/\s*,\s*/).map((number) => ({ flavor: flavorOf(number), interface: Number(number) }));
  });
  return { releases: [{ name: "Spoken", version, filename, nolib: false, metadata }] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const zip = process.argv[2];
  if (!zip) {
    console.error("usage: release-json.mjs <Spoken-x.y.z.zip>");
    process.exit(1);
  }
  const unzip = (...args) => execFileSync("unzip", args, { encoding: "utf8" });
  const names = unzip("-Z1", zip).split("\n").filter((name) => /^Spoken\/[^/]+\.toc$/.test(name));
  if (!names.includes("Spoken/Spoken.toc")) throw new Error(`${zip} has no Spoken/Spoken.toc`);
  const tocs = names.map((name) => unzip("-p", zip, name));
  const version = /^## Version:[ \t]*(\S+)/m.exec(tocs[names.indexOf("Spoken/Spoken.toc")])[1];
  console.log(JSON.stringify(releaseJson(basename(zip), version, tocs), null, 2));
}
