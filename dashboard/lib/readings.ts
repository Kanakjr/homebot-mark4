/** A sensor's numeric value, or null when it has none. Never substitute a default. */
export function numericState(entity?: { state?: string | null } | null): number | null {
  const raw = entity?.state;
  if (raw == null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** "on"/"off"-style states. Anything else (unavailable, unknown, missing) is null. */
export function knownState<T extends string>(
  entity: { state?: string | null } | null | undefined,
  states: readonly T[],
): T | null {
  const raw = entity?.state?.toLowerCase();
  return states.find((s) => s === raw) ?? null;
}
