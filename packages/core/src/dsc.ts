/** Digital signature certificates (doc 37, T17): how soon one runs out. */
export const DSC_WARN_DAYS = 30;

export function dscStatus(
  validTo: string,
  now: Date = new Date(),
): { state: "expired" | "soon" | "ok"; days: number } {
  const days = Math.floor((Date.parse(validTo) - now.getTime()) / 86_400_000);
  if (Date.parse(validTo) <= now.getTime()) return { state: "expired", days };
  return { state: days < DSC_WARN_DAYS ? "soon" : "ok", days };
}
