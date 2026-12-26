// #48, step 7. The built page in Chromium, the real relay and the service's own remote access, all
// of them together. ../remote.config.ts runs it with the tests of the page against a double.
import { expect, test } from "@playwright/test";
import { beatText } from "../../src/live/contracts/channel";
import { remoteText } from "../../src/live/remote/source";
import { serveRelay } from "../support/relay-kit";

test("the page works through the real relay, keeps its order when Web Crypto finishes backwards, and comes back after a restart", async ({ context }) => {
  const served = await serveRelay();
  try {
    // Of the frames that are sealed close together each is done sooner than the one before.
    await context.addInitScript(() => {
      const { encrypt } = SubtleCrypto.prototype;
      let open = 0;
      SubtleCrypto.prototype.encrypt = async function (...args) {
        const wait = Math.max(0, 60 - 10 * open++);
        try {
          const sealed = await encrypt.apply(this, args);
          await new Promise(done => { setTimeout(done, wait); });
          return sealed;
        } finally { open--; }
      };
    });
    const key = await served.enrol(context);
    const page = await context.newPage();
    const answer = await page.goto(served.origin);
    expect(answer!.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    const status = page.locator(".shell-bar .connection");
    await expect(status).toHaveText("Connected");
    await expect(page.getByText(/^River Studio/)).toBeVisible();
    expect(served.pages.map(item => item.key)).toEqual([key]);

    served.change({ name: "Lake Studio" });
    await expect(page.getByText("Lake Studio").first()).toBeVisible();

    // Each beat has one answer. Out of order they would end the connection.
    const [first] = served.pages;
    const before = first!.texts.length;
    for (let i = 0; i < 6; i++) first!.line.send(beatText);
    await expect.poll(() => first!.texts.length - before).toBe(6);

    await page.getByRole("button", { name: "Freeze all", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Freeze all", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("region", { name: "Results of your actions" }).getByText("All work is frozen.")).toBeVisible();
    expect(served.actions.map(action => action.kind)).toEqual(["freeze"]);
    expect(served.pages.length).toBe(1);

    await served.restart();
    await expect(status).toContainText("Reconnecting");
    await expect(status).toHaveText("Connected", { timeout: 15_000 });
    expect([served.pages.length, served.actions.length]).toEqual([2, 1]);

    await served.remote.stop();
    await expect(page.getByText(remoteText.bye.shutdown![0])).toBeVisible();
    expect(served.log.some(event => event.event === "refused" || event.event === "repeatedKey")).toBe(false);
  } finally {
    try { await Promise.all(context.pages().map(page => page.close())); } finally { await served.stop(); }
  }
});
