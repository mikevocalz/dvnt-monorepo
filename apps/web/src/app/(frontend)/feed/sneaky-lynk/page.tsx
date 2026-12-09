import { redirect } from "next/navigation";

/** Keep the public Lynks URL out of the dynamic username catchall. */
export default function SneakyLynkDiscoveryPage(): never {
  redirect("/feed/messages?tab=lynk");
}
