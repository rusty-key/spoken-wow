#!/usr/bin/env node
// Kill workers of a pm2 app that pm2 itself no longer tracks.
//
// Usage: pm2-strays.mjs <app>     (PM2 from activate.sh; PM2_HOME defaults to ~/.pm2)
//
// When a reload or memory restart fails to kill the outgoing worker, pm2 forgets it while it
// stays in the cluster, serving requests on its old release through every later reload.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

/** Longer than ecosystem.config.js's kill_timeout, so a worker pm2 is still stopping is not taken for a stray. */
const SETTLE_MS = 45_000;
// Longer than kill_timeout too: a stray leading the queue finishes its in-flight takes.
const TERM_GRACE_MS = 35_000;

/** The children of pm2's daemon that run `app` and are missing from its process list. */
export function strays({ app, daemonPid, tracked, processes }) {
  return processes
    .filter((proc) => proc.ppid === daemonPid && proc.app === app && !tracked.has(proc.pid))
    .map((proc) => proc.pid);
}

function trackedPids(pm2, app) {
  const list = JSON.parse(execFileSync(pm2, ["jlist"], { encoding: "utf8" }));
  return new Set(list.filter((proc) => proc.name === app && proc.pid).map((proc) => proc.pid));
}

/** Every process this user can read, with its parent and the pm2 app its environment names. */
function processes() {
  return fs.readdirSync("/proc").flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      // The command name in field 2 may hold spaces, so fields are counted after its ")".
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      const env = fs.readFileSync(`/proc/${entry}/environ`, "utf8").split("\0");
      const app = env.find((line) => line.startsWith("name="))?.slice(5) ?? null;
      return [{ pid: Number(entry), ppid, app }];
    } catch {
      return [];
    }
  });
}

/** False when `pid` is already gone: a stray may exit on its own between the sample and the kill. */
function signal(pid, sig) {
  try {
    process.kill(pid, sig);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function main(app) {
  const pm2 = process.env.PM2 || "pm2";
  const home = process.env.PM2_HOME || path.join(os.homedir(), ".pm2");
  const daemonPid = Number(fs.readFileSync(path.join(home, "pm2.pid"), "utf8").trim());
  const sample = () => strays({ app, daemonPid, tracked: trackedPids(pm2, app), processes: processes() });

  const first = sample();
  if (first.length === 0) return;
  await sleep(SETTLE_MS);
  const found = sample().filter((pid) => first.includes(pid));

  const stopping = [];
  for (const pid of found) {
    console.log(`pm2-strays: ${app} worker ${pid} is not in pm2's list; stopping it`);
    if (signal(pid, "SIGTERM")) stopping.push(pid);
  }
  if (stopping.length === 0) return;
  await sleep(TERM_GRACE_MS);
  // Sampled again: a pid freed by a stray that exited may already belong to another process.
  const left = sample();
  for (const pid of stopping.filter((pid) => left.includes(pid))) signal(pid, "SIGKILL");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = process.argv[2];
  if (!app) {
    console.error("usage: pm2-strays.mjs <app>");
    process.exit(2);
  }
  await main(app);
}
