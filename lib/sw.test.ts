import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

/** public/sw.js running against a pretend network and cache, already holding a good offline copy. */
function worker(network: () => Promise<Response>) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const saved = new Map<string, Response>([["/", new Response("the app")]]);
  const keyOf = (k: string | { url: string }) => (typeof k === "string" ? k : k.url);
  runInNewContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), {
    self: { location: { origin: "https://app.test" }, addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn) },
    caches: {
      open: async () => ({ put: async (k: string | { url: string }, r: Response) => void saved.set(keyOf(k), r) }),
      match: async (k: string | { url: string }) => saved.get(keyOf(k))?.clone(),
    },
    fetch: network,
    URL,
    Response,
  });
  return async (path: string) => {
    let answer: Promise<Response> | undefined;
    listeners.fetch({ request: { method: "GET", mode: "navigate", url: `https://app.test${path}` }, respondWith: (r: Promise<Response>) => (answer = r) });
    const shown = await (await answer!).text();
    await new Promise((r) => setTimeout(r)); // The copy is saved after the page is answered.
    return { shown, offline: await saved.get("/")!.clone().text() };
  };
}

describe("the offline copy", () => {
  it("is replaced by a page that loaded", async () => {
    const open = worker(async () => new Response("the newer app"));
    expect(await open("/")).toEqual({ shown: "the newer app", offline: "the newer app" });
  });

  it("survives a server error, which is still shown", async () => {
    const open = worker(async () => new Response("server error", { status: 500 }));
    expect(await open("/")).toEqual({ shown: "server error", offline: "the app" });
  });

  it("isn't replaced by another page", async () => {
    const open = worker(async () => new Response("privacy"));
    expect((await open("/privacy")).offline).toBe("the app");
  });

  it("opens when there is no network", async () => {
    const open = worker(async () => Promise.reject(new TypeError("offline")));
    expect((await open("/")).shown).toBe("the app");
  });
});
