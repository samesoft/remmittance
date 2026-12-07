export type SaveLock = {
  held: boolean;
};

/** Returns false when a save is already in flight, so a second click does not send again. */
export function beginSave(lock: SaveLock): boolean {
  if (lock.held) {
    return false;
  }
  lock.held = true;
  return true;
}

export function endSave(lock: SaveLock): void {
  lock.held = false;
}

/** The active save shows the spinner. Any other control stays disabled until that save finishes. */
export function saveControl(active: boolean, blocked = false): {
  className?: "is-pending";
  disabled: boolean;
  "aria-busy"?: true;
} {
  return {
    ...(active ? { className: "is-pending" as const, "aria-busy": true as const } : {}),
    disabled: active || blocked,
  };
}
