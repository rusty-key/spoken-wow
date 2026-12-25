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

// Every wait runs past the app's kill_timeout: a worker pm2 is still stopping is not taken for a
// stray, and a stray gets as long to finish its takes as a reload gives a worker. A longer take is
// cut, as a reload would cut it.
const MARGIN_MS = 5_000;

/** The children of pm2's daemon that run `app` and are missing from its process list. */
export function strays({ app, daemonPid, tracked, processes }) {
  return processes
    .filter((proc) => proc.ppid === daemonPid && proc.app === app && !tracked.has(proc.pid))
    .map((proc) => proc.pid);
}

function pm2List(pm2, app) {
  const out = execFileSync(pm2, ["jlist"], { encoding: "utf8" });
  // The last line: a daemon that is out of date or just spawned prints notices before the JSON.
  const list = JSON.parse(out.trim().split("\n").at(-1)).filter((proc) => proc.name === app);
  return {
    tracked: new Set(list.filter((proc) => proc.pid).map((proc) => proc.pid)),
    // pm2's own default when the app sets none.
    killTimeout: list[0]?.pm2_env?.kill_timeout ?? 1_600,
  };
}

/**
 * The pm2 app a process's starting environment names. A cluster worker starts with the app's whole
 * config in one `pm2_env` JSON variable; `name` reaches its process.env only later, which
 * /proc/<pid>/environ does not show.
 */
export function appOf(env) {
  const config = env.find((line) => line.startsWith("pm2_env="));
  if (config) {
    try {
      return JSON.parse(config.slice("pm2_env=".length)).name ?? null;
    } catch {
      return null;
    }
  }
  return env.find((line) => line.startsWith("name="))?.slice("name=".length) ?? null;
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
      return [{ pid: Number(entry), ppid, app: appOf(env) }];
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
  const sample = () => strays({ app, daemonPid, tracked: pm2List(pm2, app).tracked, processes: processes() });
  // Each pid checked afresh: one freed by an exited stray may belong to another process by now.
  const still = (pids) => {
    const now = sample();
    return pids.filter((pid) => now.includes(pid));
  };
  const waitMs = pm2List(pm2, app).killTimeout + MARGIN_MS;

  const first = sample();
  if (first.length === 0) return;
  await sleep(waitMs);
  const found = still(first);

  const stopping = [];
  for (const pid of found) {
    console.log(`pm2-strays: ${app} worker ${pid} is not in pm2's list; stopping it`);
    if (signal(pid, "SIGTERM")) stopping.push(pid);
  }
  let left = stopping;
  const deadline = Date.now() + waitMs;
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(1_000);
    left = still(left);
  }
  for (const pid of left) signal(pid, "SIGKILL");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = process.argv[2];
  if (!app) {
    console.error("usage: pm2-strays.mjs <app>");
    process.exit(2);
  }
  await main(app);
}
