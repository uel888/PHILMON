import { getStore } from "./_lib/store.js";
import { json } from "./_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function GET(): Promise<Response> {
  const store = getStore();
  return json(await store.stats());
}
