import { installMobile } from "./mobile.js";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  accounts,
  check,
  begin,
  finish,
  removeAccount,
  browse,
  command,
  stopAuth,
  pending,
  cancelLogin,
} from "./cloud.js";
import { overview, add, action, tick, stop } from "./queue.js";

const password = process.env.ADMIN_PASSWORD_FILE
  ? readFileSync(process.env.ADMIN_PASSWORD_FILE, "utf8").trimEnd()
  : process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_PASSWORD;
if (!password || password.length < 12)
  throw Error(
    "Set ADMIN_PASSWORD or ADMIN_PASSWORD_FILE (at least 12 characters).",
  );
const origin = process.env.PUBLIC_URL
  ? new URL(process.env.PUBLIC_URL).origin
  : null;
const cookieName = origin?.startsWith("https:") ? "__Host-pairo" : "pairo";
const maxAge = 12 * 3600000;
const digest = (x) => createHash("sha256").update(x).digest();
const session = new Map(),
  app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    strictTransportSecurity: origin?.startsWith("https:") ? undefined : false,
    contentSecurityPolicy: {
      directives: {
        "upgrade-insecure-requests": null,
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
        "connect-src": ["'self'"],
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  }),
);
app.get("/healthz", (req, res) => res.json({ ok: true }));
app.use(
  "/api",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const expected = origin || "http://" + req.headers.host;
    if (!origin)
      check(
        /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(expected),
        "origin",
        403,
      );
    if (req.method !== "GET")
      check(
        req.get("Origin") === expected &&
          req.is("application/json") &&
          req.get("X-CloudPairo") === "1",
        "origin",
        403,
      );
    req.sid = req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(cookieName + "="))
      ?.slice(cookieName.length + 1);
    next();
  },
  express.json({ limit: "32kb", strict: true }),
);
app.post(
  "/api/login",
  rateLimit({
    windowMs: 60000,
    limit: 12,
    // One admin account. Never use a client-supplied forwarding header as a key.
    keyGenerator: () => "admin",
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "limit" },
  }),
  (req, res) => {
    const value = req.body?.password;
    check(
      typeof value === "string" &&
        timingSafeEqual(digest(value), digest(password)),
      "password",
      401,
    );
    const sid = randomBytes(32).toString("hex");
    session.set(sid, Date.now() + maxAge);
    res
      .cookie(cookieName, sid, {
        httpOnly: true,
        sameSite: "strict",
        secure: cookieName.startsWith("__Host"),
        maxAge,
        path: "/",
      })
      .json({ ok: true });
  },
);
app.use("/api", (req, res, next) => {
  check(session.get(req.sid) > Date.now(), "login", 401);
  next();
});
installMobile(app, origin);
app.post("/api/logout", async (req, res) => {
  session.delete(req.sid);
  await cancelLogin(req.sid);
  res
    .clearCookie(cookieName, {
      path: "/",
      secure: cookieName.startsWith("__Host"),
    })
    .json({ ok: true });
});
app.get("/api/state", (req, res) =>
  res.json({ accounts: accounts(), ...overview() }),
);
app.get("/api/files", async (req, res) =>
  res.json(await browse(req.query.id, req.query.path || "")),
);
app.get("/api/pending", (req, res) => res.json({ flow: pending(req.sid) }));
app.post("/api/connect", async (req, res) =>
  res.json(await begin(req.sid, req.body)),
);
app.post("/api/finish", async (req, res) =>
  res.json(await finish(req.sid, req.body)),
);
app.post("/api/remove", async (req, res) => {
  await removeAccount(req.body.id);
  res.json({ ok: true });
});
app.post("/api/jobs", (req, res) => res.json(add(req.body)));
app.post("/api/action", (req, res) =>
  res.json(action(req.body.id, req.body.cmd, req.body.confirm) || { ok: true }),
);
app.use("/api", (req, res) => res.status(404).json({ error: "invalid" }));
app.use(express.static("dist", { index: "index.html" }));
app.use((err, req, res, next) => {
  res
    .status(
      err.publicCode
        ? err.status
        : err.type === "entity.parse.failed"
          ? 400
          : 500,
    )
    .json({ error: err.publicCode || "invalid" });
});
await command(["version"]);
tick();
const timer = setInterval(() => {
  tick();
  for (const [id, expiry] of session)
    if (expiry < Date.now()) session.delete(id);
}, 3000);
const server = app.listen(
  Number(process.env.PORT || 8787),
  process.env.HOST || "127.0.0.1",
  () => console.log("CloudPairo ready on port " + server.address().port),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    clearInterval(timer);
    server.close();
    stopAuth();
    stop();
    setTimeout(() => process.exit(0), 10000).unref();
  });
