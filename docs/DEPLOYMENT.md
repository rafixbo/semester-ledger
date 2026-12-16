# SemesterLedger — Deployment

SemesterLedger is one Node.js process and one SQLite file. There is no
build step, no dependency installation, and no external service to
provision.

## Configuration

| Environment variable | Default                     | Purpose                        |
| -------------------- | --------------------------- | ------------------------------ |
| `PORT`               | `4321`                      | HTTP port                      |
| `DB_PATH`            | `./data/semester-ledger.db` | SQLite database file           |
| `NODE_ENV`           | *(unset)*                   | Set to `production` in prod    |

That is the entire configuration surface. No API keys, no secrets, no
telemetry.

## Option 1: run it directly (Node >= 22)

```bash
git clone https://github.com/rafixbo/semester-ledger.git
cd semester-ledger
node src/cli.js serve
```

Open <http://localhost:4321> and register — the first account is the
admin. Check your setup any time with:

```bash
node src/cli.js doctor    # Node version, database path, writability
node src/cli.js version
```

For a long-running personal server, use your init system of choice. A
minimal systemd unit:

```ini
[Unit]
Description=SemesterLedger
After=network.target

[Service]
WorkingDirectory=/opt/semester-ledger
Environment=PORT=4321
Environment=DB_PATH=/var/lib/semester-ledger/semester-ledger.db
Environment=NODE_ENV=production
ExecStart=/usr/bin/node src/cli.js serve
Restart=on-failure
User=semester-ledger

[Install]
WantedBy=multi-user.target
```

## Option 2: Docker Compose (recommended for a VPS)

```bash
git clone https://github.com/rafixbo/semester-ledger.git
cd semester-ledger
docker compose up -d
```

The Compose file builds the image, publishes port `4321`, stores the
database on the named volume `semester-ledger-data` (mounted at `/data`,
`DB_PATH=/data/semester-ledger.db`), restarts unless stopped, and health-
checks `/api/health`.

## Option 3: Docker without Compose

```bash
docker build -t semester-ledger .
docker run -d \
  --name semester-ledger \
  -p 4321:4321 \
  -v semester-ledger-data:/data \
  --restart unless-stopped \
  semester-ledger
```

The image is `node:22-alpine` plus the app source, runs as the non-root
`node` user, and exposes a `HEALTHCHECK` against `/api/health`. Release
images are also published to GitHub Container Registry as
`ghcr.io/rafixbo/semester-ledger:<version>` and `:latest`.

## Reverse proxy and HTTPS

For anything beyond localhost, put SemesterLedger behind a reverse proxy
that terminates HTTPS. Session cookies are marked `Secure` automatically
when the app sees an HTTPS request (directly or via `X-Forwarded-Proto`).

Caddy (automatic HTTPS):

```
ledger.example.com {
    reverse_proxy 127.0.0.1:4321
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name ledger.example.com;
    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:4321;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Bind the app to localhost (or keep the Docker port unpublished and proxy
to the container) so the proxy is the only public entry point.

## Demo mode

```bash
node src/cli.js demo
```

Starts with seeded demo data and the public demo login
(`demo@semesterledger.local` / `demo1234`). **Never expose demo mode to
the internet** — the credentials are public. Demo data is for evaluation
only; real use is `serve` plus your own registered account.

## Backup and restore

The whole instance is one SQLite file, so backup is one file copy:

- **In-app:** admin → **Data → Backup** (`GET /api/backup`) downloads the
  database file.
- **On disk:** copy `$DB_PATH`. For a guaranteed-consistent copy while the
  server runs, use SQLite's online backup:
  `sqlite3 "$DB_PATH" ".backup backup.db"` — or simply stop the server,
  copy, restart; for a personal instance that takes seconds.
- **Docker:** `docker run --rm -v semester-ledger-data:/data -v "$PWD":/out alpine cp /data/semester-ledger.db /out/`
- **Per-user export:** `GET /api/export` downloads a user's transactions
  as CSV — useful as a human-readable second copy.

**Restore:** stop the server, replace the database file with the backup,
start the server. Schema migrations run automatically at startup, so
restoring an older backup into a newer version is supported.

Schedule the file copy with cron or your backup tool of choice; because
there are no other stateful components, that one file is a complete
disaster-recovery plan.

## Upgrading

```bash
git pull
# restart the process / docker compose up -d --build
```

Migrations are idempotent and run at startup. Take a backup first anyway —
it is one file, and it makes every upgrade reversible.

## Operational notes

- **Single instance.** Run exactly one process against a database file.
  SQLite WAL mode handles the read/write mix of a personal/flat instance
  comfortably; horizontal scaling is out of scope by design.
- **Health:** `GET /api/health` returns status, version, and uptime with
  no auth — point your uptime monitor and the Docker health check at it.
- **Logs:** the server logs requests and errors to stdout; collect them
  with journald, Docker logs, or your platform's log drain.
- **Resource use:** idle memory is a few tens of MB; the database for years
  of personal transactions is a few MB. The smallest VPS tier is plenty.
