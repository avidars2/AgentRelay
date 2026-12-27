// For attack.live.ts: the two browsers and the programs of path-kit.ts, and between the phone and the real
// relay a hostile one. It is a STAND-IN at the level of whole messages, made with Playwright's route of a
// WebSocket. It has what every relay has: the sealed bytes, and the choice what becomes of them.
import type { Page } from "@playwright/test";
import { button, connection, expect, passkeyOf, test as base, type Kit } from "./path-kit";

// What becomes of a message. line: the number of the connection, from 1.
export type Way = (word: Buffer, pass: (word: Buffer) => void, line: number) => void;
export const honest: Way = (word, pass) => pass(word);
export type Wire = {
  up: Way; down: Way; lines: number;
  // All that passed, as the phone and the service sent it.
  seen: { line: number; way: "up" | "down"; word: Buffer }[];
};
export const test = base.extend<{ wire: Wire }>({
  wire: async ({ phone, programs }, use) => {
    const wire: Wire = { up: honest, down: honest, lines: 0, seen: [] };
    await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
      const line = ++wire.lines, real = socket.connectToServer();
      const take = (way: "up" | "down", to: { send(word: Buffer): void }) => (given: string | Buffer) => {
        const word = Buffer.from(given);
        wire.seen.push({ line, way, word });
        wire[way](word, bytes => { try { to.send(bytes); } catch { /* That side has closed. */ } }, line);
      };
      socket.onMessage(take("up", real));
      real.onMessage(take("down", socket));
    });
    await use(wire);
  }
});

export const deeds = ["change", "repeat", "swap", "drop"] as const;
export type Deed = typeof deeds[number];
// Does it to the next message, or for "swap" to the next two, and is honest again. done() is true after it.
export function once(deed: Deed): { way: Way; done(): boolean } {
  let done = false, held: Buffer | null = null;
  const way: Way = (word, pass) => {
    if (done) return pass(word);
    if (deed === "swap" && !held) return void (held = word);
    done = true;
    if (deed === "change") {
      const other = Buffer.from(word), at = Math.floor(other.length / 2);
      other[at] = other[at]! ^ 1;
      pass(other);
    } else if (deed === "repeat") {
      pass(word);
      pass(word);
    } else if (deed === "swap") {
      pass(word);
      pass(held!);
    }
  };
  return { way, done: () => done };
}

// From the link at the machine to a phone that is in, by clicks. As in path.live.ts, which tests each step.
export async function addPhone({ machine, phone }: Pick<Kit, "machine"> & { phone: Pick<Kit["phone"], "open"> }, prepare?: (page: Page) => Promise<void>) {
  const link = await machine.newLink(), dialog = machine.page.getByRole("dialog");
  const page = await phone.open();
  await prepare?.(page);
  await page.getByLabel("The link from the machine").fill(link);
  await button(page, "Use this link").click();
  const passkey = await passkeyOf(page);
  await button(page, "Add this browser").click();
  await button(page, "Make a passkey for this browser").click();
  await button(page, "Use it once to check").click();
  const shown = page.getByRole("group", { name: "Five groups to compare" });
  await expect(shown).toBeVisible();
  await dialog.getByLabel("The last 2 groups that the browser shows").fill((await shown.innerText()).trim().split(/\s+/).slice(3).join(" "));
  await dialog.getByLabel("Name").fill("The phone");
  await button(dialog, "Add").click();
  await expect(dialog.getByRole("alert")).toHaveText("The phone is added.");
  await button(dialog, "Close").click();
  await expect(connection(page)).toHaveText("Connected");
  return { page, passkey, link };
}
export * from "./path-kit";
