"use client";

import { useEffect } from "react";
import { ToastProvider } from "@nyc-tron/ui/components/feedback/Toast";

import { toastHostStore, toastStore } from "./index";

/**
 * Renders the app-wide toast queue on web. Mount ONCE inside a client
 * component, as the last child of an element that covers the viewport: the
 * toast viewport is absolutely positioned over its parent.
 *
 * No safe-area hook here: the Next tree has no SafeAreaProvider, and the
 * viewport's own 12px edge padding clears a desktop window's edge.
 */
export function ToastHost() {
  useEffect(() => {
    toastHostStore.setState((state) => ({ mounted: state.mounted + 1 }));
    return () => toastHostStore.setState((state) => ({ mounted: state.mounted - 1 }));
  }, []);

  return <ToastProvider store={toastStore} placement="top" />;
}
