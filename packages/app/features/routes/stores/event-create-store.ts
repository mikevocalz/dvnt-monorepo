import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Which sale-start picker and early-bird schedule picker are open on the create event screen (`events/create`). */
export interface EventCreateState {
  openSalePickerTierId: string | null;
  openScheduleRowKey: string | null;
  setOpenSalePickerTierId: Setter<string | null>;
  setOpenScheduleRowKey: Setter<string | null>;
}

export const eventCreateStore = createScopedStore<EventCreateState>(
  (set) => ({
    openSalePickerTierId: null,
    openScheduleRowKey: null,
    setOpenSalePickerTierId: fieldSetter(set, "openSalePickerTierId"),
    setOpenScheduleRowKey: fieldSetter(set, "openScheduleRowKey"),
  }),
  "eventCreateStore",
);
