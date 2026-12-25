import { describe, expect, it } from "vitest";
import { fromBase64, isPdf, ticketFileName, ticketName, ticketsToDrop, toBase64 } from "./tickets";

const bytes = (s: string) => new TextEncoder().encode(s);

it("knows a PDF by its own bytes, whatever the phone calls it", () => {
  expect(isPdf(bytes("%PDF-1.7\n"))).toBe(true);
  expect(isPdf(bytes("\n\n%PDF-1.4"))).toBe(true);
  expect(isPdf(bytes("<!doctype html><script>"))).toBe(false);
  expect(isPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);
  expect(isPdf(new Uint8Array())).toBe(false);
});

describe("ticket names", () => {
  it("drops the ending and the underscores", () => {
    expect(ticketName("boarding_pass_LHR.pdf")).toBe("boarding pass LHR");
    expect(ticketName("Hotel St. Pancras.pdf")).toBe("Hotel St. Pancras");
  });
  it("calls a camera's or a screenshot's name just a ticket", () => {
    for (const n of ["IMG_4312.HEIC", "image.jpg", "Screenshot 2026-12-30 at 9.41.12 AM.png", "20261230_101500.jpg", ".pdf", ""]) expect(ticketName(n)).toBe("Ticket");
  });
  it("gives a file name that any phone accepts", () => {
    expect(ticketFileName({ name: "Rome / Florence: 9:40", type: "application/pdf" })).toBe("Rome   Florence  9 40.pdf");
  });
});

it("carries a file through base64 unchanged", () => {
  const big = Uint8Array.from({ length: 100_003 }, (_, i) => (i * 7) % 256);
  expect(fromBase64(toBase64(big))).toEqual(big);
});

describe("which copies leave the device", () => {
  const kept = [
    { id: "a", plan_id: "mine" },
    { id: "gone", plan_id: "mine" },
    { id: "b", plan_id: "other" },
    { id: "c", plan_id: "left" },
  ];
  it("drops removed or hidden tickets and trips you've left, and nothing it didn't check", () => {
    expect(ticketsToDrop(kept, [{ id: "a", plan_id: "mine" }], ["mine"], ["mine", "other"])).toEqual(["gone", "c"]);
  });
  it("keeps other trips' tickets when the list of trips isn't known", () => {
    expect(ticketsToDrop(kept, [{ id: "a", plan_id: "mine" }], ["mine"], [])).toEqual(["gone"]);
  });
});
