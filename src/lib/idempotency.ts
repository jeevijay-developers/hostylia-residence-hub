import { useCallback, useMemo, useRef } from "react";

/**
 * One idempotency key per user intent, the same pattern the mobile app uses (RecordPaymentSheet,
 * NoticeComposeScreen): the key stays the same while the payload is unchanged, so a double click,
 * a network retry or "try again" after a lost response is replayed by the server instead of being
 * applied twice. A changed payload is a new intent and gets a new key; call `reset()` after success
 * or when the dialog closes.
 */
export function useIntentKey() {
  const ref = useRef<{ fingerprint: string; key: string } | null>(null);

  const keyFor = useCallback((fingerprint: string) => {
    const current = ref.current;
    if (current && current.fingerprint === fingerprint) return current.key;
    const key = crypto.randomUUID();
    ref.current = { fingerprint, key };
    return key;
  }, []);

  const reset = useCallback(() => {
    ref.current = null;
  }, []);

  return useMemo(() => ({ keyFor, reset }), [keyFor, reset]);
}
