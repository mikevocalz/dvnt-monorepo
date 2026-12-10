/**
 * `confirm()`: ask a yes/no question from anywhere and await the answer.
 *
 *   import { confirm } from "@dvnt/app/lib/confirm";
 *   if (await confirm({ title: "Delete this post?", message: "This can't be undone.",
 *                       confirmLabel: "Delete post", destructive: true })) { ... }
 *
 * State lives in this Zustand store; `<ConfirmHost />` (./ConfirmHost) draws
 * it and must be mounted once in the root layout: the system alert on iOS and
 * Android, NYC-Tron UI's AlertDialog on web. Without a host the promise stays pending: nothing was asked, so
 * there is no answer to give.
 *
 * NOT covered: `Alert.alert` with three or more buttons, or with a text
 * input. This is a two-way question.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

import {
  INITIAL_CONFIRM_STATE,
  PRESENT_NEXT_DELAY_MS,
  enqueue,
  promote,
  settle,
  type ConfirmOptions,
  type ConfirmState,
} from "./confirm-model.ts";

export type { ConfirmOptions, ConfirmRequest } from "./confirm-model.ts";

/** Timer, injectable so tests do not wait on a real clock. */
export interface ConfirmScheduler {
  set(run: () => void, ms: number): unknown;
}

export interface ConfirmController {
  store: StoreApi<ConfirmState>;
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Answers the dialog with `id`. A stale id is ignored. */
  answer(id: number, confirmed: boolean): void;
}

export function createConfirmController(
  scheduler: ConfirmScheduler = { set: (run, ms) => setTimeout(run, ms) },
): ConfirmController {
  const store = createStore<ConfirmState>(() => INITIAL_CONFIRM_STATE);
  // Promise resolvers are not state: nothing renders from them.
  const resolvers = new Map<number, (confirmed: boolean) => void>();

  return {
    store,
    confirm(options) {
      return new Promise<boolean>((resolve) => {
        const result = enqueue(store.getState(), options);
        resolvers.set(result.request.id, resolve);
        store.setState(result.state, true);
      });
    },
    answer(id, confirmed) {
      const before = store.getState();
      const after = settle(before, id);
      if (after === before) return;
      store.setState(after, true);
      const resolve = resolvers.get(id);
      resolvers.delete(id);
      resolve?.(confirmed);
      scheduler.set(() => store.setState(promote(store.getState()), true), PRESENT_NEXT_DELAY_MS);
    },
  };
}

const controller = createConfirmController();

export const confirmStore = controller.store;
export const confirm = controller.confirm;
export const answerConfirm = controller.answer;
