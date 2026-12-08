import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { privateGroupConfig } from "./access";
import { PrivateGroupTest } from "./private-group-test";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Private Sneaky Lynk connection test",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  if (!privateGroupConfig(process.env)) notFound();
  return <PrivateGroupTest />;
}
