import { createScopedStore, fieldSetter, type Setter } from "./scoped-store.ts";

/** Busy flag of one pending-transfer card on My Tickets (`events/my-tickets`); one instance per card. */
export interface MyTicketsTransferCardState {
  isActing: boolean;
  setIsActing: Setter<boolean>;
}

export const myTicketsTransferCardStore =
  createScopedStore<MyTicketsTransferCardState>(
    (set) => ({
      isActing: false,
      setIsActing: fieldSetter(set, "isActing"),
    }),
    "myTicketsTransferCardStore",
  );
