/**
 * Conformance runner: proves an app's assistant endpoint honours contract v1.
 * Used by each app's tests (in-process, via a `fetch` that calls the handlers)
 * and by the proxy's daily check (over HTTPS with a real credential).
 *
 * It never executes a write: a write probe is proposed, then executed only
 * with a tampered summary or no token, both of which must be refused.
 */

import { validateManifest, type Manifest } from "./manifest.js";

export interface ConformanceOptions {
  /** The app's assistant URL, e.g. https://daniellevy.app/recipes/api/assistant */
  url: string;
  /** Bearer credential for a real user. */
  token: string;
  fetch?: typeof fetch;
  /**
   * For an app's own tests: a valid input for every write tool, by name. With it, each write is
   * proposed and its tampered and unsigned copies must be refused; a write left out fails the run.
   * Without it (the daily check of a live app) only the tools that declare a probe are tried.
   */
  writeInputs?: Record<string, unknown>;
}

export interface ConformanceCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface ConformanceResult {
  ok: boolean;
  app?: string;
  toolsVersion?: string;
  checks: ConformanceCheck[];
}

export async function runConformance(opts: ConformanceOptions): Promise<ConformanceResult> {
  const f = opts.fetch ?? fetch;
  const checks: ConformanceCheck[] = [];
  const check = (name: string, ok: boolean, detail?: string) => {
    checks.push({ name, ok, ...(detail ? { detail } : {}) });
    return ok;
  };
  const post = async (body: unknown, auth = true) => {
    const res = await f(opts.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${opts.token}` } : {}) },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    return { status: res.status, data };
  };

  let manifest: Manifest;
  try {
    const res = await f(opts.url, { method: "GET" });
    manifest = (await res.json()) as Manifest;
    const errors = validateManifest(manifest);
    if (!check("manifest", res.ok && !errors.length, errors.join("; ") || (res.ok ? undefined : `HTTP ${res.status}`))) {
      return { ok: false, checks };
    }
  } catch (err) {
    check("manifest", false, err instanceof Error ? err.message : String(err));
    return { ok: false, checks };
  }

  const unauth = await post({ tool: manifest.tools[0].name, input: {} }, false);
  check("rejects unauthenticated calls", unauth.status === 401, `HTTP ${unauth.status}`);

  const unknown = await post({ tool: "__no_such_tool__", input: {} });
  check("rejects unknown tools", unknown.status === 400 && unknown.data.code === "unknown_tool", `HTTP ${unknown.status}`);

  for (const t of manifest.tools.filter((x) => x.kind === "read" && x.probe !== undefined)) {
    const r = await post({ tool: t.name, input: t.probe });
    check(`read ${t.name}`, r.status === 200 && r.data.ok === true, r.data.error ?? `HTTP ${r.status}`);
  }
  if (!manifest.tools.some((x) => x.kind === "read" && x.probe !== undefined)) {
    check("has a read probe", false, "no read tool declares a probe");
  }

  const writes = manifest.tools.filter((x) => x.kind === "write");
  const inputs = opts.writeInputs;
  const tried = inputs ? writes.filter((x) => x.name in inputs) : writes.filter((x) => x.probe !== undefined);
  if (inputs) {
    for (const t of writes.filter((x) => !(x.name in inputs))) check(`tries ${t.name}`, false, "no input for it in writeInputs");
    for (const name of Object.keys(inputs)) if (!writes.some((x) => x.name === name)) check(`tries ${name}`, false, "writeInputs names a write tool this app doesn't have");
  }
  for (const t of tried) {
    const proposed = await post({ tool: t.name, input: inputs ? inputs[t.name] : t.probe });
    const proposal = proposed.data.proposal;
    if (check(`propose ${t.name}`, proposed.status === 200 && typeof proposal?.confirmToken === "string", proposed.data.error ?? `HTTP ${proposed.status}`)) {
      const tampered = await post({ execute: { ...proposal, summary: `${proposal.summary} (tampered)` } });
      check(`refuses a tampered proposal: ${t.name}`, tampered.status === 403 && tampered.data.code === "confirm_token_mismatch", `HTTP ${tampered.status} ${tampered.data.code ?? ""}`.trim());
      const { confirmToken: _drop, ...unsigned } = proposal;
      const missing = await post({ execute: unsigned });
      check(`refuses an unsigned proposal: ${t.name}`, missing.status === 403 && missing.data.code === "confirm_token_missing", `HTTP ${missing.status} ${missing.data.code ?? ""}`.trim());
    }
  }
  if (writes.length && !tried.length) check("has a write probe", false, "no write tool declares a probe");

  return { ok: checks.every((c) => c.ok), app: manifest.app, toolsVersion: manifest.toolsVersion, checks };
}

/** A `fetch` that calls route handlers in-process, for app tests. */
export function handlerFetch(handlers: {
  GET(r: Request): Promise<Response>;
  POST(r: Request): Promise<Response>;
}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input instanceof Request ? input.url : String(input), init);
    return req.method === "GET" ? handlers.GET(req) : handlers.POST(req);
  }) as typeof fetch;
}
