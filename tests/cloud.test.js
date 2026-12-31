import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { fixture } from "./fixture.js";
test("cloud transfer and authentication", async (t) => {
  const provider = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        access_token: "fixture-token",
        expires_in: 3600,
        token_type: "bearer",
        refresh_token: "fixture-refresh",
      }),
    );
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  t.after(() => provider.close());
  process.env.RCLONE_DRIVE_TOKEN_URL =
    "http://127.0.0.1:" + provider.address().port + "/token";
  const f = await fixture();
  t.after(() => f.close());
  let cookie = "";
  const [from, to] = f.ids;
  async function request(path, body, status = 200, origin = f.base) {
    const res = await fetch(f.base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        cookie,
        origin,
        "Content-Type": "application/json",
        "X-CloudPairo": "1",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data).slice(0, 160));
    if (res.headers.has("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    return data;
  }
  const login = () => request("login", { password: f.user });
  await request("state", null, 401);
  await request("login", { password: f.user }, 403, "https://example.org");
  await request("login", { password: "wrong" }, 401);
  await login();
  await request("files?id=" + from + "&path=../outside", null, 400);
  await request("files?id=" + from + "&path=/absolute", null, 400);
  await request("files?id=not-an-account", null, 400);
  assert(
    (await request("files?id=" + from)).some(
      (a) => a.name === "Design assets" && a.dir,
    ),
  );
  const spec = {
    from,
    to,
    path: "Design assets",
    folder: "Archive",
    mode: "copy",
    dir: true,
  };
  for (const invalid of [
    { path: "" },
    { path: "../outside" },
    { folder: "a/../b" },
    { to: from },
    { mode: "move" },
    { mode: "sync" },
    { every: 3 },
  ])
    await request("jobs", { ...spec, ...invalid }, 400);
  async function wait(id, status = "completed") {
    for (let i = 0; i < 140; i++) {
      const job = (await request("state")).jobs.find((j) => j.id === id);
      if (!["queued", "running"].includes(job.status)) {
        assert.equal(job.status, status, JSON.stringify(job));
        return job;
      }
      await pause(100);
    }
    assert.fail("Job timeout");
  }
  const copy = await request("jobs", { ...spec, every: 24 });
  const j = await wait(copy.id);
  assert(j.stats.bytes > 0);
  assert(existsSync(join(f.right, "Archive/Design assets/empty")));
  assert.equal(
    readFileSync(join(f.right, "Archive/Design assets/Icons/icon.svg"), "utf8"),
    readFileSync(join(f.left, "Design assets/Icons/icon.svg"), "utf8"),
  );
  assert(!existsSync(join(f.right, "Archive/Travel photos")));
  await request("remove", { id: to }, 409);
  await request("action", { cmd: "unschedule", id: j.schedule });
  const conflict = await request("jobs", {
    ...spec,
    folder: "",
    path: "conflict.txt",
    dir: false,
  });
  assert.equal((await wait(conflict.id, "failed")).error, "conflict");
  assert.equal(
    readFileSync(join(f.right, "conflict.txt"), "utf8"),
    "different",
  );
  const moved = await request("jobs", {
    ...spec,
    mode: "move",
    path: "مستند.txt",
    dir: false,
    confirm: true,
  });
  await wait(moved.id);
  assert(!existsSync(join(f.left, "مستند.txt")));
  assert(existsSync(join(f.right, "Archive/مستند.txt")));
  await f.restart();
  await request("state", null, 401);
  await login();
  assert.equal((await request("state")).jobs.length, 3);
  for (const [provider, hostname] of Object.entries({
    drive: "accounts.google.com",
    pcloud: "my.pcloud.com",
    dropbox: "www.dropbox.com",
    box: "app.box.com",
  })) {
    const flow = await request("connect", { provider, name: "Test account" });
    assert.equal((await request("pending")).flow.id, flow.id);
    const url = new URL(flow.url);
    assert.equal(url.hostname, hostname);
    await request("connect", { provider, name: "Other account" }, 409);
    for (const callback of [
      "https://example.org/?code=test&state=test",
      flow.origin + "/?code=test&state=test",
      flow.origin + "/?state=" + url.searchParams.get("state"),
    ])
      await request("finish", { callback, id: flow.id }, 400);
    await request("finish", { id: flow.id, cancel: true });
    assert.equal((await request("pending")).flow, null);
  }
  assert.equal((await request("state")).accounts.length, 2);
  const flow = await request("connect", {
    name: "Browser login",
    provider: "drive",
  });
  const callback = new URL(flow.origin);
  callback.searchParams.set("code", "fixture-code");
  callback.searchParams.set(
    "state",
    new URL(flow.url).searchParams.get("state"),
  );
  await request("finish", { callback: callback.href, id: flow.id });
  await request("finish", { callback: callback.href, id: flow.id }, 409);
  const view = await request("state");
  assert.equal(view.accounts.length, 3);
  assert(!JSON.stringify(view).includes("fixture-token"));
  assert(
    readFileSync(join(f.dir, "rclone.conf"), "utf8").includes("fixture-token"),
  );
  await request("remove", { id: flow.id });
  assert(
    !readFileSync(join(f.dir, "rclone.conf"), "utf8").includes("fixture-token"),
  );
  await request("logout", {});
  await request("state", null, 401);
});
