export type ScanOutcome = "clean" | "rejected" | "unavailable";

export type DocumentScanner = {
  scan: (bytes: Buffer) => Promise<ScanOutcome>;
};

export function createUnavailableScanner(): DocumentScanner {
  return {
    async scan() {
      return "unavailable";
    },
  };
}

export function createFixedScanner(outcome: ScanOutcome): DocumentScanner {
  return {
    async scan() {
      return outcome;
    },
  };
}
