import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type WalletState = "idle" | "loading" | "success";
export type RefundStep = "idle" | "confirm" | "loading";

/** Wallet, transfer-cancel and refund flags on the ticket detail screen (`(protected)/ticket/[id]`), one instance per mounted ticket. */
export interface TicketDetailState {
  walletState: WalletState;
  cancelingTransfer: boolean;
  refundStep: RefundStep;
  setWalletState: Setter<WalletState>;
  setCancelingTransfer: Setter<boolean>;
  setRefundStep: Setter<RefundStep>;
}

export const ticketDetailStore = createScopedStore<TicketDetailState>(
  (set) => ({
    walletState: "idle",
    cancelingTransfer: false,
    refundStep: "idle",
    setWalletState: fieldSetter(set, "walletState"),
    setCancelingTransfer: fieldSetter(set, "cancelingTransfer"),
    setRefundStep: fieldSetter(set, "refundStep"),
  }),
  "ticketDetailStore",
);
