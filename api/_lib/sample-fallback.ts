/**
 * Detects whether a real Turso/local DB is configured.
 * When false, all handlers should return embedded sample data instead.
 */

export function hasDatabase(): boolean {
  const url = process.env["TURSO_DATABASE_URL"] ?? process.env["LIBSQL_URL"];
  if (!url) return false;
  // Explicit local file with no creds is fine too (libsql file: urls).
  if (url.startsWith("file:")) return true;
  return Boolean(process.env["TURSO_AUTH_TOKEN"] ?? process.env["LIBSQL_AUTH_TOKEN"]);
}
