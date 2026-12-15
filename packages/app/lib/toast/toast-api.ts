/**
 * DVNT's `toast` API over a NYC-Tron UI toast store. No React, React Native
 * or Tron import, so node:test drives it with a recording store.
 *
 * The call shape follows sonner (`toast.success(title, { description })`),
 * which 146 call sites use today, so they can move over by changing only the
 * import.
 */

export type ToastKind = "message" | "success" | "error" | "info" | "warning";
export type TronToastTone = "info" | "success" | "danger" | "neutral";

export interface ToastCallOptions {
  /** Second line under the title. */
  description?: string;
  /** Milliseconds; `Infinity` keeps the toast until dismissed. */
  duration?: number;
  /** Stable id: a second toast with the same id replaces the first. */
  id?: string;
  /** One action. `onClick` is sonner's name for `onPress` and is accepted too. */
  action?: { label: string; onPress?: () => void; onClick?: () => void };
}

/** The subset of Tron's `ToastOptions` this facade produces. */
export interface TronToastOptions {
  id?: string;
  tone: TronToastTone;
  title: string;
  description?: string;
  action?: { label: string; onPress: () => void };
  duration?: number;
  live?: "status" | "alert";
}

/** The subset of Tron's `ToastStore` this facade drives. */
export interface ToastStoreLike {
  show(options: TronToastOptions): string;
  dismiss(id?: string): boolean;
}

/**
 * Tron keeps a danger toast on screen until it is dismissed. DVNT's error
 * toasts have always cleared themselves, and most are raised from flows with
 * nobody waiting on them, so they get a duration: longer than the default 5s
 * because an error usually needs reading twice.
 */
export const ERROR_TOAST_DURATION_MS = 6000;

const TONE: Readonly<Record<ToastKind, TronToastTone>> = {
  message: "neutral",
  success: "success",
  error: "danger",
  info: "info",
  // Tron has no warning tone. Neutral, announced assertively (see `live`).
  warning: "neutral",
};

/**
 * A duration Tron's store accepts, or `undefined` for its default. The store
 * throws a RangeError for NaN, zero and negative values; a toast must never
 * break its caller, so those fall back to the default.
 */
export function safeDuration(duration: number | undefined): number | undefined {
  if (duration === undefined) return undefined;
  if (duration === Number.POSITIVE_INFINITY) return duration;
  if (!Number.isFinite(duration) || duration <= 0) return undefined;
  return duration;
}

/** Tron options for one call. `null` when there is nothing to show. */
export function toTronToast(
  kind: ToastKind,
  title: unknown,
  options: ToastCallOptions = {},
): TronToastOptions | null {
  // Call sites pass caught errors and server strings; anything that is not
  // text has no honest rendering as a one-line title.
  if (typeof title !== "string" && typeof title !== "number") return null;
  const text = String(title).trim();
  if (text === "") return null;

  const out: TronToastOptions = { tone: TONE[kind], title: text };
  if (options.id) out.id = options.id;
  if (options.description && options.description.trim() !== "") {
    out.description = options.description;
  }

  const press = options.action?.onPress ?? options.action?.onClick;
  if (options.action && options.action.label.trim() !== "" && press) {
    out.action = { label: options.action.label, onPress: press };
  }

  const duration = safeDuration(options.duration);
  if (duration !== undefined) out.duration = duration;
  // An action toast stays until dismissed, in Tron and here: the person needs
  // time to reach the action.
  else if (kind === "error" && !out.action) out.duration = ERROR_TOAST_DURATION_MS;

  if (kind === "warning") out.live = "alert";
  return out;
}

type Show = (title: unknown, options?: ToastCallOptions) => string;

export interface DvntToast extends Show {
  message: Show;
  success: Show;
  error: Show;
  info: Show;
  warning: Show;
  /** Hides one toast, or every toast without an id. */
  dismiss(id?: string): void;
}

/**
 * Builds the `toast` function for a store. Every method returns the toast's
 * id, or "" when nothing was shown, and none of them throws.
 */
export function createToast(store: ToastStoreLike): DvntToast {
  const show =
    (kind: ToastKind): Show =>
    (title, options) => {
      const tron = toTronToast(kind, title, options);
      if (!tron) return "";
      try {
        return store.show(tron);
      } catch {
        return "";
      }
    };

  const toast = show("message") as DvntToast;
  toast.message = show("message");
  toast.success = show("success");
  toast.error = show("error");
  toast.info = show("info");
  toast.warning = show("warning");
  toast.dismiss = (id) => {
    try {
      store.dismiss(id);
    } catch {
      // Nothing to hide is not the caller's problem.
    }
  };
  return toast;
}
