"use client";

import { useRef, useState } from "react";
import { beginSave, endSave, type SaveLock } from "./save-lock";

export function useSaveLock() {
  const lock = useRef<SaveLock>({ held: false });
  const [pendingKey, setPendingKey] = useState("");

  async function run(work: () => Promise<void>, key = "save"): Promise<void> {
    if (!beginSave(lock.current)) {
      return;
    }
    setPendingKey(key);
    try {
      await work();
    } finally {
      endSave(lock.current);
      setPendingKey("");
    }
  }

  function busy(key = "save"): boolean {
    return pendingKey === key;
  }

  return {
    pending: pendingKey.length > 0,
    pendingKey,
    busy,
    run,
  };
}
