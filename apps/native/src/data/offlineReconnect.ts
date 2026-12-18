import { addNetworkStateListener, type NetworkState } from "expo-network";

const reachable = (state: NetworkState) =>
  state.isConnected !== false && state.isInternetReachable !== false;

/** The phone or browser reports a connection again (Wi-Fi or mobile data back). */
export function subscribeOfflineReconnect(listener: () => void) {
  const sub = addNetworkStateListener((state) => {
    if (reachable(state)) listener();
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
