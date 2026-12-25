import { describe, expect, it } from "vitest";

import { heldOpen } from "./held-open";
import { shutDown } from "./shutdown";

const fail = (error: unknown) => Response.json({ error: String(error) }, { status: 500 });

describe("heldOpen", () => {
  it("keeps the process up on shutdown until a held answer is sent", async () => {
    let finish!: (value: unknown) => void;
    const response = heldOpen(() => new Promise((resolve) => (finish = resolve)), fail);
    const text = response.text();

    let ended = false;
    const ending = shutDown().then(() => (ended = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ended).toBe(false);

    finish({ revision: "next" });
    expect(JSON.parse(await text)).toEqual({ revision: "next" });
    await ending;
    expect(ended).toBe(true);
  });
});
