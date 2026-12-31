# CloudPairo

A self-hosted, two-pane file manager for cloud-to-cloud transfers. Pick a file or folder in one account, open its destination in another, and review the exact destination before starting. The server runs [rclone](https://rclone.org/), so the transfer continues when the browser closes.

[دليل الاستخدام بالعربية](docs/arabic.md) · [Deployment](#deployment) · [Account setup](#account-setup) · [Security](#security)

![Two-pane workspace with a completed copy, using sample data](docs/workspace.png)

- Connect Google Drive (My Drive), pCloud, Dropbox and Box from a browser on a separate device.
- Select or drag a file or folder. The copy includes the selected folder name. Move needs an extra confirmation.
- Run once or repeat a copy every 1, 24 or 168 hours. Track progress, cancel jobs, inspect failures and retry.
- Switch between English and Arabic, light and dark themes, desktop and mobile layouts.

## Deployment

**Prebuilt Linux amd64 image** · `ghcr.io/twuijri/cloudpairo:v0.2.0` · [Release](https://github.com/twuijri/cloudpairo/releases/tag/v0.2.0)

For a Git stack with caddy-docker-proxy, select [compose.ghcr.yaml](compose.ghcr.yaml) on `main`. Set `ADMIN_PASSWORD` and `CLOUDPAIRO_DOMAIN` (hostname only). Set `PROXY_NETWORK` if the existing Caddy network is not named `proxy`. The image is pinned by default. Set `CLOUDPAIRO_TAG=latest` for rolling updates on redeploy. Configure DNS, HTTPS and access restrictions before use.

### Build from source

Use a single instance with Docker Compose. The default build works from source, including on hosts without a registry login.

```sh
git clone https://github.com/twuijri/cloudpairo.git
cd cloudpairo
cp .env.example .env
chmod 600 .env
# Set ADMIN_PASSWORD in .env to a unique password of at least 12 characters.
docker compose up -d --build
```

Open [localhost:8787](http://localhost:8787). The default bind is loopback only. To use a remote host, forward port 8787 over SSH or set up a trusted HTTPS reverse proxy. Never expose the HTTP port directly to the internet.

```sh
ssh -N -L 8787:127.0.0.1:8787 user@server
```

For a Git stack manager, point the stack at this repository and `compose.yaml`, enable local image builds, and supply the variables in its environment editor. For caddy-docker-proxy, set `CLOUDPAIRO_DOMAIN` to a bare hostname, set `PROXY_NETWORK` to the existing network name and see [compose.proxy.yaml](compose.proxy.yaml). Configure a trusted HTTPS certificate and restrict access to authorized devices.

| Variable | Purpose |
| --- | --- |
| ADMIN_PASSWORD | Required. One shared administrator password, at least 12 characters. |
| PUBLIC_URL | Exact browser origin for non-local access, e.g. `https://files.example.org`. No path. HTTPS enables Secure cookies. |
| BIND_IP / BIND_PORT | Host binding in the default Compose file. Defaults to `127.0.0.1` and `8787`. |
| PROXY_NETWORK | Existing external network name for the separate proxy Compose file. |

For a custom deployment, the process also reads `ADMIN_PASSWORD_FILE` (preferred over the variable), `HOST`, `PORT`, `RCLONE_BIN` and `DATA_DIR`. The supplied Docker image runs as UID 1000, listens on 8787 and keeps all persistent data in the named volume mounted at `/data`. No Docker socket or host directory is required. Back up the entire volume while stopped. Do not run multiple replicas against it.

## Account setup

1. Open **Connections → Connect account**. Pick a provider and a unique label.
2. Select **Get sign-in link**. Open the link on your computer or copy it to your own trusted browser. The server never needs a desktop.
3. Authorize rclone on the provider's site. The browser redirects to a loopback address on port 53682. A connection error on that page is expected when the server is remote. Copy the **entire final URL**, including its query string, from the address bar. Do not refresh it. Only use a trusted device without another app listening on port 53682.
4. Paste the address in the original dialog and choose **Finish connection** within 10 minutes. Treat it as a secret. Repeat for the second account.

After a refresh, reopen **Connect account** in the same authenticated browser to resume the pending sign-in. Only one authorization can run at a time. The app validates the redirect and session, then passes the code to rclone's loopback listener. Never forward port 53682. If another local app handles the callback, cancel and retry in a browser on a different device. Provider policies, consent screens and quotas still apply.

## Pair a phone

On an existing HTTPS deployment, open **Mobile → Pair device**. No extra service, port, password variable or proxy rule is needed. The app uses the same HTTPS origin as the dashboard. Installations using the local HTTP-only example must first configure HTTPS and the existing `PUBLIC_URL` setting.

1. Enter a device name, then select one or more connected accounts. Browsing is the default. To copy between accounts, select at least two and enable copying.
2. Choose **Create pairing code**. In [Rclone Mobile](https://rcloneui.com/docs/mobile), scan the QR code or enter the server URL, username and device password shown under **Enter details manually**. Use the HTTPS origin without a path. The QR is generated in the browser. It contains the credentials and anyone with a copy can use them.
3. The password is displayed only at creation. Each credential remains valid until revoked. Check the last connection or choose **Revoke access** in Mobile. Revoking the last device turns off access. Already submitted copies continue until completed or cancelled in Transfers. Device credentials survive restarts and are independent of the dashboard password.

**Compatibility preview.** This is a limited RC interface. It supports listing selected remotes, browsing, selected file and directory copies between different accounts and job status. Copies and web jobs share one queue. The phone can see jobs between its selected accounts and stop its own. Select a source path below the account root. RC directory copy puts the contents directly at the specified destination. Use an empty test folder first. Remote names that cannot be used as RC identifiers get generated aliases.

Deletion, moves, mirroring, provider configuration changes, arbitrary commands, filters, local storage, uploads and downloads to the phone are unavailable through this interface. Some app screens can require unsupported calls. The interface is tested with rclone RC and a browser, without a physical iPhone. Keep the dashboard on a trusted network where possible. Use a proxy that forwards the Authorization header and POST bodies without caching, logging credentials or injecting interactive login challenges. Never expose a raw rclone control port.

## Transfer behavior

- Click a source row to select it, or use the arrow to enter a folder. Open a destination folder, then click **Copy** or drag the source into the other pane. Review the final path.
- Two distinct connections are required. Do not connect the same underlying storage twice and move between overlapping paths. Paths with control characters, backslashes or dot segments are unsupported. Avoid duplicate names in Google Drive. A single directory listing is limited to 32 MiB of JSON.
- Copy uses rclone's immutable mode. Equal files can be skipped and conflicting changes fail. No destination pruning. Source data streams through the server between providers. Budget for server bandwidth, cloud egress fees and API limits.
- **Move removes each source file after successful transfer or a matching destination check.** It can leave empty directories. Cancellation does not roll back earlier work. Start with a copy for important data.
- A single worker runs jobs in order. The latest 150 jobs are shown, with active jobs first. Ongoing work interrupted by a server restart is marked interrupted for manual retry. Queued jobs and schedules persist. Repeating copies run immediately and then on elapsed intervals. Missed intervals coalesce into one run.
- Progress comes from rclone statistics. A retry rechecks the selected path, including changes since the original run. Cloud-specific permissions, sharing links, revision history and native documents may not transfer identically. Verify the result before deleting originals.

## Security

This is a single-administrator application. Everyone with the password can access all linked files and perform moves. Use a private network and HTTPS. The reverse proxy must preserve the original browser Origin and avoid logging requests or responses containing secrets. Login is rate-limited, sessions expire after 12 hours or server restart, and a password change requires recreating the container. Disconnecting removes the local connection. Revoke grants at the provider to invalidate access.

The database includes filenames, job history and schedules. The rclone config includes OAuth credentials in recoverable form. Protect the volume and its backups with host access controls and encryption. Do not commit them. The UI does not accept arbitrary rclone flags, local paths, config uploads or server endpoints.

## Development

Use Node.js 24 and rclone 1.76.1. Set a temporary administrator password and use an isolated data directory. The frontend is served from the built assets by Express.

```sh
npm ci
npm run build
npm test
npx playwright install chromium --only-shell
npm run test:browser
npm start
```

Tests use temporary local aliases, real rclone processes and a simulated OAuth token endpoint. They require port 53682 to be free. No cloud credentials are required. Set `SCREENSHOTS=1` to regenerate the sample screenshots. The MIT license covers CloudPairo. Provider names belong to their respective owners. This project is independent of rclone and the storage providers.
