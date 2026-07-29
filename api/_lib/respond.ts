export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache",
      ...(init.headers ?? {}),
    },
  });
}

export function badRequest(msg: string): Response {
  return json({ error: msg }, { status: 400 });
}

export function notFound(msg = "not found"): Response {
  return json({ error: msg }, { status: 404 });
}

export function methodNotAllowed(allowed: ReadonlyArray<string>): Response {
  return json({ error: `method not allowed; allowed: ${allowed.join(", ")}` }, { status: 405 });
}
