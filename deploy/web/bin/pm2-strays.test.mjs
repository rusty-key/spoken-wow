import assert from "node:assert/strict";
import { test } from "node:test";

import { appOf, strays } from "./pm2-strays.mjs";

const daemonPid = 100;
const worker = (pid, over = {}) => ({ pid, ppid: daemonPid, app: "spoken", ...over });

test("a worker of the app that pm2 no longer lists is a stray", () => {
  const processes = [worker(201), worker(202), worker(150)];
  assert.deepEqual(strays({ app: "spoken", daemonPid, tracked: new Set([201, 202]), processes }), [150]);
});

test("every worker pm2 lists is left alone", () => {
  const processes = [worker(201), worker(202)];
  assert.deepEqual(strays({ app: "spoken", daemonPid, tracked: new Set([201, 202]), processes }), []);
});

test("another app's worker is not this app's stray", () => {
  const processes = [worker(301, { app: "brann" })];
  assert.deepEqual(strays({ app: "spoken", daemonPid, tracked: new Set(), processes }), []);
});

test("a process pm2's daemon did not start is not a stray", () => {
  const processes = [worker(401, { ppid: 1 })];
  assert.deepEqual(strays({ app: "spoken", daemonPid, tracked: new Set(), processes }), []);
});

test("a cluster worker's app is read from the pm2_env it starts with", () => {
  const env = ["PATH=/usr/bin", `pm2_env=${JSON.stringify({ name: "spoken", pm_id: 7 })}`];
  assert.equal(appOf(env), "spoken");
});

test("a fork-mode process's app is its name variable", () => {
  assert.equal(appOf(["name=brann"]), "brann");
});

test("a process pm2 did not start names no app", () => {
  assert.equal(appOf(["PATH=/usr/bin", "pm2_env=not json"]), null);
  assert.equal(appOf(["PATH=/usr/bin"]), null);
});
