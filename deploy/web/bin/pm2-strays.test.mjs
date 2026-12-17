import assert from "node:assert/strict";
import { test } from "node:test";

import { strays } from "./pm2-strays.mjs";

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
