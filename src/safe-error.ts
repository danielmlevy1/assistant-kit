/**
 * What an error log may say: the kind of error, its code and where it happened.
 * Never the message: error messages quote what was being saved or read (a payee,
 * an email subject, a policy number, the model's own words), and logs outlive it.
 */
export function safeError(err: unknown): string {
  if (!(err instanceof Error)) {
    const o = (typeof err === "object" && err ? err : {}) as Record<string, unknown>;
    return [`non-error (${err === null ? "null" : typeof err})`, ...facts(o)].join(" ");
  }
  const o = err as unknown as Record<string, unknown>;
  const stack = String(err.stack ?? "");
  // The stack starts with the message, which may itself hold lines that look like frames.
  const from = err.message ? stack.indexOf(err.message) : -1;
  const frames = (from >= 0 ? stack.slice(from + err.message.length) : err.message ? "" : stack)
    .split("\n")
    .filter((l) => /^\s+at .+:\d+:\d+\)?$/.test(l))
    .slice(0, 4)
    .map((l) => l.trim());
  const cause = o.cause instanceof Error ? ` (caused by ${label(o.cause)}${facts(o.cause as unknown as Record<string, unknown>).map((f) => ` ${f}`).join("")})` : "";
  return [label(err), ...facts(o)].join(" ") + cause + (frames.length ? ` ${frames.join(" < ")}` : "");
}

const WORD = /^[\w./-]{1,60}$/;
function label(err: Error): string {
  return WORD.test(err.name) ? err.name : "Error";
}
function facts(o: Record<string, unknown>): string[] {
  return ["code", "status", "statusCode"].flatMap((k) => ((typeof o[k] === "string" || typeof o[k] === "number") && WORD.test(String(o[k])) ? [`${k}=${o[k]}`] : []));
}
