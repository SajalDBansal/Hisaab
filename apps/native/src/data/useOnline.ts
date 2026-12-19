import { createContext, useContext } from "react";
import { showToast } from "@/components/Toast";

export const OFFLINE_WRITE =
  "You're offline. Connect to add or change entries.";

/** Its own context so a change redraws only what shows it, not every screen. */
export const OnlineContext = createContext(true);

/** False while the server can't be reached. Demo books have no server, so always true there. */
export const useOnline = () => useContext(OnlineContext);

/** Explain instead of acting when offline: for anything that adds or changes entries. */
export function offlineWriteBlocked(online: boolean) {
  if (online) return false;
  showToast(OFFLINE_WRITE, "info");
  return true;
}
