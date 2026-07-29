/**
 * Store factory for Vercel serverless functions.
 *
 * Each function invocation creates a fresh client; libsql connections
 * are cheap and the client handles its own connection pool.
 */

import { LibsqlStore } from "../../src/store/libsqlStore.js";

export function getStore(): LibsqlStore {
  const url = process.env["TURSO_DATABASE_URL"]
    ?? process.env["LIBSQL_URL"]
    ?? "file:./data/calamity.db";  // local fallback
  const authToken = process.env["TURSO_AUTH_TOKEN"]
    ?? process.env["LIBSQL_AUTH_TOKEN"];
  const opts: { url: string; authToken?: string } = { url };
  if (authToken !== undefined) opts.authToken = authToken;
  return new LibsqlStore(opts);
}
