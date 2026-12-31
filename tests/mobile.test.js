import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { fixture } from "./fixture.js";

test("mobile pairs on the web domain with scoped credentials, real RC calls and shared jobs", async (t) => {
  const origin = "https://files.example.org";
  const f = await fixture(undefined, origin);
  t.after(() => f.close());
  let cookie = "";
  async function admin(path, body, status = 200) {
    const r = await fetch(f.base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin,
        cookie,
        "X-CloudPairo": "1",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(r.status, status, path);
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    return r.json();
  }
  await admin("devices", null, 401);
  await admin("login", { password: f.user });
  assert.deepEqual(await admin("devices"), { url: origin, devices: [] });
  const basic = (d) =>
    "Basic " + Buffer.from(d.user + ":" + d.pass).toString("base64");
  async function call(device, path, params = {}, status = 200, headers = {}) {
    const r = await fetch(f.base + "/" + path, {
      method: "POST",
      headers: {
        Authorization: basic(device),
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(params),
    });
    const body = await r.text();
    assert.equal(r.status, status, path + " " + body.slice(0, 120));
    return status === 404 ? null : JSON.parse(body);
  }
  await call({ user: "admin", pass: f.user }, "core/version", {}, 401);
  await admin("devices", { name: "x", ids: [], canCopy: false }, 400);
  const read = await admin("devices", {
    name: "Tablet",
    ids: [f.ids[0]],
    canCopy: false,
  });
  const phone = await admin("devices", {
    name: "Phone",
    ids: f.ids,
    canCopy: true,
  });
  assert.equal(phone.url, origin);
  assert.notEqual(phone.user, read.user);
  const devices = await admin("devices");
  assert(!JSON.stringify(devices).includes(phone.pass));
  assert(!JSON.stringify(devices).includes("digest"));
  assert(!Object.hasOwn(devices.devices[0], "pass"));
  const cli = async (method, ...params) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.env.RCLONE_BIN || "rclone",
          ["rc", "--url", f.base, method, ...params],
          {
            env: {
              ...process.env,
              RCLONE_RC_USER: phone.user,
              RCLONE_RC_PASS: phone.pass,
            },
          },
        )
      ).stdout,
    );
  assert.match((await cli("core/version")).version, /^v1\./);
  assert.deepEqual((await cli("config/listremotes")).remotes, [
    "Google Drive",
    "pCloud",
  ]);
  assert.deepEqual(await call(read, "config/dump"), {
    "Google Drive": { type: "drive" },
  });
  assert.deepEqual(await call(read, "config/get", { name: "Google Drive" }), {
    type: "drive",
  });
  await call(read, "config/get", { name: "pCloud" }, 404);
  assert.equal((await call(phone, "config/providers")).providers.length, 4);
  const list = await cli(
    "operations/list",
    "fs=Google Drive:",
    "remote=Design assets",
  );
  assert(list.list.some((v) => v.Path === "Design assets/Icons"));
  assert(
    (
      await call(phone, "operations/stat", {
        fs: "Google Drive:/Design assets",
        remote: "Icons",
      })
    ).item.IsDir,
  );
  assert((await call(phone, "operations/about", { fs: "pCloud:" })).total > 0);
  for (const fs of [
    "pCloud:",
    ":local:",
    "/data",
    "Google Drive,token=x:",
    ":http:",
    "Google Drive:../x",
  ]) {
    await call(read, "operations/list", { fs }, fs.includes("..") ? 400 : 403);
  }
  await call(
    phone,
    "operations/list",
    { fs: "Google Drive:", remote: "../x" },
    400,
  );
  await call(phone, "config/create", {}, 404);
  await call(phone, "operations/deletefile", {}, 404);
  await call(phone, "sync/move", {}, 404);
  await call(
    phone,
    "core/command",
    { command: "delete", arg: ["Google Drive:"] },
    403,
  );
  const copy = {
    srcFs: "Google Drive:Design assets",
    dstFs: "pCloud:Archive/Copy",
    _async: true,
  };
  await call(read, "sync/copy", copy, 403);
  await call(phone, "sync/copy", { ...copy, dryRun: true }, 403);
  await call(
    phone,
    "sync/copy",
    { ...copy, _filter: { IncludeRule: ["*.png"] } },
    403,
  );
  await call(phone, "sync/copy", { ...copy, _config: { DryRun: true } }, 403);
  await call(phone, "sync/copy", { ...copy, srcFs: "Google Drive:" }, 400);
  const { jobid } = await call(phone, "sync/copy", copy);
  async function wait(jobid) {
    for (let i = 0; i < 100; i++) {
      const s = await call(phone, "job/status", { jobid });
      if (s.finished) {
        assert(s.success, JSON.stringify(s));
        return;
      }
      await pause(100);
    }
    assert.fail("copy timeout");
  }
  await wait(jobid);
  assert.equal(
    readFileSync(join(f.right, "Archive/Copy/Icons/icon.svg"), "utf8"),
    readFileSync(join(f.left, "Design assets/Icons/icon.svg"), "utf8"),
  );
  assert.equal((await admin("state")).jobs[0].spec.device, phone.user);
  assert((await cli("core/stats", "group=job/" + jobid)).bytes > 0);
  assert.deepEqual((await call(read, "job/list")).jobids, []);
  await call(read, "job/status", { jobid }, 404);
  const j2 = await call(
    phone,
    "operations/copyfile",
    {
      srcFs: "Google Drive:",
      srcRemote: "مستند.txt",
      dstFs: "pCloud:",
      dstRemote: "copy.txt",
    },
    202,
    { Prefer: "respond-async" },
  );
  await wait(j2.jobid);
  assert(readFileSync(join(f.right, "copy.txt"), "utf8").length > 0);
  const j3 = await call(phone, "core/command", {
    command: "copy",
    arg: ["Google Drive:مستند.txt", "pCloud:Archive"],
    _async: true,
  });
  await wait(j3.jobid);
  await admin("jobs", {
    mode: "copy",
    from: f.ids[0],
    to: f.ids[1],
    dir: false,
    path: "مستند.txt",
    folder: "Backups",
  });
  const web = (await cli("job/list")).jobids.at(-1);
  await call(phone, "job/stop", { jobid: web }, 403);
  await wait(web);
  await f.restart();
  assert.equal((await cli("job/status", "jobid=" + jobid)).success, true);
  await admin("login", { password: f.user });
  await admin("devices/revoke", { user: phone.user });
  await call(phone, "core/version", {}, 401);
  assert.equal((await call(read, "config/listremotes")).remotes.length, 1);
});
