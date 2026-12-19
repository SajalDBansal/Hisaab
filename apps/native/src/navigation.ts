import type { Href } from "expo-router";

interface Navigation {
  canGoBack(): boolean;
  back(): void;
  replace(href: Href): void;
}

/** Keep modal history, but give directly opened pages a valid destination. */
export function backOrReplace(router: Navigation, fallback: Href = "/") {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/** Create and edit forms: offline they don't open, because they couldn't be saved. */
const FORM_ROUTE =
  /(^|\/)(new|edit|retail|financing|bulk|variants|invite|transfer|payout|job-work-entry|production|interest)(\/|$)/;

export function isFormRoute(path: string) {
  return FORM_ROUTE.test(path.split("?")[0] ?? "");
}
