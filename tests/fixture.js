import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
export async function fixture(
  user = randomBytes(24).toString("hex"),
  publicUrl = "",
) {
  const dir = mkdtempSync(join(tmpdir(), "pairo-"));
  const left = join(dir, "left"),
    right = join(dir, "right");
  const ids = ["a".repeat(32), "b".repeat(32)];
  for (const path of [
    "Design assets",
    "Travel photos",
    "Invoices",
    "Media library",
    "Design assets/Icons",
    "Design assets/empty",
    "مشاريع",
  ])
    mkdirSync(join(left, path), { recursive: true });
  for (const path of ["Archive", "Backups", "Shared folders", "Team documents"])
    mkdirSync(join(right, path), { recursive: true });
  for (const path of [
    "Design assets/Icons/icon.svg",
    "Design assets/brief.txt",
    "Project notes.md",
    "Launch.mp4",
    "Invoice.pdf",
    "Cover.jpg",
    "مستند.txt",
    "conflict.txt",
  ])
    writeFileSync(join(left, path), path.repeat(1200));
  writeFileSync(join(right, "conflict.txt"), "different");
  for (const p of [left, right])
    for (const file of (await import("node:fs")).readdirSync(p))
      utimesSync(join(p, file), new Date("2026-06-13"), new Date("2026-06-13"));
  writeFileSync(
    join(dir, "rclone.conf"),
    ids
      .map(
        (id, i) =>
          "[cloud" +
          id +
          "]\ntype = alias\nremote = " +
          [left, right][i] +
          "\n",
      )
      .join("\n"),
  );
  const db = new DatabaseSync(join(dir, "cloud.sqlite"));
  db.exec(
    "CREATE TABLE accounts(id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, provider TEXT)",
  );
  ids.forEach((id, i) =>
    db
      .prepare("INSERT INTO accounts VALUES(?,?,?)")
      .run(id, ["Google Drive", "pCloud"][i], ["drive", "pcloud"][i]),
  );
  db.close();
  let proc, base;
  async function start() {
    proc = spawn(process.execPath, ["server/index.js"], {
      env: {
        ...process.env,
        ADMIN_PASSWORD: user,
        DATA_DIR: dir,
        PORT: "0",
        PUBLIC_URL: publicUrl,
        HOST: "127.0.0.1",
        ADMIN_PASSWORD_FILE: "",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [out] = await Promise.race([
      once(proc.stdout, "data"),
      once(proc, "exit").then(() => {
        throw Error("Startup failed");
      }),
    ]);
    base = "http://127.0.0.1:" + String(out).match(/port (\d+)/)[1];
  }
  async function stop() {
    proc.kill();
    await once(proc, "close");
  }
  await start();
  return {
    ids,
    user,
    dir,
    left,
    right,
    get base() {
      return base;
    },
    async restart() {
      await stop();
      await start();
    },
    async close() {
      await stop();
      rmSync(dir, { force: true, recursive: true });
    },
  };
}
