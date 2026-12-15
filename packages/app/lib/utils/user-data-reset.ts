/**
 * Registry of in-memory resets for per-account state. clearUserDataFromStorage
 * (lib/utils/storage.ts) runs every registered reset on sign-out and when a
 * different user signs in. Kept free of React Native imports so plain stores
 * can register without pulling in platform storage.
 */
const userDataResets = new Set<() => void>();

export function registerUserDataReset(reset: () => void): () => void {
  userDataResets.add(reset);
  return () => { userDataResets.delete(reset); };
}

export function runUserDataResets(): void {
  for (const reset of userDataResets) {
    try { reset(); } catch (error) {
      console.error("[Storage] Could not reset a loaded store:", error);
    }
  }
}
