import assert from "node:assert/strict";
import { mock, test } from "bun:test";

const listeners = new Set();
mock.module("expo-network", () => ({
  addNetworkStateListener: (listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
}));
const { subscribeConnectionLost, subscribeOfflineReconnect } =
  await import("../src/data/offlineReconnect.ts");
const report = (isConnected, isInternetReachable = isConnected) =>
  listeners.forEach((tell) => tell({ isConnected, isInternetReachable }));

test("repeated 'still connected' reports are not a reconnect", () => {
  let times = 0;
  const stop = subscribeOfflineReconnect(() => times++);
  for (let i = 0; i < 5; i++) report(true);
  assert.equal(times, 1);
  report(false);
  report(false);
  assert.equal(times, 1);
  report(true);
  report(true);
  assert.equal(times, 2);
  stop();
  assert.equal(listeners.size, 0);
});

test("a network Android hasn't checked is not 'offline', and counts as back", () => {
  let lost = 0;
  let back = 0;
  const stops = [
    subscribeConnectionLost(() => lost++),
    subscribeOfflineReconnect(() => back++),
  ];
  report(false);
  assert.deepEqual([lost, back], [1, 0]);
  report(true, false);
  report(true, false);
  assert.deepEqual([lost, back], [1, 1]);
  report(true, true);
  assert.deepEqual([lost, back], [1, 2]);
  stops.forEach((stop) => stop());
});
