/**
 * `toast` for DVNT, shown by NYC-Tron UI's Toast.
 *
 *   import { toast } from "@dvnt/app/lib/toast";
 *   toast.success("Saved", { description: "Your changes are live." });
 *
 * The queue is one app-wide store, so `toast` works from anywhere: an event
 * handler, a mutation callback, code outside React. Nothing appears until
 * `<ToastHost />` (./ToastHost) is mounted once in the root layout.
 *
 * PLATFORM BEHAVIOR:
 * - iOS and web: Tron's token-styled cards.
 * - Android: Material 3 snackbars, one at a time. Tone has no colour there
 *   and a queued snackbar cannot be withdrawn by `toast.dismiss(id)`.
 *
 * NOT here: the 146 `sonner` / `sonner-native` call sites and
 * `useUIStore.showToast` still go to sonner. `tronToastHost` below is the
 * adapter `showToast` needs to move over.
 */
import { createToastStore } from "@nyc-tron/ui/components/feedback/Toast";
import { createStore } from "zustand/vanilla";

import type { ToastApi } from "./dispatch";
import { createToast } from "./toast-api";

export type { DvntToast, ToastCallOptions, ToastKind } from "./toast-api";

/** The app-wide queue. `<ToastHost />` renders it. */
export const toastStore = createToastStore({ maxVisible: 3 });

export const toast = createToast(toastStore);

/** How many `<ToastHost />` are mounted. More than zero means toasts are visible. */
export const toastHostStore = createStore<{ mounted: number }>(() => ({ mounted: 0 }));

export function isToastHostMounted(): boolean {
  return toastHostStore.getState().mounted > 0;
}

function requireHost(): void {
  if (!isToastHostMounted()) throw new Error("ToastHost is not mounted");
}

/**
 * `toast` in the shape `dispatchToast` (./dispatch) expects from a host: it
 * THROWS when no `<ToastHost />` is mounted, so the dispatcher falls through
 * to the next host instead of queueing a toast nobody will see.
 */
export const tronToastHost: ToastApi = {
  success: (title, options) => {
    requireHost();
    return toast.success(title, options);
  },
  error: (title, options) => {
    requireHost();
    return toast.error(title, options);
  },
  warning: (title, options) => {
    requireHost();
    return toast.warning(title, options);
  },
  info: (title, options) => {
    requireHost();
    return toast.info(title, options);
  },
};
