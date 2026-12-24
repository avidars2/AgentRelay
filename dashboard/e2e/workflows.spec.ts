import { expect, test, type Page } from "@playwright/test";
import { goTo, open, ready, sizeName, sizes, variations, watch, type Section } from "./support/cells";
import { sideways } from "./support/audit";
import { record, shot } from "./support/evidence";

const main = (page: Page, name: Section) => page.getByRole("main", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const results = (page: Page) => page.getByRole("region", { name: "Results of your actions" });
async function simulate(page: Page, item: string) {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}
// The view of the workspace without what the last action left on the page.
const waiting = async (page: Page) => (await main(page, "Approvals").getByRole("heading", { level: 3 }).allTextContents()).join("|");

for (const size of sizes) for (const design of variations) test.describe(`${design} at ${sizeName(size)}`, { tag: size.width === 1280 ? "@smoke" : [] }, () => {
  test.use({ viewport: size });
  let seen: ReturnType<typeof watch>;
  test.beforeEach(({ page }) => { seen = watch(page); });
  test.afterEach(async ({ page }) => {
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect(seen).toEqual({ problems: [], outside: [] });
  });
  // The larger size is checked in the same way, but not pictured.
  const picture = async (page: Page, name: string) => {
    if (size.width === 1280) await shot(page, `workflow-${design}-${name}-${sizeName(size)}`);
  };

  test("normal: create a task, approve a request and send a message", async ({ page }) => {
    await open(page, design, "Tasks", "Approvals pending");
    await page.getByRole("button", { name: "New task", exact: true }).click();
    const form = page.getByRole("form", { name: "New task" });
    await form.getByLabel("Title").fill("Check the river sound");
    await form.getByLabel("Instruction").fill("Listen to the river bend at both ends. Change nothing.");
    await form.getByRole("button", { name: "Review and create" }).click();
    // Nothing exists before the operator confirms.
    await expect(page.getByRole("region", { name: "Task: Check the river sound" })).toHaveCount(0);
    await dialog(page).getByRole("button", { name: "Create task" }).click();
    await expect(page.getByRole("region", { name: "Task: Check the river sound" })).toContainText("Not sent");
    await expect(results(page)).toContainText("Confirmed");

    await goTo(page, "Approvals");
    const asked = main(page, "Approvals").locator(".ap-request");
    const action = await asked.getByRole("heading").innerText();
    await asked.getByRole("button", { name: /^(Approve|Confirm result)$/ }).click();
    const confirm = dialog(page).getByRole("button", { name: /^(Approve|Confirm result)$/ });
    await expect(confirm).toHaveAttribute("aria-disabled", "true");
    await dialog(page).getByRole("textbox").fill("Read the scope and the target.");
    await confirm.click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(main(page, "Approvals")).toContainText("Confirmed by the service.");
    await expect(main(page, "Approvals").locator(".ap-request").getByRole("heading", { name: action, exact: true })).toHaveCount(0);

    await goTo(page, "Messages");
    const words = "Tell me when the package is ready.";
    await page.getByRole("radio", { name: "One agent" }).check();
    await page.getByRole("combobox", { name: "Agent", exact: true }).selectOption({ label: "Iris, orchestrator" });
    await page.getByRole("textbox", { name: "Message" }).fill(words);
    await page.getByRole("button", { name: "Review and send" }).click();
    await dialog(page).getByRole("button", { name: "Send to Iris" }).click();
    const sent = main(page, "Messages").getByRole("article").filter({ hasText: words });
    await expect(sent).toContainText("You (operator)");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
    // The simulated recipient answers a moment later, as its own result.
    await expect(sent.getByRole("list", { name: "Result for each recipient" })).toContainText(/Delivered|Acknowledged|Accepted/);
    await picture(page, "normal");
    // Finding R3. A confirmation keeps its place when one below it has left, so it can lie over the form.
    const under = await main(page, "Messages").evaluate(own => {
      const boxes = [...document.querySelectorAll(".notice")].map(item => item.getBoundingClientRect());
      return [...own.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea")].filter(item => {
        const at = item.getBoundingClientRect();
        return boxes.some(box => at.right > box.left && at.left < box.right && at.bottom > box.top && at.top < box.bottom);
      }).map(item => item.getAttribute("aria-label") ?? item.closest("label")?.querySelector("span")?.textContent ?? item.textContent ?? item.tagName);
    });
    record("finding", { id: "R3", design, size: sizeName(size), what: "fields and buttons of Messages in part under the confirmation of the last message", value: under.join(", ") || "none" });
  });

  test("failure: a failed task says why, and a lost answer is unknown until the same request is repeated", async ({ page }) => {
    await open(page, design, "Tasks", "Build failure");
    await page.getByRole("button", { name: "Package the canyon map", exact: true }).click();
    const detail = page.getByRole("region", { name: "Task: Package the canyon map" });
    await expect(detail).toContainText("Failed.");
    await expect(detail).toContainText("Recorded reason: Packaging ran out of memory twice");
    await simulate(page, "Lose the reply to my next action");
    await page.getByRole("button", { name: "Freeze all" }).click();
    await dialog(page).getByRole("button", { name: "Freeze all" }).click();
    await expect(dialog(page)).toContainText("No answer. It may have happened.");
    await expect(dialog(page)).not.toContainText("Confirmed");
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(results(page)).toContainText("No answer. It may have happened.");
    await picture(page, "failure");
    await results(page).getByRole("button", { name: "Retry same request" }).click();
    await expect(results(page)).toContainText("Confirmed");
    await expect(results(page)).not.toContainText("No answer");
    await expect(page.getByRole("button", { name: "Resume work" })).toBeVisible();
  });

  test("refresh: a reload keeps the place and brings back the seeded data without an error", async ({ page }) => {
    await open(page, design, "Tasks", "Overnight");
    await page.getByRole("button", { name: "Freeze all" }).click();
    await dialog(page).getByRole("button", { name: "Freeze all" }).click();
    await expect(page.getByRole("button", { name: "Resume work" })).toBeVisible();
    await page.reload();
    await ready(page, design, "Tasks", "Overnight");
    // The preview has no store. It must not keep half of an old state.
    await expect(page.getByRole("button", { name: "Freeze all" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Connected" })).toBeVisible();
    await expect(results(page).getByRole("article")).toHaveCount(0);
  });

  test("denial: a refused decision says why and decides nothing", async ({ page }) => {
    await open(page, design, "Approvals", "Approvals pending");
    const before = await waiting(page);
    const asked = main(page, "Approvals").locator(".ap-request");
    await simulate(page, "Change the target before my next action");
    await asked.getByRole("button", { name: /^(Approve|Confirm result)$/ }).click();
    await dialog(page).getByRole("textbox").fill("Read the scope and the target.");
    await dialog(page).getByRole("button", { name: /^(Approve|Confirm result)$/ }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Not done.");
    expect((await dialog(page).getByRole("alert").innerText()).replace("Not done.", "").trim().length).toBeGreaterThan(20);
    await expect(dialog(page).getByRole("button", { name: "Review the latest state" })).toBeVisible();
    await picture(page, "denial");
    // Finding R4. With the refusal in it, the dialog and what it can do are still in sight as a whole. Only its text may scroll.
    expect(await dialog(page).evaluate(item => item.scrollHeight - item.clientHeight)).toBeLessThanOrEqual(0);
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });
    for (const button of await dialog(page).locator(".dialog-actions").getByRole("button").all()) await expect(button).toBeInViewport({ ratio: 1 });
    record("finding", { id: "R4", design, size: sizeName(size), what: "text of the refused dialog that has to be scrolled",
      value: `${await dialog(page).locator(".dialog-body").evaluate(item => item.scrollHeight - item.clientHeight)} px` });
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(results(page)).toContainText("Not done");
    await expect(main(page, "Approvals")).toContainText("Refused by the service. Nothing was decided.");
    expect(await waiting(page)).toBe(before);
    // Looking again and deciding works, so the refusal is no dead end.
    await asked.getByRole("button", { name: /^(Approve|Confirm result)$/ }).click();
    await dialog(page).getByRole("textbox").fill("Read it again.");
    await dialog(page).getByRole("button", { name: /^(Approve|Confirm result)$/ }).click();
    await expect(main(page, "Approvals")).toContainText("Confirmed by the service.");
  });

  test("reconnect: old data says so, nothing can be sent, and all of it ends with the connection", async ({ page }) => {
    await open(page, design, "Overview", "Laptop offline");
    await simulate(page, "Take the workspace service offline");
    const old = page.locator(".stale");
    await expect(old).toContainText("The workspace below is as it was at 08:30");
    await expect(page.getByRole("status").filter({ hasText: "Service offline" })).toBeVisible();
    const freeze = page.getByRole("button", { name: "Freeze all" });
    await expect(freeze).toHaveAttribute("aria-disabled", "true");
    await expect(freeze).toHaveAccessibleDescription(/Not connected to the workspace service/);
    await freeze.click({ force: true });
    await expect(dialog(page)).toHaveCount(0);
    await picture(page, "offline");
    for (const section of ["Tasks", "Approvals", "History", "Overview"] as const) {
      await goTo(page, section);
      await expect(old).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
    await simulate(page, "Bring the workspace service back");
    await expect(old).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Connected" })).toBeVisible();
    await expect(main(page, "Overview")).not.toContainText(/last view that arrived|may be old/);
    await expect(freeze).not.toHaveAttribute("aria-disabled", "true");
    // The machine of the scenario comes back on its own, and its tasks are still not claimed to be fine.
    await simulate(page, "Reconnect Build laptop");
    await goTo(page, "Machines");
    await expect(main(page, "Machines").getByRole("row", { name: /Build laptop/ })).toContainText("Connected");
    await goTo(page, "Tasks");
    await expect(main(page, "Tasks").getByRole("listitem").filter({ hasText: "Package the canyon map" })).toContainText("Outcome unknown");
  });
});
