import { chromium } from "playwright";
import assert from "node:assert/strict";
import { fixture } from "./fixture.js";
const f = await fixture();
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 782 },
    locale: "en-US",
    colorScheme: "dark",
  });
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = async (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await page.goto(f.base);
  await page.locator("[name=password]").fill(f.user);
  await click("Sign in");
  await click("Design assets");
  await page
    .locator(".panel")
    .nth(1)
    .getByText("Backups", { exact: true })
    .click();
  await page
    .locator(".panel")
    .nth(1)
    .getByText("This folder is empty")
    .waitFor();
  await click("Copy");
  await click("Start transfer");
  await page.getByText("Completed", { exact: true }).waitFor();
  await click("Files");
  await click("Design assets");
  await page
    .locator(".panel")
    .nth(1)
    .getByText("Design assets", { exact: true })
    .waitFor();
  await page
    .locator(".panel")
    .nth(1)
    .getByText("Backups", { exact: true })
    .waitFor();
  if (process.env.SCREENSHOTS)
    await page.screenshot({ path: "docs/workspace.png" });
  await click("العربية");
  await page.waitForSelector("html[dir=rtl]");
  await click("تغيير المظهر");
  await page.setViewportSize({ width: 1160, height: 760 });
  await page.waitForTimeout(220);
  if (process.env.SCREENSHOTS)
    await page.screenshot({ path: "docs/arabic.png" });
  await page.setViewportSize({ width: 375, height: 812 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await click("الحسابات");
  await click("ربط حساب");
  await page.locator("dialog input").fill("Demo");
  await click("إنشاء رابط الدخول");
  const link = await page.locator("dialog a").getAttribute("href");
  assert.equal(new URL(link).hostname, "accounts.google.com");
  await page.reload();
  await click("الحسابات");
  await click("ربط حساب");
  assert.equal(await page.locator("dialog a").getAttribute("href"), link);
  await page
    .locator("dialog input")
    .fill("http://127.0.0.1:53682/?code=bad&state=bad");
  await click("إتمام الربط");
  await page.waitForSelector("dialog [role=alert]");
  await click("إلغاء");
  await page.waitForSelector("dialog", { state: "detached" });
  await click("خروج");
  await page.waitForSelector("[name=password]");
  assert.deepEqual(errors, []);
  console.log(
    "Passed: sign-in, folder selection, transfer, Arabic RTL, mobile layout, OAuth, sign-out",
  );
} finally {
  await browser?.close();
  await f.close();
}
