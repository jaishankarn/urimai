# Deploying to Google Cloud

The live demo runs on one Google Cloud VM with the same `docker-compose.yml` that graders use, plus a small
override that adds HTTPS. This page explains how to push a new version there, how to check it, and how to fix the
usual problems.

## What runs where

| Thing | Value |
|---|---|
| Project | `urimai-demo` |
| VM | `urimai-vm`, e2-standard-2 (2 vCPU, 8 GB), Ubuntu 24.04, 30 GB disk |
| Zone | `asia-south1-a` (Mumbai) |
| Static IP | reserved as `urimai-ip` (region `asia-south1`). The address is not written here; see `gcloud compute addresses describe urimai-ip --region=asia-south1 --project=urimai-demo`. |
| Domain | `<IP with dashes>.sslip.io`, kept as `SITE_ADDRESS` in the VM's `.env`: sslip.io resolves this name to the IP itself, so no DNS setup is needed |
| Firewall | rule `allow-web`: TCP 80 and 443 and UDP 443, to VMs tagged `web`. Postgres and port 3000 are not reachable from outside. |
| App folder on the VM | `/opt/urimai`, a clone of `https://github.com/jaishankarn/urimai.git` |
| Secrets on the VM | `/opt/urimai/.env` (mode 600): `SARVAM_API_KEY`, `POSTGRES_PASSWORD`, `SITE_ADDRESS` |
| Containers | `db` (Postgres with pgvector), `app` (FastAPI and the built site), `caddy` (HTTPS) |
| Budget alert | ₹7,000 a month on the billing account, emails at 60% and 100% |

Files in this folder:

- `docker-compose.gcp.yml` is added on top of `docker-compose.yml`. It adds Caddy, restarts every container after a
  reboot, and stops publishing port 3000, so the app is reached only through Caddy.
- `Caddyfile` serves `SITE_ADDRESS` over HTTPS and forwards to `app:3000`. Caddy gets and renews the Let's Encrypt
  certificate by itself.

HTTPS is not optional: browsers allow the microphone only on `https://` pages.

Postgres holds no user data. It holds only the search index, which the app rebuilds from `agents/` on every start.
Deleting its volume loses nothing.

## Before you start (once per computer)

1. Install the Google Cloud CLI: https://cloud.google.com/sdk/docs/install
2. Sign in with an account that has access to the `urimai-demo` project:
   ```bash
   gcloud auth login
   gcloud config set project urimai-demo
   ```
3. Check that you can reach the VM. The first time, this creates an SSH key and copies it to the VM, which can take
   a minute. If the first try fails, run it again.
   ```bash
   gcloud compute ssh urimai-vm --zone=asia-south1-a --project=urimai-demo --command="echo ok"
   ```

## Push a new version (the usual case)

The VM pulls from GitHub, not from your computer. **Anything not pushed to GitHub does not reach the server.**

1. Merge your work into `main` on GitHub. A pull request is fine. For a branch, see the next section.
2. Pull and rebuild on the VM:
   ```bash
   gcloud compute ssh urimai-vm --zone=asia-south1-a --project=urimai-demo
   ```
   Then, on the VM:
   ```bash
   cd /opt/urimai
   git pull
   sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
   ```
   Or run it all as one command from your computer:
   ```bash
   gcloud compute ssh urimai-vm --zone=asia-south1-a --project=urimai-demo --command="cd /opt/urimai && git pull && sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build"
   ```
3. Check it, as described in [Check that it works](#check-that-it-works).

What to expect:

- The build takes a few minutes, mostly compiling the frontend and widget. The old version keeps serving until the new
  container replaces it.
- The site is down for a few seconds while the app container restarts.
- For about the first minute after a start, `/api/health` shows `"database": false` while the search index loads.
  Rule-based answers still work during that time, and only searched passages are missing.
- `git pull` uses the branch the VM is on, which is `main`. Check with `git branch --show-current`.

## Deploy a branch instead of main (for a test)

The branch must be pushed to GitHub first. On the VM:

```bash
cd /opt/urimai
git fetch origin
git checkout <branch-name>        # for example feat/ask-name-gender
git pull
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
```

To go back to main:

```bash
git checkout main && git pull
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
```

The live link shows whatever was built last. Do not leave a test branch running before a judging window.

## Roll back to an earlier version

On the VM:

```bash
cd /opt/urimai
git log --oneline -10                         # pick the commit that worked
git checkout <commit>
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
```

Return to normal later with `git checkout main && git pull` and the same `up -d --build`.

## Check that it works

On the VM, ask the live site for its health. The address comes from the VM's own `.env`:

```bash
cd /opt/urimai
curl -s "https://$(grep '^SITE_ADDRESS=' .env | cut -d= -f2)/api/health"
```

A healthy answer has `"status":"ok"`, and `sarvam_configured`, `database`, `semantic_search` and `voice_ready` all
`true`.

- `sarvam_configured: false` means the key is missing from `/opt/urimai/.env`. See the next section.
- `database: false` for more than about two minutes: look at the logs.
- `semantic_search: false` means the embedding model did not download during the build. Rebuild.

Then open the link in a browser, press "Talk to Urimai", accept, and say one sentence. That is the only check of
the real microphone.

Logs and status, on the VM:

```bash
cd /opt/urimai
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml ps
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml logs app --tail 50
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml logs caddy --tail 50
```

## Change the Sarvam key or another setting

The server does not read your local `.env`. It has its own `/opt/urimai/.env`. On the VM:

```bash
cd /opt/urimai
nano .env                      # edit SARVAM_API_KEY=..., save
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d
```

`up -d` without `--build` is enough: it recreates the containers with the new values.

- Do not change `POSTGRES_PASSWORD` once the database exists. Postgres keeps the password it was first created
  with. To change it, also delete the database volume, which is safe because the data is rebuilt:
  `sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml down`, then
  `sudo docker volume rm urimai_pgdata`, then `up -d`.
- A new environment variable needs three entries: one in `docker-compose.yml` (see CLAUDE.md), one in
  `.env.example`, and its value in `/opt/urimai/.env` on the VM.
- Never commit `.env` and never paste the key into this file.

## Save money: stop and start

| State | Cost (estimate) |
|---|---|
| Running | about $67 a month (about ₹5,600) |
| Stopped | about $7–8 a month (disk and reserved IP) |

```bash
gcloud compute instances stop  urimai-vm --zone=asia-south1-a --project=urimai-demo
gcloud compute instances start urimai-vm --zone=asia-south1-a --project=urimai-demo
```

After a start, the IP and the link stay the same, and the containers start by themselves within about a minute.

## Do not hard-reset the VM

**Never use `gcloud compute instances reset`.** It cuts the power, and once it corrupted Caddy's certificate files,
which took the site down. To restart, use stop and start (above) or `sudo systemctl reboot` on the VM.

If HTTPS stops working anyway, for example after a crash, and `logs caddy` shows `unexpected end of JSON input`,
reset Caddy's storage. It holds only certificates, and Caddy gets a new one within a minute:

```bash
cd /opt/urimai
C="sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml"
$C rm -sf caddy
sudo docker volume rm urimai_caddy_data urimai_caddy_config
$C up -d caddy
```

Let's Encrypt allows only 5 new certificates for the same name per week, so do not repeat this in a loop.

## When these deploy files change

The VM already has its own copy of `deploy/gcp/`. If these files are committed to the repository for the first
time, the VM's copy is untracked, and `git pull` then stops with "untracked working tree files would be
overwritten". Remove the copy, then pull:

```bash
cd /opt/urimai
rm -rf deploy/gcp
git pull
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
```

After a change to the `Caddyfile`, run `sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml restart caddy`.

## Rebuild everything from nothing

Use this only if the project or the VM is lost. These are the commands that created the current setup.

```bash
P=urimai-demo; R=asia-south1; Z=asia-south1-a

gcloud projects create $P --name="Urimai Demo"
gcloud billing projects link $P --billing-account=<BILLING_ACCOUNT_ID>   # gcloud billing accounts list
gcloud services enable compute.googleapis.com --project=$P

gcloud compute addresses create urimai-ip --region=$R --project=$P
gcloud compute addresses describe urimai-ip --region=$R --project=$P --format='value(address)'

gcloud compute firewall-rules create allow-web --project=$P --network=default --direction=INGRESS \
  --allow=tcp:80,tcp:443,udp:443 --target-tags=web --source-ranges=0.0.0.0/0

# startup.sh installs Docker on first boot:
#   #!/bin/bash
#   if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; systemctl enable --now docker; fi
gcloud compute instances create urimai-vm --project=$P --zone=$Z \
  --machine-type=e2-standard-2 --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-balanced --address=<STATIC_IP> --tags=web \
  --metadata-from-file=startup-script=startup.sh
```

Then, on the VM:

```bash
sudo git clone --branch main https://github.com/jaishankarn/urimai.git /opt/urimai
sudo chown -R $USER /opt/urimai
cd /opt/urimai
cat > .env <<EOF
SARVAM_API_KEY=<your key>
POSTGRES_PASSWORD=$(openssl rand -hex 20)
SITE_ADDRESS=<IP with dashes>.sslip.io
EOF
chmod 600 .env
# if deploy/gcp is not in the repository yet, copy it from your computer:
#   gcloud compute scp --recurse deploy urimai-vm:/opt/urimai/ --zone=asia-south1-a --project=urimai-demo
sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build
```

A new IP means a new link: change `SITE_ADDRESS` in the VM's `.env`.

Budget alert (the billing account is in INR):

```bash
gcloud services enable billingbudgets.googleapis.com --project=urimai-demo
gcloud billing budgets create --billing-account=<BILLING_ACCOUNT_ID> --display-name=urimai-demo \
  --budget-amount=7000INR --filter-projects=projects/urimai-demo \
  --threshold-rule=percent=0.6 --threshold-rule=percent=1.0 --billing-project=urimai-demo
```

## Using your own domain later

1. At the registrar, add an A record from the domain (for example `urimai.example.org`) to the static IP.
2. Wait until `nslookup urimai.example.org` returns that IP.
3. On the VM, set `SITE_ADDRESS=urimai.example.org` in `/opt/urimai/.env`, then run
   `sudo docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d`.
   Caddy gets the certificate for the new name by itself.
