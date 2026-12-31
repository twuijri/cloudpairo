import { chromium } from "playwright";
import { request } from "node:http";
import { Server } from "node:https";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { fixture } from "./fixture.js";

// Put the actual frontend and API on the same temporary TLS origin.
const secure = new Server();
secure.listen(0, "127.0.0.1");
await once(secure, "listening");
const origin = "https://127.0.0.1:" + secure.address().port;
const f = await fixture(undefined, origin);
let browser;
try {
  const key = join(f.dir, "key.pem"),
    cert = join(f.dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  secure.setSecureContext({ key: readFileSync(key), cert: readFileSync(cert) });
  secure.on("request", (req, res) => {
    const upstream = request(
      f.base + req.url,
      { method: req.method, headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    locale: "en-US",
    viewport: { width: 375, height: 812 },
  });
  page.setDefaultTimeout(5000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const fit = async () =>
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll("dialog")].every(
            (d) => d.scrollWidth <= d.clientWidth + 1,
          ),
      ),
    );
  await page.goto(origin);
  await page.locator("[name=password]").fill(f.user);
  await click("Sign in");
  await click("Mobile");
  await page.getByText(origin, { exact: true }).waitFor();
  await fit();
  await click("العربية");
  await click("ربط جهاز");
  await page.locator("[name=device]").fill("My phone");
  await page.locator("[name=scope]").first().check();
  await page.locator("[name=allowCopy]").check();
  await click("إنشاء رمز الربط");
  await page.locator("dialog [role=alert]").waitFor();
  await page.locator("[name=scope]").last().check();
  await click("إنشاء رمز الربط");
  await page.locator(".pairResult > svg").waitFor();
  await page.locator("dialog summary").click();
  await fit();
  const [url, user, pass] = await page.locator("dialog code").allTextContents();
  assert.equal(url, origin);
  const auth = "Basic " + Buffer.from(user + ":" + pass).toString("base64");
  const call = () =>
    page.request.post(origin + "/config/listremotes", {
      headers: { Authorization: auth },
      data: {},
    });
  assert.deepEqual((await (await call()).json()).remotes, [
    "Google Drive",
    "pCloud",
  ]);
  if (process.env.PAIR_SNAPSHOT) {
    await page.screenshot({
      path: join(process.env.PAIR_SNAPSHOT, "pair-dialog.png"),
    });
    await page
      .locator(".pairResult > svg")
      .screenshot({ path: join(process.env.PAIR_SNAPSHOT, "code.png") });
  }
  await click("تم");
  await page.reload();
  await click("الجوال");
  await page.getByText("My phone", { exact: true }).waitFor();
  assert(!(await page.content()).includes(pass));
  await fit();
  if (process.env.PAIR_SNAPSHOT)
    await page.screenshot({
      path: join(process.env.PAIR_SNAPSHOT, "pair-list.png"),
    });
  page.once("dialog", (dialog) => dialog.accept());
  await click("إلغاء الربط");
  await page.getByText("ما فيه أجهزة مرتبطة").waitFor();
  assert.equal((await call()).status(), 401);
  console.log(
    "Passed: HTTPS pairing, QR and manual details, Arabic mobile layout, reload, revocation",
  );
} finally {
  await browser?.close();
  secure.close();
  await f.close();
}
