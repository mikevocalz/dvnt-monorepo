import { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ToastProvider } from "@nyc-tron/ui/components/feedback/Toast";

import { toastHostStore, toastStore } from "./index";

/**
 * Renders the app-wide toast queue. Mount ONCE, as the last child of the root
 * layout's outermost full-screen view and inside SafeAreaProvider: the
 * viewport is absolutely positioned over its parent.
 *
 * Toasts sit at the top edge, below the status bar, where they do not cover
 * the tab bar or a sheet's primary action.
 */
export function ToastHost() {
  const insets = useSafeAreaInsets();

  useEffect(() => {
    toastHostStore.setState((state) => ({ mounted: state.mounted + 1 }));
    return () => toastHostStore.setState((state) => ({ mounted: state.mounted - 1 }));
  }, []);

  return (
    <ToastProvider
      store={toastStore}
      placement="top"
      insets={{ top: insets.top, bottom: insets.bottom, start: insets.left, end: insets.right }}
      viewportProps={{ colorScheme: "dark" }}
    />
  );
}
