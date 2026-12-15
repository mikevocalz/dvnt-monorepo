import type { PaymentIntent } from "@stripe/stripe-terminal-react-native";
import type { DoorQuote } from "@dvnt/app/lib/api/door";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type DoorSalePhase =
  | "connecting"
  | "ready"
  | "quoting"
  | "creating"
  | "waiting_for_tap"
  | "fulfilling"
  | "success"
  | "error";

/** Sale form and Tap to Pay progress on the door seller screen (`events/[id]/sell`). */
export interface DoorSellState {
  selectedTierId: string | null;
  quantity: number;
  email: string;
  code: string;
  quote: DoorQuote | null;
  phase: DoorSalePhase;
  message: string;
  locationId: string | null;
  pendingIntent: PaymentIntent.Type | null;
  orderId: string | null;
  setSelectedTierId: Setter<string | null>;
  setQuantity: Setter<number>;
  setEmail: Setter<string>;
  setCode: Setter<string>;
  setQuote: Setter<DoorQuote | null>;
  setPhase: Setter<DoorSalePhase>;
  setMessage: Setter<string>;
  setLocationId: Setter<string | null>;
  setPendingIntent: Setter<PaymentIntent.Type | null>;
  setOrderId: Setter<string | null>;
}

export const doorSellStore = createScopedStore<DoorSellState>(
  (set) => ({
    selectedTierId: null,
    quantity: 1,
    email: "",
    code: "",
    quote: null,
    phase: "connecting",
    message: "Starting Tap to Pay…",
    locationId: null,
    pendingIntent: null,
    orderId: null,
    setSelectedTierId: fieldSetter(set, "selectedTierId"),
    setQuantity: fieldSetter(set, "quantity"),
    setEmail: fieldSetter(set, "email"),
    setCode: fieldSetter(set, "code"),
    setQuote: fieldSetter(set, "quote"),
    setPhase: fieldSetter(set, "phase"),
    setMessage: fieldSetter(set, "message"),
    setLocationId: fieldSetter(set, "locationId"),
    setPendingIntent: fieldSetter(set, "pendingIntent"),
    setOrderId: fieldSetter(set, "orderId"),
  }),
  "doorSellStore",
);
