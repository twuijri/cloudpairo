import React, {
  useState as state,
  useEffect as effect,
  useRef,
  useContext,
  createContext,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Files,
  Smartphone,
  QrCode,
  ArrowLeftRight,
  Cloud,
  Plus,
  Moon,
  Sun,
  LogOut,
  Folder,
  File,
  FileText,
  FileImage,
  FileVideo,
  FileArchive,
  FileMusic,
  Search,
  RefreshCw,
  ArrowUp,
  ChevronRight,
  Check,
  Copy,
  MoveRight,
  Clock3,
  X,
  ExternalLink,
  Link2,
  Unplug,
  ArrowRight,
  ArrowLeft,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  CalendarClock,
  HardDrive,
  ArrowDownToLine,
  ArrowUpFromLine,
  LockKeyhole,
  CloudOff,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { labels } from "./i18n.js";
import "./style.css";
const Context = createContext();
const ui = () => useContext(Context);
const providers = {
  drive: "Google Drive",
  pcloud: "pCloud",
  dropbox: "Dropbox",
  box: "Box",
};
const join = (a, b) => [a, b].filter(Boolean).join("/");
const bytes = (n) => {
  if (!Number.isFinite(n) || n < 0) return "—";
  let i = 0;
  while (n >= 1024 && i < 5) {
    i++;
    n /= 1024;
  }
  return Number(n.toFixed(1)) + " " + ["B", "KB", "MB", "GB", "TB", "PB"][i];
};
const interval = (h) => ({ 0: "once", 1: "hour", 24: "day", 168: "week" })[h];
async function api(path, body) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CloudPairo": "1" },
          body: JSON.stringify(body),
        }
      : {},
  ).catch(() => null);
  if (!res) throw Error("network");
  const result = await res.json().catch(() => ({ error: "network" }));
  if (result.error === "login") window.dispatchEvent(new Event("logout"));
  if (!res.ok || result.error) throw Error(result.error || "network");
  return result;
}
function Logo() {
  return (
    <div className="logo">
      <img width="32" height="32" src="/mark.svg" alt="" />
      CloudPairo
    </div>
  );
}
function Icon({ icon: Icon, label, ...props }) {
  return (
    <button
      type="button"
      className="icon"
      title={label}
      aria-label={label}
      {...props}
    >
      <Icon size={17} />
    </button>
  );
}
function Badge({ type }) {
  return (
    <span aria-hidden="true" className={"badge " + type}>
      {type === "drive" ? (
        <svg viewBox="0 0 24 21" width="19" height="18">
          <path fill="#17a05d" d="M8 0h8L8 14H0Z" />
          <path fill="#ffba00" d="M8 0h8l8 14h-8Z" />
          <path fill="#4285f4" d="M0 14h24l-4 7H4Z" />
          <path fill="#e74235" d="M8 0h8l-4 7Z" />
        </svg>
      ) : type === "dropbox" ? (
        <svg width="19" height="18" viewBox="0 0 24 22" fill="currentColor">
          <path d="M6 0l6 4-6 4-6-4zm12 0 6 4-6 4-6-4zM6 8l6 4-6 4-6-4zm12 0 6 4-6 4-6-4zm-6 6 6 4-6 4-6-4z" />
        </svg>
      ) : type === "box" ? (
        <b>box</b>
      ) : type === "pcloud" ? (
        <Cloud fill="currentColor" size={20} />
      ) : (
        <HardDrive size={17} />
      )}
    </span>
  );
}
function Modal({ title, onClose, children, locked = false }) {
  const ref = useRef();
  effect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  const { t } = ui();
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
      aria-label={title}
    >
      <header>
        <h2>{title}</h2>
        <Icon icon={X} disabled={locked} label={t("close")} onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
function Login({ onLogin, tools }) {
  const { t } = ui(),
    [error, setError] = state(""),
    [busy, setBusy] = state(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("login", { password: e.target.password.value });
      await onLogin();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <div className="tools">{tools}</div>
      <form onSubmit={submit}>
        <Logo />
        <h1>{t("welcome")}</h1>
        <p>{t("tagline")}</p>
        <label>
          {t("passwordLabel")}
          <input
            name="password"
            required
            type="password"
            dir="ltr"
            autoComplete="current-password"
          />
        </label>
        {error && <p role="alert">{t(error)}</p>}
        <button className="primary" disabled={busy}>
          <LockKeyhole size={16} />
          {t(busy ? "load" : "signIn")}
        </button>
      </form>
    </main>
  );
}
function Connect({ close, done }) {
  const { t } = ui(),
    [name, setName] = state(""),
    [provider, setProvider] = state("drive"),
    [flow, setFlow] = state(null),
    [busy, setBusy] = state(false),
    [err, setErr] = state("");
  effect(() => {
    let alive = true;
    api("pending")
      .then(({ flow }) => {
        if (!alive || !flow) return;
        setName(flow.name);
        setProvider(flow.provider);
        setFlow(flow);
      })
      .catch(() => {
        if (alive) setErr("network");
      });
    return () => {
      alive = false;
    };
  }, []);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      if (!flow) setFlow(await api("connect", { name: name.trim(), provider }));
      else {
        const result = await api("finish", {
          id: flow.id,
          callback: e.target.callback.value,
        });
        e.target.reset();
        done(result.id);
      }
    } catch (e) {
      if (["expired", "oauth"].includes(e.message)) setFlow(null);
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (flow)
      await api("finish", { id: flow.id, cancel: true }).catch(() => {});
    close();
  }
  return (
    <Modal title={t("add")} onClose={cancel} locked={busy}>
      <form onSubmit={submit}>
        {!flow ? (
          <>
            <p>{t("oauthIntro")}</p>
            <label>{t("provider")}</label>
            <div className="providers">
              {Object.entries(providers).map(([type, title]) => (
                <button
                  type="button"
                  key={type}
                  aria-pressed={provider === type}
                  onClick={() => setProvider(type)}
                >
                  <Badge type={type} />
                  {title}
                  {provider === type && <Check size={15} />}
                </button>
              ))}
            </div>
            <label>
              {t("name")}
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={50}
                placeholder={t("example")}
                dir="auto"
              />
            </label>
          </>
        ) : (
          <>
            <div className="row">
              <Badge type={provider} />
              <bdi>{name}</bdi>
            </div>
            <div className="row">
              <a
                className="link"
                href={flow.url}
                rel="noreferrer noopener"
                target="_blank"
              >
                <ExternalLink size={16} />
                {t("launch")}
              </a>
              <Icon
                label={t("copyLink")}
                icon={Copy}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(flow.url);
                    setErr("copiedLink");
                  } catch {
                    setErr("network");
                  }
                }}
              />
            </div>
            <p>{t("callbackHelp")}</p>
            <code dir="ltr">{flow.origin}/?…</code>
            <label>
              {t("paste")}
              <input
                required
                type="password"
                name="callback"
                dir="ltr"
                autoComplete="off"
                maxLength={16384}
                placeholder={flow.origin + "/?…"}
              />
            </label>
          </>
        )}
        {err && (
          <p role={err === "copiedLink" ? "status" : "alert"}>{t(err)}</p>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={cancel}>
            {t("cancel")}
          </button>
          <button disabled={busy || !name.trim()} className="primary">
            {busy ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Link2 size={17} />
            )}
            {t(busy ? "load" : flow ? "finish" : "link")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
function fileIcon(f) {
  const ext = f.name.split(".").pop().toLowerCase();
  if (f.dir) return <Folder size={19} fill="currentColor" className="folder" />;
  const groups = [
    [FileImage, "png jpg jpeg gif heic webp svg", "green"],
    [FileVideo, "mov mkv mp4 webm", "purple"],
    [FileArchive, "rar zip 7z tar gz", "gold"],
    [FileMusic, "mp3 flac wav", "purple"],
    [FileText, "pdf doc docx txt md", "red"],
  ];
  const [Icon, , color] = groups.find((g) => g[1].split(" ").includes(ext)) || [
    File,
    "",
    "dim",
  ];
  return <Icon className={color} size={18} />;
}
function Panel({
  side,
  panel,
  other,
  accounts,
  select,
  chosen,
  change,
  add,
  drop,
  version,
}) {
  const { t, lang } = ui(),
    [rows, setRows] = state(null),
    [error, setError] = state(""),
    [q, query] = state(""),
    [nonce, reload] = state(0),
    [drag, setDrag] = state(false);
  const { id, path } = panel,
    account = accounts.find((a) => a.id === id),
    source = side === "source";
  effect(() => {
    let alive = true;
    setRows(null);
    setError("");
    query("");
    if (id)
      api("files?" + new URLSearchParams({ id, path })).then(
        (r) => {
          if (alive)
            setRows(
              r.sort(
                (a, b) =>
                  Number(b.dir) - Number(a.dir) ||
                  a.name.localeCompare(b.name, lang, { numeric: true }),
              ),
            );
        },
        (e) => {
          if (alive) setError(e.message);
        },
      );
    return () => {
      alive = false;
    };
  }, [id, path, nonce, version]);
  const filtered = rows?.filter((r) =>
    r.name.toLowerCase().includes(q.toLowerCase()),
  );
  const parts = path ? path.split("/") : [],
    go = (path) => change({ id, path });
  function acceptDrop(e) {
    if (source || !account) return;
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.getData("text/cloudpairo") === "selected") drop();
  }
  return (
    <section
      className={"panel " + (drag ? "drag" : "")}
      onDragOver={(e) => {
        if (!source && account) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
      }}
      onDrop={acceptDrop}
    >
      <header>
        <span className="role">
          {source ? (
            <ArrowUpFromLine size={15} />
          ) : (
            <ArrowDownToLine size={15} />
          )}
          {t(side)}
        </span>
        {account && (
          <div className="account">
            <Badge type={account.provider} />
            <select
              aria-label={t(side)}
              value={id}
              onChange={(e) => change({ id: e.target.value, path: "" })}
            >
              {accounts.map((a) => (
                <option disabled={a.id === other.id} key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grow" />
        <Icon label={t("add")} icon={Plus} onClick={add} />
      </header>
      {!account ? (
        <div className="empty">
          <div className="clouds">
            {Object.keys(providers).map((p) => (
              <Badge key={p} type={p} />
            ))}
          </div>
          <h3>{t(source ? "connectSrc" : "connectDst")}</h3>
          <p>{t(source ? "single" : "here")}</p>
          <button onClick={add} className={source ? "primary" : ""}>
            <Plus size={16} />
            {t("add")}
          </button>
        </div>
      ) : (
        <>
          <div className="address">
            <Icon
              label={t("up")}
              icon={ArrowUp}
              disabled={!path}
              onClick={() => go(parts.slice(0, -1).join("/"))}
            />
            <div className="crumbs">
              <button onClick={() => go("")}>{t("root")}</button>
              {parts.map((v, i) => (
                <React.Fragment key={i}>
                  <ChevronRight className="flip" size={13} />
                  <button
                    onClick={() => go(parts.slice(0, i + 1).join("/"))}
                    dir="auto"
                    title={v}
                  >
                    {v}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <Icon
              icon={RefreshCw}
              label={t("refresh")}
              onClick={() => reload(nonce + 1)}
            />
          </div>
          <div className="filter">
            <Search size={15} />
            <input
              type="search"
              placeholder={t("search")}
              aria-label={t("search")}
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          </div>
          <div className="grid th">
            <span>{t("file")}</span>
            <span>{t("size")}</span>
            <span>{t("date")}</span>
          </div>
          <div className="listing">
            {error ? (
              <div role="alert" className="empty">
                <CloudOff />
                {t(error)}
                <button onClick={() => reload(nonce + 1)}>{t("retry")}</button>
              </div>
            ) : !filtered?.length ? (
              <div className="empty">
                {t(!rows ? "load" : q ? "noMatch" : "empty")}
              </div>
            ) : (
              filtered.map((r, i) => {
                const marked = source && r.name === chosen?.name;
                return (
                  <div
                    key={r.name + i}
                    className={"grid entry " + (marked ? "marked" : "")}
                    draggable={source}
                    onDragStart={(e) => {
                      select(r);
                      e.dataTransfer.setData("text/cloudpairo", "selected");
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                  >
                    <button
                      className="filename"
                      disabled={!source && !r.dir}
                      aria-pressed={source ? marked : undefined}
                      title={r.name}
                      onClick={() =>
                        source
                          ? select(marked ? null : r)
                          : go(join(path, r.name))
                      }
                      onDoubleClick={() => r.dir && go(join(path, r.name))}
                    >
                      {source && (
                        <span className="boxcheck">
                          {marked && <Check size={13} />}
                        </span>
                      )}
                      {fileIcon(r)}
                      <bdi>{r.name}</bdi>
                    </button>
                    <small dir="ltr">{r.dir ? "—" : bytes(r.size)}</small>
                    <small>
                      {r.date
                        ? new Date(r.date).toLocaleDateString(lang, {
                            month: "short",
                            day: "numeric",
                          })
                        : "—"}
                    </small>
                    {r.dir && (
                      <Icon
                        label={t("open") + " " + r.name}
                        icon={lang === "ar" ? ArrowLeft : ArrowRight}
                        onClick={() => go(join(path, r.name))}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
          <div className="panelBottom">
            <small>
              {filtered?.length ?? 0}{" "}
              {lang === "en" && filtered?.length === 1 ? "item" : t("item")}
            </small>
            <small>{t(source ? "single" : "here")}</small>
          </div>
        </>
      )}
    </section>
  );
}
function Path({ s }) {
  return (
    <div className="paths">
      <bdi>
        {s.source} / {s.path}
      </bdi>
      <MoveRight size={15} className="flip" />
      <bdi>
        {s.dest} / {s.target}
      </bdi>
    </div>
  );
}
function Review({ spec, close, done }) {
  const { t } = ui(),
    [every, setEvery] = state(0),
    [confirmed, confirm] = state(false),
    [error, setError] = state(""),
    [busy, setBusy] = state(false);
  const move = spec.mode === "move";
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("jobs", { ...spec, every, confirm: confirmed });
      done();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={t("preview")} onClose={close} locked={busy}>
      <form onSubmit={submit}>
        <div className="summary">
          <small>{t(spec.mode)}</small>
          <Path s={spec} />
        </div>
        <p className={move ? "red" : ""}>{t(move ? "danger" : "safe")}</p>
        {move ? (
          <label className="ack">
            <input
              type="checkbox"
              required
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />
            {t("ack")}
          </label>
        ) : (
          <label>
            {t("repeat")}
            <select
              value={every}
              onChange={(e) => setEvery(Number(e.target.value))}
            >
              {[0, 1, 24, 168].map((h) => (
                <option key={h} value={h}>
                  {t(interval(h))}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && <p role="alert">{t(error)}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {t("cancel")}
          </button>
          <button
            className={move ? "destructive" : "primary"}
            disabled={busy || (move && !confirmed)}
          >
            {t(busy ? "load" : "run")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
function Task({ job, act }) {
  const { t, lang } = ui(),
    { spec: s, status, stats: x } = job,
    live = ["running", "queued"].includes(status),
    done = status === "completed",
    percent = done
      ? 100
      : x.totalBytes
        ? Math.min(99, Math.floor((100 * x.bytes) / x.totalBytes))
        : 0;
  return (
    <article className="task">
      <div className="row">
        <span className={"status " + status}>
          {done ? (
            <CheckCircle2 size={15} />
          ) : live ? (
            <Clock3 size={15} />
          ) : (
            <AlertCircle size={15} />
          )}
          {t(status)}
        </span>
        <strong>{t(s.mode)}</strong>
        {s.device && (
          <small className="row">
            <Smartphone size={14} />
            {t("mobile")}
          </small>
        )}
        <small>{new Date(job.created).toLocaleString(lang)}</small>
        <span className="grow" />
        {live ? (
          <Icon
            label={t("cancel")}
            icon={X}
            onClick={() => act(job, "cancel")}
          />
        ) : (
          !done && (
            <button onClick={() => act(job, "retry")}>
              <RotateCcw size={14} />
              {t("retry")}
            </button>
          )
        )}
      </div>
      <Path s={s} />
      {live && <progress value={percent} max="100" />}
      <div className="row metrics">
        {x.bytes != null && (
          <>
            <bdi>
              {bytes(x.bytes)} / {bytes(x.totalBytes)}
            </bdi>
            <span>
              {x.transfers} {t("copied")}
            </span>
            <span>
              {x.checks} {t("scanned")}
            </span>
          </>
        )}
        {live && x.speed > 0 && (
          <>
            <bdi>{bytes(x.speed)}/s</bdi>
            {x.eta != null && (
              <span>
                {Math.ceil(x.eta / 60)} {lang === "ar" ? "دقيقة" : "min"}{" "}
                {t("eta")}
              </span>
            )}
            <b>{percent}%</b>
          </>
        )}
      </div>
      {job.error && (
        <p role="alert">
          {t(job.error)} <bdi>{x.file}</bdi>
        </p>
      )}
    </article>
  );
}
function Mobile({ accounts, connect }) {
  const { t, lang } = ui();
  const [info, update] = state(null),
    [err, error] = state(""),
    [busy, working] = state(false),
    [modal, show] = state(null);
  async function refresh() {
    try {
      update(await api("devices"));
    } catch (e) {
      error(e.message);
    }
  }
  effect(() => {
    refresh();
    const timer = setInterval(refresh, 8000);
    return () => clearInterval(timer);
  }, []);
  async function create(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    working(true);
    error("");
    try {
      const credentials = await api("devices", {
        name: fields.get("device"),
        ids: fields.getAll("scope"),
        canCopy: fields.has("allowCopy"),
      });
      show(credentials);
      await refresh();
    } catch (e) {
      error(e.message);
    } finally {
      working(false);
    }
  }
  async function revoke(user) {
    if (!window.confirm(t("revokeHint"))) return;
    working(true);
    error("");
    try {
      await api("devices/revoke", { user });
      await refresh();
    } catch (e) {
      error(e.message);
    } finally {
      working(false);
    }
  }
  const close = () => {
    show(null);
    error("");
  };
  return (
    <div className="page mobile-page">
      <header>
        <h1>{t("mobileTitle")}</h1>
        <button
          className="primary"
          disabled={!info?.url || !accounts.length || busy}
          onClick={() => {
            error("");
            show("form");
          }}
        >
          <QrCode size={17} />
          {t("pair")}
        </button>
      </header>
      <article className="mobile-guide">
        <span className="mobile-icon">
          <Smartphone size={24} />
        </span>
        <div>
          <h2 dir="ltr">Rclone Mobile</h2>
          <p>{t("mobileHelp")}</p>
          {info?.url ? (
            <div className="serverLine">
              <small>{t("serverUrl")}</small>
              <bdi dir="ltr">{info.url}</bdi>
              <CopyField value={info.url} label={t("serverUrl")} />
            </div>
          ) : (
            info && <p role="alert">{t("needHttps")}</p>
          )}
          {!accounts.length && (
            <button onClick={connect}>
              <Plus size={15} />
              {t("add")}
            </button>
          )}
        </div>
      </article>
      {err && !modal && <p role="alert">{t(err)}</p>}
      <div className="row">
        <h3>{t("devices")}</h3>
        <em>{info?.devices.length || 0}</em>
        <span className="grow" />
        <small>{info?.devices.length ? t("mobileOn") : t("mobileOff")}</small>
      </div>
      {info?.devices.map((d) => (
        <article key={d.user} className="paired">
          <div className="row">
            <Smartphone size={18} />
            <h3 dir="auto">{d.name}</h3>
            <span className="accessTag">
              {t(d.canCopy ? "readCopy" : "readOnly")}
            </span>
            <span className="grow" />
            <button disabled={busy} onClick={() => revoke(d.user)}>
              <Unplug size={15} />
              {t("revoke")}
            </button>
          </div>
          <div className="row">
            {d.scope.map((id) => {
              const a = accounts.find((a) => a.id === id);
              return (
                <span key={id} className="row scopeName">
                  {a && <Badge type={a.provider} />}
                  <bdi>{a?.name || t("missingScope")}</bdi>
                </span>
              );
            })}
          </div>
          <small>
            <bdi>{d.user}</bdi> ·{" "}
            {d.lastSeen
              ? t("lastSeen") + " " + new Date(d.lastSeen).toLocaleString(lang)
              : t("notYet")}
          </small>
        </article>
      ))}
      {info && !info.devices.length && (
        <article className="pairEmpty">
          <LockKeyhole size={22} />
          <h3>{t("noDevices")}</h3>
          <p>{t("mobilePrivacy")}</p>
        </article>
      )}
      {modal && (
        <Modal
          title={t(modal === "form" ? "pair" : "scanPhone")}
          onClose={close}
          locked={busy}
        >
          {modal === "form" ? (
            <form className="pairForm" onSubmit={create}>
              <label>
                {t("deviceName")}
                <input
                  name="device"
                  dir="auto"
                  maxLength={50}
                  required
                  placeholder={t("phoneExample")}
                />
              </label>
              <fieldset>
                <legend>{t("chooseAccounts")}</legend>
                {accounts.map((a) => (
                  <label key={a.id}>
                    <input type="checkbox" name="scope" value={a.id} />
                    <Badge type={a.provider} />
                    <bdi>{a.name}</bdi>
                  </label>
                ))}
              </fieldset>
              <label className="copyPermission">
                <input type="checkbox" name="allowCopy" />
                {t("copyPermit")}
              </label>
              <small>{t("accessHelp")}</small>
              {err && (
                <p role="alert">{t(err === "invalid" ? "checkDevice" : err)}</p>
              )}
              <footer>
                <button type="button" disabled={busy} onClick={close}>
                  {t("cancel")}
                </button>
                <button className="primary" disabled={busy}>
                  <QrCode size={16} />
                  {t("makeCode")}
                </button>
              </footer>
            </form>
          ) : (
            <div className="pairResult">
              <p>{t("scanHelp")}</p>
              <QRCodeSVG
                title={t("scanPhone")}
                value={JSON.stringify({
                  url: modal.url,
                  user: modal.user,
                  pass: modal.pass,
                })}
                size={206}
                level="M"
                marginSize={4}
              />
              <details>
                <summary>{t("manualEntry")}</summary>
                {[
                  ["serverUrl", "url"],
                  ["mobileUser", "user"],
                  ["mobilePass", "pass"],
                ].map(([k, key]) => (
                  <div className="serverLine" key={key}>
                    <small>{t(k)}</small>
                    <code dir="ltr">{modal[key]}</code>
                    <CopyField value={modal[key]} label={t(k)} />
                  </div>
                ))}
              </details>
              <small>{t("onlyOnce")}</small>
              <footer>
                <button className="primary" onClick={close}>
                  <Check size={16} />
                  {t("pairDone")}
                </button>
              </footer>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
function CopyField({ value, label }) {
  const { t } = ui(),
    [status, set] = state("");
  return (
    <>
      <Icon
        icon={status === "ok" ? Check : Copy}
        label={t("copy") + " " + label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set("ok");
            setTimeout(() => set(""), 1600);
          } catch {
            set("failed");
          }
        }}
      />
      {status === "failed" && <small role="alert">{t("copyByHand")}</small>}
    </>
  );
}

const blank = { id: "", path: "" };
function Workspace({ data, load, tools, offline, logout }) {
  const { t, notice, lang } = ui(),
    [page, setPage] = state("files"),
    [modal, setModal] = state(""),
    [panels, setPanels] = state([blank, blank]),
    [chosen, select] = state(null);
  const { accounts, jobs, schedules } = data,
    active = jobs.filter((j) => ["running", "queued"].includes(j.status));
  const version = jobs.filter((j) => j.ended).map((j) => j.id)[0] || "";
  effect(() => {
    setPanels((old) => {
      const taken = old.map((v) => v.id);
      return old.map((p) => {
        if (accounts.some((a) => a.id === p.id)) return p;
        const id = accounts.find((a) => !taken.includes(a.id))?.id || "";
        taken.push(id);
        return { id, path: "" };
      });
    });
    select(null);
  }, [accounts.map((a) => a.id).join(",")]);
  function change(i, p) {
    setPanels((prev) => prev.map((v, j) => (i === j ? p : v)));
    if (!i) select(null);
  }
  function start(mode) {
    if (!chosen || !panels[1].id) return;
    const [a, b] = panels;
    setModal({
      mode,
      from: a.id,
      to: b.id,
      path: join(a.path, chosen.name),
      folder: b.path,
      target: join(b.path, chosen.name),
      dir: chosen.dir,
      source: accounts.find((x) => x.id === a.id).name,
      dest: accounts.find((x) => x.id === b.id).name,
    });
  }
  async function act(row, cmd) {
    if (cmd === "retry" && row.spec.mode === "move") {
      setModal(row.spec);
      return;
    }
    if (
      cmd !== "retry" &&
      !window.confirm(
        t({ cancel: "stop", remove: "remove", unschedule: "unsure" }[cmd]),
      )
    )
      return;
    try {
      await api(cmd === "remove" ? "remove" : "action", { id: row.id, cmd });
      await load();
    } catch (e) {
      notice(e.message);
    }
  }
  const add = () => setModal("connect"),
    close = () => setModal("");
  return (
    <main className="shell">
      <nav>
        <Logo />
        <div className="tabs">
          {[
            ["files", Files],
            ["jobs", ArrowLeftRight],
            ["accounts", Cloud],
            ["mobile", Smartphone],
          ].map(([key, Icon]) => (
            <button
              key={key}
              aria-current={page === key ? "page" : undefined}
              onClick={() => setPage(key)}
            >
              <Icon size={17} />
              {t(key)}
              {key === "jobs" && active.length > 0 && <em>{active.length}</em>}
            </button>
          ))}
        </div>
        <div className="tools">
          {tools}
          <Icon label={t("logout")} icon={LogOut} onClick={logout} />
        </div>
      </nav>
      {offline && (
        <p role="alert" className="offline">
          {t("offline")}
        </p>
      )}
      {page === "mobile" ? (
        <Mobile accounts={accounts} connect={add} />
      ) : page === "files" ? (
        <>
          <div className="panels">
            {["source", "dest"].map((side, i) => (
              <Panel
                key={side}
                side={side}
                panel={panels[i]}
                other={panels[1 - i]}
                accounts={accounts}
                select={select}
                chosen={chosen}
                change={(p) => change(i, p)}
                add={add}
                drop={() => start("copy")}
                version={version}
              />
            ))}
            <button
              className="swap"
              aria-label={t("swap")}
              title={t("swap")}
              disabled={!panels.every((p) => p.id)}
              onClick={() => {
                setPanels([...panels].reverse());
                select(null);
              }}
            >
              <ArrowLeftRight size={16} />
            </button>
          </div>
          <div className="bar">
            <div className="row">
              {chosen ? (
                <>
                  {fileIcon(chosen)}
                  <bdi>{chosen.name}</bdi>
                </>
              ) : (
                <small>{t(accounts.length < 2 ? "start" : "select")}</small>
              )}
            </div>
            <div className="row">
              <button
                disabled={!chosen || !panels[1].id}
                onClick={() => start("move")}
              >
                <MoveRight className="flip" size={17} />
                {t("move")}
              </button>
              <button
                disabled={!chosen || !panels[1].id}
                className="primary"
                onClick={() => start("copy")}
              >
                <Copy size={16} />
                {t("copy")}
              </button>
            </div>
          </div>
          {jobs.length > 0 && (
            <section className="latest">
              <header>
                <h3>{t(active.length ? "active" : "recent")}</h3>
                <button onClick={() => setPage("jobs")}>
                  {t("all")}
                  <ChevronRight className="flip" size={14} />
                </button>
              </header>
              <Task job={jobs[0]} act={act} />
            </section>
          )}
        </>
      ) : (
        <div className="page">
          <header>
            <h1>{t(page)}</h1>
            <button
              className="primary"
              onClick={page === "accounts" ? add : () => setPage("files")}
            >
              <Plus size={16} />
              {t(page === "accounts" ? "add" : "newTask")}
            </button>
          </header>
          {page === "accounts" ? (
            <>
              {accounts.map((a) => (
                <article key={a.id} className="connection">
                  <Badge type={a.provider} />
                  <div>
                    <h3 dir="auto">{a.name}</h3>
                    <small>{providers[a.provider] || a.provider}</small>
                  </div>
                  <span className="grow" />
                  <button onClick={() => act(a, "remove")}>
                    <Unplug size={15} />
                    {t("disconnect")}
                  </button>
                </article>
              ))}
              {!accounts.length && (
                <div className="empty">
                  <Cloud size={30} />
                  <h3>{t("split")}</h3>
                  <p>{t("intro")}</p>
                </div>
              )}
            </>
          ) : (
            <>
              {schedules.length > 0 && (
                <>
                  <h3>{t("schedules")}</h3>
                  {schedules.map((s) => (
                    <article key={s.id}>
                      <div className="row">
                        <CalendarClock size={16} />
                        {t(interval(s.every))}
                        <small>
                          {t("next")} · {new Date(s.next).toLocaleString(lang)}
                        </small>
                        <span className="grow" />
                        <Icon
                          icon={X}
                          label={t("unschedule")}
                          onClick={() => act(s, "unschedule")}
                        />
                      </div>
                      <Path s={s.spec} />
                    </article>
                  ))}
                  <h3>{t("recent")}</h3>
                </>
              )}
              {jobs.map((job) => (
                <Task key={job.id} job={job} act={act} />
              ))}
              {!jobs.length && (
                <div className="empty">
                  <ArrowLeftRight />
                  <h3>{t("noJobs")}</h3>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {modal === "connect" ? (
        <Connect
          close={close}
          done={() => {
            close();
            load().catch(() => notice("network"));
            notice("ready");
          }}
        />
      ) : (
        modal && (
          <Review
            spec={modal}
            close={close}
            done={() => {
              close();
              select(null);
              setPage("jobs");
              load().catch(() => notice("network"));
            }}
          />
        )
      )}
    </main>
  );
}
function uiLang() {
  return (
    localStorage.getItem("lang") ||
    (navigator.language.startsWith("ar") ? "ar" : "en")
  );
}
function App() {
  const [lang, setLang] = state(uiLang),
    [dark, setDark] = state(() =>
      localStorage.getItem("theme")
        ? localStorage.getItem("theme") === "dark"
        : matchMedia("(prefers-color-scheme: dark)").matches,
    ),
    [data, setData] = state(undefined),
    [toast, setToast] = state(""),
    [offline, setOffline] = state(false);
  const timer = useRef(),
    seq = useRef(0);
  function notice(id) {
    setToast(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 4200);
  }
  const t = (key) =>
    labels[key]?.[lang === "ar" ? 1 : 0] ||
    labels.invalid[lang === "ar" ? 1 : 0];
  async function load() {
    const n = ++seq.current;
    try {
      const result = await api("state");
      if (n === seq.current) {
        setOffline(false);
        setData(result);
      }
    } catch (e) {
      if (n === seq.current && e.message !== "login") {
        setOffline(true);
        setData((d) => (d === undefined ? null : d));
      }
    }
  }
  function logout() {
    seq.current++;
    setData(null);
    setOffline(false);
  }
  effect(() => {
    window.addEventListener("logout", logout);
    load();
    return () => window.removeEventListener("logout", logout);
  }, []);
  effect(() => {
    if (!data) return;
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, [!!data]);
  effect(() => {
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = lang;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("lang", lang);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [lang, dark]);
  const tools = (
    <>
      <button
        className="lang"
        onClick={() => setLang(lang === "ar" ? "en" : "ar")}
      >
        {lang === "ar" ? "English" : "العربية"}
      </button>
      <Icon
        label={t("theme")}
        icon={dark ? Sun : Moon}
        onClick={() => setDark(!dark)}
      />
    </>
  );
  return (
    <Context.Provider value={{ lang, t, notice }}>
      {data === undefined ? (
        <div className="empty">
          <LoaderCircle className="spin" />
        </div>
      ) : data ? (
        <Workspace
          data={data}
          load={load}
          offline={offline}
          tools={tools}
          logout={async () => {
            try {
              await api("logout", {});
              logout();
            } catch {
              notice("network");
            }
          }}
        />
      ) : (
        <Login onLogin={load} tools={tools} />
      )}
      {toast && (
        <div className="toast" role="status">
          {t(toast)}
        </div>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")).render(<App />);
