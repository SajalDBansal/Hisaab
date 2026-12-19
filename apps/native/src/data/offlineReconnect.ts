import { addNetworkStateListener, type NetworkState } from "expo-network";

const reachable = (state: NetworkState) =>
  state.isConnected !== false && state.isInternetReachable !== false;

/**
 * The phone or browser reports a connection again (Wi-Fi or mobile data back).
 * Android also reports every few seconds that nothing changed (signal strength),
 * so only the change to reachable counts.
 */
export function subscribeOfflineReconnect(listener: () => void) {
  let was: boolean | undefined;
  const sub = addNetworkStateListener((state) => {
    const is = reachable(state);
    if (is && !was) listener();
    was = is;
  });
  return () => sub.remove();
}

/** The phone or browser reports the connection gone, before any request fails. */
export function subscribeConnectionLost(listener: () => void) {
  const sub = addNetworkStateListener((state) => {
    if (!reachable(state)) listener();
  });
  return () => sub.remove();
}
