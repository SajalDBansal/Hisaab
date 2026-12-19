import assert from "node:assert/strict";
import { mock, test } from "bun:test";

const listeners = new Set();
mock.module("expo-network", () => ({
  addNetworkStateListener: (listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
}));
const { subscribeOfflineReconnect } =
  await import("../src/data/offlineReconnect.ts");
const report = (isConnected) =>
  listeners.forEach((tell) =>
    tell({ isConnected, isInternetReachable: isConnected }),
  );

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
