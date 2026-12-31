import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { db, check, uid, account, location, bin, base } from "./cloud.js";
const run = (sql, ...params) => db.prepare(sql).run(...params);
const unpack = (row) => ({
  ...row,
  spec: JSON.parse(row.spec),
  stats: JSON.parse(row.stats || "{}"),
});
export function overview() {
  return {
    jobs: db
      .prepare(
        "SELECT * FROM jobs ORDER BY status='running' DESC, status='queued' DESC,created DESC LIMIT 150",
      )
      .all()
      .map(unpack),
    schedules: db
      .prepare("SELECT * FROM schedules ORDER BY next")
      .all()
      .map(unpack),
  };
}
export function validate({ from, to, path, folder, mode, dir, confirm }) {
  check(
    ["copy", "move"].includes(mode) && typeof dir === "boolean" && path,
    "path",
  );
  check(mode === "copy" || confirm === true, "confirm");
  location(from, path);
  location(to, folder);
  const target = [folder, path.split("/").at(-1)].filter(Boolean).join("/");
  location(to, target);
  check(from !== to, "same");
  return {
    from,
    to,
    path,
    folder,
    target,
    mode,
    dir,
    source: account(from).name,
    dest: account(to).name,
  };
}
// RC callers specify the exact target, unlike the web file picker.
export function mobileCopy({ from, to, path, target, dir, device }) {
  location(from, path);
  location(to, target);
  check(from !== to, "same");
  check(path && (dir || target), "path");
  check(
    db
      .prepare(
        "SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','running')",
      )
      .get().n < 100,
    "limit",
    429,
  );
  const id = enqueue({
    from,
    to,
    path,
    target,
    dir,
    device,
    mode: "copy",
    folder: target.split("/").slice(0, -1).join("/"),
    source: account(from).name,
    dest: account(to).name,
  });
  tick();
  return id;
}
function enqueue(spec, schedule = null) {
  const id = uid();
  run(
    "INSERT INTO jobs(id,spec,status,created,schedule) VALUES(?,?,'queued',?,?)",
    id,
    JSON.stringify(spec),
    Date.now(),
    schedule,
  );
  return id;
}
export function add(input) {
  const spec = validate(input);
  let schedule = null;
  if (input.every) {
    check(spec.mode === "copy" && [1, 24, 168].includes(input.every));
    schedule = uid();
    run(
      "INSERT INTO schedules VALUES(?,?,?,?)",
      schedule,
      JSON.stringify(spec),
      input.every,
      Date.now() + input.every * 3600000,
    );
  }
  const id = enqueue(spec, schedule);
  tick();
  return { id };
}
let current,
  stopping = false;
export function action(id, cmd, confirm) {
  check(typeof id === "string");
  if (cmd === "unschedule") {
    run("DELETE FROM schedules WHERE id=?", id);
    return;
  }
  const row = db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
  check(row, "invalid", 404);
  if (cmd === "retry") {
    check(["failed", "interrupted", "cancelled"].includes(row.status));
    const spec = JSON.parse(row.spec);
    if (spec.device) return { id: mobileCopy(spec) };
    return add({ ...spec, confirm });
  }
  check(cmd === "cancel" && ["running", "queued"].includes(row.status));
  if (current?.id === id) {
    current.cancel = true;
    current.child.kill("SIGTERM");
  } else
    run(
      "UPDATE jobs SET status='cancelled',ended=? WHERE id=?",
      Date.now(),
      id,
    );
}
export function tick() {
  if (stopping) return;
  for (const row of db
    .prepare("SELECT * FROM schedules WHERE next<=?")
    .all(Date.now())) {
    if (
      !db
        .prepare(
          "SELECT id FROM jobs WHERE schedule=? AND status IN ('running','queued')",
        )
        .get(row.id)
    )
      enqueue(JSON.parse(row.spec), row.id);
    run(
      "UPDATE schedules SET next=? WHERE id=?",
      Date.now() + row.every * 3600000,
      row.id,
    );
  }
  if (current) return;
  const row = db
    .prepare(
      "SELECT id,spec FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1",
    )
    .get();
  if (!row) return;
  const { id } = row,
    s = JSON.parse(row.spec);
  let src, dst;
  try {
    src = location(s.from, s.path);
    dst = location(s.to, s.target);
  } catch {
    run("UPDATE jobs SET status='failed', error='account' WHERE id=?", id);
    return;
  }
  run("UPDATE jobs SET status='running' WHERE id=?", id);
  const args = [
    ...base,
    s.mode + (s.dir ? "" : "to"),
    "--immutable",
    "--stats",
    "1s",
    "--stats-log-level",
    "NOTICE",
    "--use-json-log",
    "--retries",
    "2",
    "--retries-sleep",
    "3s",
  ];
  if (s.dir) args.push("--create-empty-src-dirs");
  const child = spawn(bin, [...args, "--", src, dst], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const job = (current = { child, id });
  let error = "remote",
    stats = {};
  child.once("error", () => {
    error = "engine";
  });
  createInterface({ input: child.stderr }).on("line", (line) => {
    let info;
    try {
      info = JSON.parse(line);
    } catch {
      return;
    }
    if (info.level === "error") {
      if (/immutable/i.test(info.msg)) error = "conflict";
      else if (/quota|insufficient storage|no space/i.test(info.msg))
        error = "quota";
      else if (/unauthorized|expired|invalid_grant|401/i.test(info.msg))
        error = "auth";
      else if (/not found|doesn't exist/i.test(info.msg)) error = "missing";
      else if (/permission denied|forbidden/i.test(info.msg)) error = "denied";
      if (info.object && !stats.file)
        stats.file = String(info.object).slice(0, 512);
    }
    if (info.stats) {
      for (const k of [
        "bytes",
        "totalBytes",
        "speed",
        "eta",
        "errors",
        "transfers",
        "checks",
        "totalTransfers",
        "elapsedTime",
      ])
        stats[k] = info.stats[k];
      run("UPDATE jobs SET stats=? WHERE id=?", JSON.stringify(stats), id);
    }
  });
  child.once("close", (code) => {
    const status = job.cancel
      ? "cancelled"
      : stopping
        ? "interrupted"
        : code === 0
          ? "completed"
          : "failed";
    run(
      "UPDATE jobs SET status=?,stats=?,error=?,ended=? WHERE id=?",
      status,
      JSON.stringify(stats),
      status === "failed" ? error : "",
      Date.now(),
      id,
    );
    current = null;
    setImmediate(tick);
  });
}
export function stop() {
  stopping = true;
  current?.child.kill();
}
