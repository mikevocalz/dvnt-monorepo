import type { ReactNode } from "react";
import type { Viewport } from "next";
import "../(frontend)/globals.css";

export const viewport: Viewport = { viewportFit: "cover", themeColor: "#06070d" };

// Use the shared design system, but not the application providers. The
// private test must not run DVNT presence, chat, analytics, push, or billing.
export default function LynkTestLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body className="bg-[#06070d]">{children}</body></html>;
}
