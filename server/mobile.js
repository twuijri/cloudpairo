// A restricted, same-origin Rclone RC adapter. Never proxy arbitrary RC requests.
// A phone gets an independent, revocable credential and a fixed account allowlist.
import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { accounts, check, command, db, location } from "./cloud.js";
import { mobileCopy, action } from "./queue.js";

db.exec(`CREATE TABLE IF NOT EXISTS devices(
  user TEXT PRIMARY KEY, name TEXT NOT NULL, digest BLOB NOT NULL,
  scope TEXT NOT NULL, canCopy INTEGER NOT NULL, created INTEGER NOT NULL, lastSeen INTEGER
)`);
const hash = (text) => createHash("sha256").update(text).digest();
const executeId = randomUUID();
const byUser = db.prepare("SELECT * FROM devices WHERE user=?");
const all = db.prepare(
  "SELECT user,name,scope,canCopy,created,lastSeen FROM devices ORDER BY created DESC",
);
const deviceList = () =>
  all.all().map((row) => ({
    ...row,
    scope: JSON.parse(row.scope),
    canCopy: !!row.canCopy,
  }));
function newDevice({ name, ids, canCopy }, url) {
  check(url, "needHttps", 400);
  check(
    typeof name === "string" &&
      name.trim() &&
      name.length <= 50 &&
      typeof canCopy === "boolean",
  );
  const chosen = accounts().filter(
    (a) => Array.isArray(ids) && ids.includes(a.id),
  );
  check(chosen.length >= (canCopy ? 2 : 1) && chosen.length === ids.length);
  check(all.all().length < 50, "limit", 429);
  const user = "mobile-" + randomBytes(6).toString("hex"),
    pass = randomBytes(24).toString("base64url");
  db.prepare("INSERT INTO devices VALUES (?,?,?,?,?,?,NULL)").run(
    user,
    name.trim(),
    hash(pass),
    JSON.stringify(ids),
    +canCopy,
    Date.now(),
  );
  return { url, user, pass };
}
function authenticate(req, res, next) {
  res.set("Cache-Control", "no-store");
  const raw = req.get("Authorization") || "";
  const decoded = /^Basic [A-Za-z0-9+/]+=*$/i.test(raw)
    ? Buffer.from(raw.slice(6), "base64").toString()
    : "";
  const [user, pass, extra] = decoded.split(":");
  const row = byUser.get(user);
  if (
    !row ||
    !pass ||
    extra !== undefined ||
    !timingSafeEqual(hash(pass), row.digest)
  ) {
    res.set("WWW-Authenticate", 'Basic realm="CloudPairo Mobile"');
    return res
      .status(401)
      .json({ error: "Invalid device credentials", status: 401 });
  }
  if (
    req.get("Sec-Fetch-Site") === "cross-site" ||
    (req.get("Origin") && !req.is("application/json"))
  )
    return res.sendStatus(403);
  if (!row.lastSeen || Date.now() - row.lastSeen > 30000)
    db.prepare("UPDATE devices SET lastSeen=? WHERE user=?").run(
      Date.now(),
      user,
    );
  req.device = row;
  next();
}
function remotes(row) {
  const scope = JSON.parse(row.scope);
  const map = new Map();
  for (const a of accounts().filter((a) => scope.includes(a.id))) {
    let key =
      /^[\p{L}\p{N}][\p{L}\p{N}_. +@-]{1,49}$/u.test(a.name) &&
      !["__proto__", "constructor", "prototype"].includes(a.name)
        ? a.name
        : "remote-" + a.id;
    while (map.has(key)) key += "-2";
    map.set(key, a);
  }
  return map;
}
function resolveRemote(map, fs, remote = "") {
  check(typeof fs === "string" && typeof remote === "string");
  const pos = fs.indexOf(":");
  const name = fs.slice(0, pos),
    a = map.get(name);
  check(pos > 0 && a, "account", 403);
  const trim = (x) => x.replace(/^\/+|\/+$/g, "");
  const root = trim(fs.slice(pos + 1)),
    rel = trim(remote),
    path = [root, rel].filter(Boolean).join("/");
  const real = location(a.id, root);
  location(a.id, path);
  return { name, id: a.id, path, root, fs: real, remote: rel };
}
const loop = async (method, args = {}) =>
  JSON.parse(
    await command(["rc", "--loopback", method, "--json", JSON.stringify(args)]),
  );
const isTrue = (x) => x === true || x === "true" || x === "1" || x === 1;
const live = (j) => ["running", "queued"].includes(j.status);
const date = (ms) => (ms ? new Date(ms).toISOString() : "0001-01-01T00:00:00Z");
const jobView = (j) => ({
  id: j.number,
  executeId,
  group: "job/" + j.number,
  startTime: date(j.created),
  endTime: date(j.ended),
  duration: ((j.ended || Date.now()) - j.created) / 1000,
  finished: !live(j),
  success: j.status === "completed",
  error: !live(j) && j.status !== "completed" ? j.error || j.status : "",
  output: j.status === "completed" ? {} : null,
});
function history(map, number) {
  const rows =
    number === undefined
      ? db
          .prepare(
            "SELECT rowid AS number,* FROM jobs ORDER BY rowid DESC LIMIT 150",
          )
          .all()
      : db
          .prepare("SELECT rowid AS number,* FROM jobs WHERE rowid=?")
          .all(Number(number));
  const ids = new Set([...map.values()].map((a) => a.id));
  return rows
    .map((j) => ({
      ...j,
      spec: JSON.parse(j.spec),
      stats: JSON.parse(j.stats),
    }))
    .filter((j) => ids.has(j.spec.from) && ids.has(j.spec.to));
}
function job(map, id) {
  check(Number.isSafeInteger(Number(id)) && Number(id) > 0);
  const j = history(map, id)[0];
  check(j, "missing", 404);
  return j;
}
function stats(rows) {
  const result = {
    eta: null,
    fatalError: false,
    retryError: false,
    transferTime: 0,
    transferring: [],
    checking: [],
  };
  for (const k of [
    "bytes",
    "totalBytes",
    "totalTransfers",
    "transfers",
    "checks",
    "totalChecks",
    "errors",
    "elapsedTime",
    "speed",
    "deletes",
    "deletedDirs",
    "renames",
    "listed",
    "serverSideCopies",
    "serverSideCopyBytes",
    "serverSideMoves",
    "serverSideMoveBytes",
    "updatedDirs",
  ]) {
    result[k] = rows.reduce(
      (n, j) => n + (k === "speed" && !live(j) ? 0 : Number(j.stats[k]) || 0),
      0,
    );
  }
  for (const j of rows.filter((j) => j.status === "running")) {
    const x = j.stats;
    result.eta = x.eta ?? null;
    result.transferring.push({
      name: j.spec.path,
      bytes: x.bytes || 0,
      size: x.totalBytes || 0,
      speed: x.speed || 0,
      speedAvg: x.speed || 0,
      eta: result.eta,
      percentage: x.totalBytes ? Math.floor((x.bytes * 100) / x.totalBytes) : 0,
      group: "job/" + j.number,
    });
  }
  return result;
}
const routes = [
  "rc/noop",
  "rc/noopauth",
  "core/version",
  "options/get",
  "core/bwlimit",
  "rc/list",
  "config/listremotes",
  "config/get",
  "config/dump",
  "config/providers",
  "operations/list",
  "operations/stat",
  "operations/about",
  "operations/fsinfo",
  "operations/size",
  "job/list",
  "job/status",
  "job/stop",
  "core/stats",
  "core/transferred",
  "core/group-list",
  "sync/copy",
  "operations/copyfile",
  "core/command",
  "mount/listmounts",
  "vfs/list",
  "serve/list",
];
let version, catalog, providers;
async function dispatch(method, p, device, req, res) {
  const map = remotes(device);
  const selected = (k) => {
    const a = map.get(k);
    check(a, "account", 404);
    return { type: a.provider };
  };
  switch (method) {
    case "rc/noop":
    case "rc/noopauth":
      return {};
    case "options/get":
      return {
        main: {
          Transfers: 4,
          Checkers: 8,
          Immutable: true,
          DryRun: false,
          Retries: 2,
        },
      };
    case "core/bwlimit":
      check(p.rate === undefined, "denied", 403);
      return {
        bytesPerSecond: -1,
        bytesPerSecondRx: -1,
        bytesPerSecondTx: -1,
        rate: "off",
      };
    case "core/version":
      return (version ??= await loop(method));
    case "rc/list":
      return (catalog ??= {
        commands: (await loop(method)).commands.filter((c) =>
          routes.includes(c.Path),
        ),
      });
    case "config/providers":
      return (providers ??= {
        providers: (await loop(method)).providers.filter((v) =>
          ["drive", "pcloud", "dropbox", "box"].includes(v.Name),
        ),
      });
    case "config/listremotes":
      return { remotes: [...map.keys()] };
    case "config/get":
      return selected(p.name);
    case "config/dump":
      return Object.fromEntries([...map.keys()].map((k) => [k, selected(k)]));
    case "mount/listmounts":
      return { mountPoints: [] };
    case "vfs/list":
      return { vfses: [] };
    case "serve/list":
      return { list: [] };
    case "operations/list":
    case "operations/stat":
    case "operations/about":
    case "operations/fsinfo":
    case "operations/size": {
      const r = resolveRemote(map, p.fs, p.remote);
      const args = { fs: r.fs, remote: r.remote };
      if (method === "operations/list" || method === "operations/stat") {
        const opt = typeof p.opt === "string" ? JSON.parse(p.opt) : p.opt;
        check(!isTrue(opt?.recurse), "denied", 403);
        args.opt = {};
        for (const k of ["dirsOnly", "filesOnly", "noMimeType", "noModTime"])
          if (isTrue(opt?.[k])) args.opt[k] = true;
      }
      const data = await loop(method, args);
      if (method === "operations/fsinfo")
        return {
          ...data,
          Name: r.name,
          Root: r.root,
          String: r.name + ":" + r.root,
        };
      return data;
    }
    case "job/list": {
      const rows = history(map).reverse(),
        ids = (rows) => rows.map((j) => j.number);
      return {
        executeId,
        jobids: ids(rows),
        runningIds: ids(rows.filter(live)),
        finishedIds: ids(rows.filter((j) => !live(j))),
      };
    }
    case "job/status":
      return jobView(job(map, p.jobid));
    case "job/stop": {
      const j = job(map, p.jobid);
      check(j.spec.device === device.user, "denied", 403);
      if (live(j)) action(j.id, "cancel");
      return {};
    }
    case "core/group-list":
      return { groups: history(map).map((j) => "job/" + j.number) };
    case "core/transferred":
    case "core/stats": {
      if (p.group) check(/^job\/\d+$/.test(p.group));
      const rows = p.group ? [job(map, p.group.slice(4))] : history(map);
      if (method === "core/stats") return stats(rows);
      return {
        transferred: rows
          .filter((j) => !live(j) && !j.spec.dir)
          .slice(0, 100)
          .map((j) => ({
            name: j.spec.path,
            group: "job/" + j.number,
            bytes: j.stats.bytes || 0,
            size: j.stats.totalBytes || 0,
            checked: !j.stats.bytes,
            started_at: date(j.created),
            completed_at: date(j.ended),
            error: jobView(j).error || null,
          })),
      };
    }
    case "core/command":
    case "sync/copy":
    case "operations/copyfile": {
      check(device.canCopy, "denied", 403);
      // Map only structured copy arguments to the worker, never shell/CLI input.
      if (method === "core/command") {
        const arg = typeof p.arg === "string" ? JSON.parse(p.arg) : p.arg;
        const opt = typeof p.opt === "string" ? JSON.parse(p.opt) : p.opt;
        if (!p.command && Array.isArray(arg)) p.command = arg.shift();
        check(
          ["copy", "copyto"].includes(p.command) &&
            Array.isArray(arg) &&
            arg.length === 2 &&
            (!opt || !Object.keys(opt).length),
          "denied",
          403,
        );
        p = {
          ...p,
          srcFs: arg[0],
          dstFs: arg[1],
          srcRemote: "",
          dstRemote: "",
        };
      }
      // Never silently turn a filtered or dry-run request into a full copy.
      const allowed = [
        "srcFs",
        "dstFs",
        "_async",
        "_group",
        "createEmptySrcDirs",
      ];
      if (method !== "sync/copy") allowed.push("srcRemote", "dstRemote");
      if (method === "core/command")
        allowed.push("command", "arg", "opt", "returnType");
      check(
        Object.keys(p).every(
          (k) =>
            allowed.includes(k) ||
            (["_config", "_filter"].includes(k) &&
              p[k] &&
              typeof p[k] === "object" &&
              !Object.keys(p[k]).length),
        ),
        "denied",
        403,
      );
      const src = resolveRemote(map, p.srcFs, p.srcRemote),
        dst = resolveRemote(map, p.dstFs, p.dstRemote);
      let dir = method === "sync/copy";
      if (method === "core/command") {
        const { item } = await loop("operations/stat", {
          fs: location(src.id, ""),
          remote: src.path,
        });
        check(item, "missing", 404);
        dir = item.IsDir;
        if (!dir && p.command === "copy")
          dst.path = [dst.path, item.Name].filter(Boolean).join("/");
      }
      check(byUser.get(device.user), "denied", 403);
      const id = mobileCopy({
        from: src.id,
        to: dst.id,
        path: src.path,
        target: dst.path,
        dir,
        device: device.user,
      });
      const number = db
        .prepare("SELECT rowid AS num FROM jobs WHERE id=?")
        .get(id).num;
      res.set("x-rclone-jobid", String(number));
      const prefer = req.get("prefer")?.includes("respond-async");
      if (prefer || isTrue(p._async)) {
        if (prefer) res.set("Preference-Applied", "respond-async").status(202);
        return { jobid: number, executeId };
      }
      while (!res.destroyed && live(job(map, number))) await pause(400);
      const j = job(map, number);
      check(j.status === "completed", j.error || "remote", 500);
      return method === "core/command" ? { result: "", error: false } : {};
    }
  }
}
export function installMobile(app, origin) {
  const url = origin?.startsWith("https://") ? origin : null;
  app.get("/api/devices", (req, res) =>
    res.json({ url, devices: deviceList() }),
  );
  app.post("/api/devices", (req, res) => res.json(newDevice(req.body, url)));
  app.post("/api/devices/revoke", (req, res) => {
    check(typeof req.body.user === "string");
    db.prepare("DELETE FROM devices WHERE user=?").run(req.body.user);
    res.json({ ok: true });
  });
  if (!url) return;
  const json = express.json({ limit: "32kb" }),
    form = express.urlencoded({ extended: false, limit: "32kb" });
  const attempts = rateLimit({
    windowMs: 60000,
    limit: 120,
    // Bound failed authentication across devices even behind a reverse proxy.
    keyGenerator: () => "mobile",
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    handler: (_req, res) =>
      res.status(429).json({ status: 429, error: "Too many failed attempts" }),
  });
  let active = 0;
  for (const method of routes) {
    app.post(
      "/" + method,
      attempts,
      authenticate,
      json,
      form,
      async (req, res) => {
        if (active >= 16)
          return res.status(429).json({ status: 429, error: "Busy" });
        active++;
        try {
          check(byUser.get(req.device.user), "denied", 403);
          const p = { ...req.query, ...req.body };
          const data = await dispatch(method, p, req.device, req, res);
          check(byUser.get(req.device.user), "denied", 403);
          res.json(data);
        } catch (e) {
          const status = e.publicCode ? e.status : 400;
          res
            .status(status)
            .json({ status, path: method, error: e.publicCode || "invalid" });
        } finally {
          active--;
        }
      },
    );
  }
}
