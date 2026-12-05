export function complianceElapsedLabel(
  minutes: number | null,
  kind: "open" | "resolved" | "unknown",
): string {
  if (kind === "unknown" || minutes === null) {
    return "Unknown";
  }
  const shown = Math.abs(minutes) < 10 ? minutes.toFixed(2) : String(Math.round(minutes));
  if (kind === "open") {
    return `Open ${shown} min`;
  }
  return `${shown} min`;
}
