import { addNetworkStateListener } from "expo-network";

/**
 * The phone or browser reports a connection again (Wi-Fi or mobile data back).
 * Android also reports every few seconds that nothing changed (signal strength),
 * so only a better connection counts: one at all, or one it has checked.
 */
export function subscribeOfflineReconnect(listener: () => void) {
  let was = 0;
  const sub = addNetworkStateListener((state) => {
    const is =
      state.isConnected === false
        ? 0
        : state.isInternetReachable === false
          ? 1
          : 2;
    if (is > was) listener();
    was = is;
  });
  return () => sub.remove();
}

/**
 * The phone or browser reports the connection gone, before any request fails.
 * Only no network at all counts: Android also says "internet not reachable"
 * while it checks a network, or where it can't check, and our server still answers.
 */
export function subscribeConnectionLost(listener: () => void) {
  const sub = addNetworkStateListener((state) => {
    if (state.isConnected === false) listener();
  });
  return () => sub.remove();
}
