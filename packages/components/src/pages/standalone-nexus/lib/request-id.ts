/**
 * A fresh request id, made once for each opened review so the plan, the capability check and a
 * direct call all carry the same one. `crypto.randomUUID` exists only in a secure context, so a
 * host served over plain HTTP from another machine falls back to random bytes.
 */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
