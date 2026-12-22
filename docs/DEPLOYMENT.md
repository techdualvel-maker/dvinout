# Deploying to an Ubuntu VPS

Production layout: Nginx serves the built React app and proxies `/api/` to Gunicorn (Uvicorn workers) on
`127.0.0.1:8000`. MongoDB and Redis run on the same machine and listen only on localhost. GitHub Actions
tests every push and, on `main`, uploads a release and switches to it with a health check and automatic
rollback.

```
/srv/dualvel/
├── current -> releases/20261026-ab12cd3   the live release
├── releases/<id>/{backend,frontend/dist}  the five most recent deploys
├── shared/backend.env                     production settings (never in git)
├── shared/uploads/                        photos and task attachments
├── venv/                                  Python environment
└── release.sh                             uploaded by CI on each deploy
```

## 1. One-time server setup (Ubuntu 24.04)

```bash
# packages
sudo apt update && sudo apt install -y nginx redis-server python3 python3-venv rsync curl certbot python3-certbot-nginx

# MongoDB 8 (official repository: https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-ubuntu/)
# After installing: sudo systemctl enable --now mongod
# Keep bindIp: 127.0.0.1 in /etc/mongod.conf and enable authorization (see "MongoDB user" below).

# app user and folders
# a login shell is needed because CI deploys over SSH as this user
sudo adduser --system --group --shell /bin/bash --home /srv/dualvel dualvel
sudo install -d -m 700 -o dualvel -g dualvel /srv/dualvel/.ssh
sudo mkdir -p /srv/dualvel/{releases,shared/uploads}
sudo chown -R dualvel:dualvel /srv/dualvel

# the deploy user may restart only the app and reload nginx
echo 'dualvel ALL=(root) NOPASSWD: /usr/bin/systemctl restart dualvel-api, /usr/bin/systemctl reload nginx' | sudo tee /etc/sudoers.d/dualvel
sudo chmod 440 /etc/sudoers.d/dualvel
```

### MongoDB user

```bash
mongosh admin --eval 'db.createUser({user: "dualvel", pwd: passwordPrompt(), roles: [{role: "readWrite", db: "dualvel"}]})'
```

Then set `security.authorization: enabled` in `/etc/mongod.conf` and restart `mongod`.

### Production settings: `/srv/dualvel/shared/backend.env`

```ini
ENVIRONMENT=production
MONGODB_URL=mongodb://dualvel:<password>@127.0.0.1:27017/dualvel?authSource=admin
MONGODB_DB=dualvel
REDIS_URL=redis://127.0.0.1:6379/0
JWT_SECRET=<python3 -c "import secrets; print(secrets.token_urlsafe(48))">
COOKIE_SECURE=true
DEFAULT_TIMEZONE=Asia/Kolkata
UPLOAD_DIR=/srv/dualvel/shared/uploads
RUN_JOBS=true
```

`chmod 600` the file and keep it owned by `dualvel`. The API refuses to start in production with the
default `JWT_SECRET`.

### systemd and Nginx

```bash
sudo cp deploy/systemd/dualvel-api.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable dualvel-api

sudo cp deploy/nginx/dualvel-proxy.conf /etc/nginx/snippets/
sudo cp deploy/nginx/dualvel.conf /etc/nginx/sites-available/dualvel   # edit app.example.com
sudo ln -s /etc/nginx/sites-available/dualvel /etc/nginx/sites-enabled/
sudo certbot --nginx -d app.example.com        # trusted TLS certificate, renews automatically
sudo nginx -t && sudo systemctl reload nginx
```

Open only ports 22, 80 and 443: `sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable`.

## 2. GitHub configuration

Create an environment called **production** (Settings → Environments) and add these secrets:

| Secret | Value |
|---|---|
| `VPS_HOST` | server hostname or IP |
| `VPS_USER` | `dualvel` |
| `VPS_PORT` | optional, defaults to 22 |
| `VPS_SSH_KEY` | private key of a deploy key pair; put the public key in `/srv/dualvel/.ssh/authorized_keys` |
| `VPS_KNOWN_HOSTS` | output of `ssh-keyscan -p <port> <host>` |

Add required reviewers to the environment if deploys should wait for approval.

## 3. What a deploy does

`.github/workflows/ci-cd.yml`:

1. **Backend tests**: ruff and pytest against a MongoDB 8 service container.
2. **Frontend**: eslint and `vite build`.
3. **Deploy** (pushes to `main` only, after both pass): uploads `backend/` and `frontend/dist` to
   `releases/<timestamp-sha>`, then runs `deploy/scripts/release.sh`, which installs Python dependencies,
   points `current` at the new release, restarts the API and waits for `/api/health`. If the health check
   fails it switches back to the previous release.

## 4. First start

After the first deploy, open the site. With an empty database the sign-in page offers **First-time setup**
to create the Super Admin. Do this straight away, or create the account from the server instead:

```bash
cd /srv/dualvel/current/backend && set -a && . /srv/dualvel/shared/backend.env && set +a
/srv/dualvel/venv/bin/python -m app.cli create-superadmin --name "Your Name" --email you@company.com
```

## 5. Operations

- Logs: `journalctl -u dualvel-api -f`
- Restart: `sudo systemctl restart dualvel-api`
- Roll back: `ln -sfn /srv/dualvel/releases/<older-id> /srv/dualvel/current && sudo systemctl restart dualvel-api`
- Backups: schedule `mongodump --uri "$MONGODB_URL" --archive=/backups/dualvel-$(date +%F).gz --gzip` daily,
  copy `/srv/dualvel/shared/uploads`, and keep copies off the server.
- Background checks (missed clock-outs, deadline and follow-up reminders) run inside the API every 5 minutes;
  a lease in MongoDB ensures only one worker runs them.
