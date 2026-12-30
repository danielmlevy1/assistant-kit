import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAssistantRoutes, defineTool, memoryNonceStore, safeError } from "../src/index.js";
import { call } from "./fixture.js";

const PRIVATE = "Rivka Example, policy 4417-A";

describe("safeError", () => {
  it("says what and where, never the message", () => {
    const err = Object.assign(new TypeError(`Bad value "${PRIVATE}"\n    at ${PRIVATE} (x.ts:1:2)`), { code: "P2002", status: 409, meta: { payee: PRIVATE } });
    const out = safeError(err);
    expect(out).toMatch(/^TypeError code=P2002 status=409 at .*safe-error\.test/);
    expect(out).not.toContain("Rivka");
    expect(safeError(new Error("outer " + PRIVATE, { cause: Object.assign(new Error(PRIVATE), { code: "ECONNRESET" }) }))).toMatch(/caused by Error code=ECONNRESET/);
    for (const odd of [PRIVATE, { message: PRIVATE, code: PRIVATE }, null, undefined, Object.assign(new Error(""), { name: PRIVATE })]) expect(safeError(odd)).not.toContain("Rivka");
  });

  it("is what a failing tool logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const routes = createAssistantRoutes({
      app: "sample", nonceStore: memoryNonceStore(), secret: () => "s", verifyUser: async () => ({ uid: "u1" }),
      tools: [defineTool({ name: "read_it", kind: "read", description: "Read.", input: z.object({}), probe: {}, run: async () => { throw new Error(PRIVATE); } })],
    });
    expect((await call(routes, { tool: "read_it", input: {} })).status).toBe(500);
    expect(JSON.stringify(log.mock.calls)).toContain("sample/read_it");
    expect(JSON.stringify(log.mock.calls)).not.toContain("Rivka");
    log.mockRestore();
  });
});
