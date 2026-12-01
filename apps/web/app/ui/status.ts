export function statusTone(value: string): "neutral" | "success" | "warning" | "danger" | "info" {
  const text = value.toUpperCase();
  if (text.includes("FAIL") || text.includes("SUSPEND") || text.includes("DISABLE") || text.includes("REJECT")) {
    return "danger";
  }
  if (text.includes("PEND") || text === "DRAFT" || text.includes("REQUEST")) {
    return "warning";
  }
  if (text.includes("ACTIVE") || text.includes("SENT") || text.includes("PUBLISH") || text.includes("APPROV") || text.includes("COMPLETE")) {
    return "success";
  }
  return "neutral";
}
