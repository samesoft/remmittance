export function toMinorUnits(input: string, exponent: number): string | null {
  const trimmed = input.trim();
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) {
    return null;
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  if (fraction.length > exponent) {
    return null;
  }
  const scale = 10n ** BigInt(exponent);
  const minor = BigInt(whole) * scale + BigInt(fraction.padEnd(exponent, "0") || "0");
  if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return minor.toString();
}

export function formatMinorUnits(minor: string, exponent: number, currency: string): string {
  const value = BigInt(minor);
  const scale = 10n ** BigInt(exponent);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(exponent, "0");
  const amount = exponent === 0 ? whole.toString() : `${whole.toString()}.${fraction}`;
  return `${currency} ${amount}`;
}
