/**
 * Listener registrations that are always removed together.
 *
 * An effect that registers several listeners inside one `try` and returns its
 * cleanup from inside that same `try` has no cleanup at all if a later
 * registration throws: the earlier listeners stay attached for the life of the
 * app and fire into a component that is gone, and every re-run adds another.
 * The bag is created before anything can throw, so whatever was registered
 * before the failure is still released.
 */
export interface RemovableSubscription {
  remove(): void;
}

export interface SubscriptionBag {
  /** Track a registration; returns it unchanged so it can still be stored. */
  add<T extends RemovableSubscription>(subscription: T): T;
  /** Remove everything added so far. One failing removal does not skip the rest. */
  removeAll(): void;
}

export function createSubscriptionBag(onRemoveError?: (error: unknown) => void): SubscriptionBag {
  const held: RemovableSubscription[] = [];
  return {
    add(subscription) {
      held.push(subscription);
      return subscription;
    },
    removeAll() {
      for (const subscription of held.splice(0)) {
        try {
          subscription.remove();
        } catch (error) {
          onRemoveError?.(error);
        }
      }
    },
  };
}
