import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

process.umask(0o077);
export const data = resolve(process.env.DATA_DIR || "data");
mkdirSync(data, { recursive: true, mode: 0o700 });
const conf = resolve(data, "rclone.conf");
writeFileSync(conf, "", { flag: "a" });
chmodSync(conf, 0o600);
export const db = new DatabaseSync(resolve(data, "cloud.sqlite"));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, provider TEXT);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, spec TEXT, status TEXT, created INTEGER, stats TEXT DEFAULT '{}', error TEXT DEFAULT '', ended INTEGER, schedule TEXT);
CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, spec TEXT, every INTEGER, next INTEGER);
UPDATE jobs SET status='interrupted' WHERE status='running';`);
export function check(ok, error = "invalid", status = 400) {
  if (!ok) throw Object.assign(new Error(error), { status, publicCode: error });
}
export const accounts = () =>
  db.prepare("SELECT * FROM accounts ORDER BY rowid").all();
export const uid = () => randomUUID().replaceAll("-", "");
export function account(id) {
  check(typeof id === "string" && /^[a-f0-9]{32}$/.test(id));
  const row = db.prepare("SELECT * FROM accounts WHERE id=?").get(id);
  check(row, "account", 404);
  return row;
}
export function location(id, path) {
  account(id);
  check(
    typeof path === "string" &&
      path.length <= 4096 &&
      !/[\\\x00-\x1f\x7f]/.test(path) &&
      (!path || path.split("/").every((s) => s && s !== "." && s !== "..")),
    "path",
  );
  return "cloud" + id + ":" + path;
}
export const bin = process.env.RCLONE_BIN || "rclone";
export const base = [
  "--config",
  conf,
  "--ask-password=false",
  "--contimeout",
  "15s",
  "--timeout",
  "90s",
];
export async function command(args, timeout = 60000) {
  try {
    return (
      await promisify(execFile)(bin, [...base, ...args], {
        timeout,
        maxBuffer: 32 * 1024 * 1024,
      })
    ).stdout;
  } catch (e) {
    check(
      false,
      e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "large" : "remote",
      502,
    );
  }
}
export async function browse(id, path) {
  const rows = JSON.parse(
    await command(["lsjson", "--no-mimetype", "--", location(id, path)]),
  );
  return rows.map(({ Name, Size, IsDir, ModTime }) => ({
    name: Name,
    size: Size,
    dir: IsDir,
    date: ModTime,
  }));
}
const providers = {
  drive: "accounts.google.com",
  pcloud: "my.pcloud.com",
  dropbox: "www.dropbox.com",
  box: "app.box.com",
};
let flow;
const loop = "http://127.0.0.1:53682";
export function validateCallback(raw, f) {
  check(typeof raw === "string" && raw.length < 16384, "callback");
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    check(false, "callback");
  }
  check(
    u.origin === f.origin &&
      u.pathname === "/" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      u.searchParams.getAll("state").length === 1 &&
      u.searchParams.get("state") === f.state &&
      u.searchParams.getAll("code").length === 1 &&
      u.searchParams.get("code") &&
      !u.searchParams.has("error"),
    "callback",
  );
  const query = new URLSearchParams({
    code: u.searchParams.get("code"),
    state: f.state,
  });
  if (f.provider === "pcloud") {
    const host = u.searchParams.get("hostname") || "api.pcloud.com";
    check(["api.pcloud.com", "eapi.pcloud.com"].includes(host), "callback");
    query.set("hostname", host);
  }
  return loop + "/?" + query;
}
async function discard(f) {
  if (!f || f !== flow) return;
  f.saving = true;
  clearTimeout(f.timer);
  f.child.kill();
  await f.done;
  await command(["config", "delete", "cloud" + f.id]).catch(() => {});
  if (flow === f) flow = null;
}
export function pending(owner) {
  if (!flow || flow.owner !== owner || flow.saving || !flow.url) return null;
  const { id, url, name, provider, origin } = flow;
  return { id, url, name, provider, origin };
}
export async function cancelLogin(owner) {
  if (flow && flow.owner === owner && !flow.saving) await discard(flow);
}
export async function begin(owner, { provider, name }) {
  check(!flow, "busy", 409);
  check(
    Object.hasOwn(providers, provider) &&
      typeof name === "string" &&
      name.trim() &&
      name.length <= 50,
  );
  name = name.trim();
  check(
    !db.prepare("SELECT id FROM accounts WHERE name=?").get(name),
    "duplicate",
    409,
  );
  const id = uid(),
    child = spawn(
      bin,
      [
        ...base,
        "config",
        "create",
        "cloud" + id,
        provider,
        "config_is_local=true",
        "config_auth_no_browser=true",
        "--no-output",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
  const done = new Promise((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
  const f = (flow = { id, child, done, owner, name, provider });
  f.timer = setTimeout(() => {
    if (!f.saving) void discard(f);
  }, 600000);
  try {
    const url = await new Promise((ok, fail) => {
      const timer = setTimeout(fail, 15000);
      let buffer = "";
      child.stderr.setEncoding("utf8").on("data", (s) => {
        buffer = (buffer + s).slice(-8192);
        const match = buffer.match(
          /http:\/\/127\.0\.0\.1:53682\/auth\?state=[\w-]+(?=\s)/,
        );
        if (match) {
          clearTimeout(timer);
          ok(match[0]);
        }
      });
      done.then(() => {
        clearTimeout(timer);
        fail();
      });
    });
    const reply = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(4000),
    });
    const link = new URL(reply.headers.get("location"));
    f.state = new URL(url).searchParams.get("state");
    f.origin = new URL(link.searchParams.get("redirect_uri")).origin;
    check(
      link.origin === "https://" + providers[provider] &&
        link.searchParams.get("state") === f.state &&
        [loop, "http://localhost:53682"].includes(f.origin),
    );
    f.url = link.href;
    return pending(owner);
  } catch {
    await discard(f);
    check(false, "oauth", 502);
  }
}
export async function finish(owner, { id, callback, cancel }) {
  const f = flow;
  check(f && f.owner === owner && id === f.id && !f.saving, "expired", 409);
  if (cancel) {
    await discard(f);
    return {};
  }
  const url = validateCallback(callback, f);
  f.saving = true;
  try {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(60000),
    });
    await res.body?.cancel();
    check(
      res.ok &&
        (await Promise.race([
          f.done,
          new Promise((r) => setTimeout(() => r(false), 60000).unref()),
        ])),
    );
    const list = JSON.parse(await command(["config", "dump"]));
    const entry = list["cloud" + id];
    check(entry?.type === f.provider && JSON.parse(entry.token).access_token);
    db.prepare("INSERT INTO accounts VALUES (?,?,?)").run(
      id,
      f.name,
      f.provider,
    );
    clearTimeout(f.timer);
    flow = null;
    return { id };
  } catch {
    await discard(f);
    check(false, "oauth", 502);
  }
}
export function stopAuth() {
  flow?.child.kill();
}
export async function removeAccount(id) {
  account(id);
  const linked = [
    ...db
      .prepare("SELECT spec FROM jobs WHERE status IN ('queued','running')")
      .all(),
    ...db.prepare("SELECT spec FROM schedules").all(),
  ].some((row) =>
    [JSON.parse(row.spec).from, JSON.parse(row.spec).to].includes(id),
  );
  check(!linked, "inuse", 409);
  db.prepare("DELETE FROM accounts WHERE id=?").run(id);
  await command(["config", "delete", "cloud" + id]);
}
