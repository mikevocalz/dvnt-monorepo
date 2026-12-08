import { admitPrivateGroup } from "../access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request) {
  return admitPrivateGroup(request, process.env);
}
