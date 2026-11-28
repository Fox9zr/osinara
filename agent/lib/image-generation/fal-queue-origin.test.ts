/**
 * `FAL_QUEUE_ORIGIN` override (Mia fork, owner decision of 28 November 2026): the queue origin
 * comes from the environment so a self-hosted shim can stand in for `queue.fal.run`; without the
 * variable the upstream default stays.
 *
 * Exports: nothing (test module).
 * Key constructs:
 * - `QUEUE_ORIGIN` is read once at import, so each case resets modules and imports afresh.
 * - Trailing slashes are dropped: the client concatenates `/${endpoint}`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadOrigin(): Promise<string> {
  vi.resetModules();
  const module = await import("./fal-queue-transport.js");
  return module.QUEUE_ORIGIN;
}

describe("QUEUE_ORIGIN", () => {
  it("is fal's queue without the variable", async () => {
    vi.stubEnv("FAL_QUEUE_ORIGIN", "");
    expect(await loadOrigin()).toBe("https://queue.fal.run");
  });

  it("follows FAL_QUEUE_ORIGIN without trailing slashes", async () => {
    vi.stubEnv("FAL_QUEUE_ORIGIN", " http://100.123.214.126:8789// ");
    expect(await loadOrigin()).toBe("http://100.123.214.126:8789");
  });
});
