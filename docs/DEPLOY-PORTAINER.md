# Deploying on ZimaOS with Portainer

Target: the Intel Core i5 (7th gen) ZimaOS server, reached at `https://app.moshiur.space` through a Cloudflare Tunnel. No router port is opened. GitHub builds the images; the server only pulls and runs them.

```
GitHub (push to main) --builds--> ghcr.io images --pulled by--> Portainer stack on ZimaOS
                                                                  db + migrate + api(+web) + backup + cloudflared
Member's phone --https--> Cloudflare --tunnel--> cloudflared --> api:3000
```

Vercel and Cloudflare Pages are not used: the API serves the web app itself, and the database must stay on your own server.

## 0. One-time prerequisites

- The domain `moshiur.space` uses Cloudflare's DNS (Cloudflare dashboard, Websites). If it does not, add it there first and change the name servers at the registrar.
- Portainer is installed on ZimaOS and you can log in.
- `private/prod.env` is never committed (the `private/` folder is git-ignored).

## 1. Build the images on GitHub

1. Push to `main` (already done for the app). The workflow `build-images` (`.github/workflows/build-images.yml`) builds three images: `tohobil-api`, `tohobil-backup`, `tohobil-db`.
2. On GitHub open the repo, **Actions**, the latest `build-images` run. The summary shows `Deploy tag - v1.8.0 (or abc1234)`. The version (`v1.8.0`) is your `TAG`; the 7-character commit id works too (`docs/RELEASES.md`).
3. First run only: the images are private. Create a read-only token so the server can pull them: GitHub, Settings, Developer settings, Personal access tokens (classic), scope **read:packages** only. Copy it.

## 2. Make the secrets file

On your Mac, in the project folder:

```
node scripts/make-prod-env.mjs app.moshiur.space
```

This writes `private/prod.env` with random passwords and keys. Open it and fill the `TODO` lines:

| Line | Value |
|---|---|
| `TAG` | the version from step 1 (for example `v1.8.0`) |
| `TUNNEL_TOKEN` | from step 3 |
| `BACKUP_AGE_RECIPIENTS` | from step 4 |

**Do not run the script again and do not edit the passwords or `APP_ENCRYPTION_KEY` after the first start.** Changing them on a running system locks you out of the data. Keep a copy in the recovery kit (`docs/RECOVERY-KIT.md`).

## 3. Cloudflare Tunnel

1. Cloudflare dashboard, **Zero Trust**, Networks, **Tunnels**, **Create a tunnel**, type **Cloudflared**, name it `barakah`.
2. Copy the **token** (the long text after `--token`) into `TUNNEL_TOKEN` in `private/prod.env`.
3. In the tunnel's **Public hostname** tab add: subdomain `app`, domain `moshiur.space`, service type **HTTP**, URL `api:3000`. (`api` is the container name; it only works because the tunnel runs in the same stack.)
4. Cloudflare creates the DNS record by itself.

## 4. Backup keys (once)

On your Mac:

```
brew install age
age-keygen -o cashier.key
age-keygen -o auditor.key
age-keygen -o automation.key
```

Each file prints a line `Public key: age1...`. Put the **three public keys**, comma separated, into `BACKUP_AGE_RECIPIENTS`.

- `cashier.key` goes to the cashier, `auditor.key` to the auditor (only they can open a backup). Keep a sealed paper copy of each with the auditor.
- `automation.key` goes on the server (below). Delete the copy on your Mac after the recovery kit is filled.



## 5. Connect Portainer to the image registry

Portainer, **Registries**, **Add registry**, **Custom registry**:

- Name `ghcr`, URL `ghcr.io`, Authentication on
- Username: your GitHub username, Password: the token from step 1.3

## 6. Create the stack

1. Portainer, your environment (local), **Stacks**, **Add stack**, name `barakah`.
2. Build method **Web editor**. Paste the whole content of `infra/docker-compose.portainer.yml`.
3. Under **Environment variables** choose **Load variables from .env file** and pick `private/prod.env`.
4. Click **Deploy the stack**.

What happens by itself: the database starts and creates its three roles, `migrate` builds the tables and exits, then `api`, `backup` and `cloudflared` start. The first start takes a minute or two.

Check:

- Portainer, the stack shows `db`, `api`, `backup`, `cloudflared` as running (`migrate` shows exited with code 0; that is correct).
- Open `https://app.moshiur.space/api/v1/health`. It must answer `ok`.
- Open `https://app.moshiur.space`. The login page appears.

## 7. First cashier account

The database starts empty, so there is no member yet. Members arrive with the legacy sheet import, (below). Once member `M01` exists, give them the cashier role and then a one-time activation code, both made on the server: Portainer, **Containers**, the `api` container, **Console**, command `/bin/sh`, then

```
node dist/cli/set-role.js M01 cashier     # the import makes everyone a plain member
node dist/cli/activation-code.js M01
```

The auditor is a different member: `node dist/cli/set-role.js M07 auditor` (one active cashier and one active auditor are allowed, never the same person).

Hand the printed code over in person. Do not seed fictional data in production: the seed refuses a non-local database.

### Loading the constitution (once)

Members read the constitution in the app (Menu, Constitution), but only after it is loaded. The file `private/constitution_v1.bn.md` stays on your Mac. Upload it into the same `AppData/barakah/import` folder as the CSVs (the `api` container sees it at `/import`), then in the `api` container console:

```
node dist/cli/load-constitution.js /import/constitution_v1.bn.md            # dry run: lists the clauses
node dist/cli/load-constitution.js /import/constitution_v1.bn.md --commit   # loads it as version 1, once
```

A loaded version can never be deleted; later changes go through an amendment proposal. Delete the uploaded file afterwards.

### Loading the real sheet data (once)

The test data on your Mac is not copied to the server. The real members and payments come from the legacy sheet, in three steps.

1. **On your Mac:** put the sheet tabs as CSV in `import/raw/` and run `pnpm import:convert`. Open `import/review.csv` and settle every row in it. This makes the folder `import/normalized/` (12 CSV files).
2. **Upload:** in ZimaOS **Files** create `AppData/barakah/import` and upload the 12 files from `import/normalized/` into it. Then update the stack (section 8) so the `api` container sees the folder; it is mounted read-only at `/import`.
3. **Load, from the `api` container console** (Portainer, **Containers**, `api`, **Console**, `/bin/sh`):

```
node dist/cli/import-sheet.js load            # dry run: writes nothing, prints the report
node dist/cli/import-sheet.js load --commit   # writes, once per database
node dist/cli/import-sheet.js verify          # must print "Import verification passed."
```

Read the dry-run report first (counts, warnings, opening-balance adjustments). The commit runs in one transaction and refuses a second run. Afterwards delete the uploaded CSVs from the server (they hold phone numbers), and check the System screen: the daily ledger check must be green.

## 8. Updating later

> **Automatic jobs are off until you switch them on** (`AUTO_JOBS=on`). Follow "Automatic jobs" in
> `docs/RUNBOOK.md` once. It adds a few lines in the stack editor (add the lines; do not replace text that has
> values typed into it). Until then, "Phone notifications only" there sends notifications (`SEND_NOTIFICATIONS`),
> and each month's dues are made by hand.

1. Release with `pnpm release minor` (or `patch`, see `docs/RELEASES.md`), wait for the green `build-images` run, note the new `Deploy tag`.
2. Portainer, the stack, **Editor**, change `TAG` in the environment variables to the new version (for example `v1.8.0`), **Update the stack**. Tick **Re-pull image**.
3. The `migrate` step runs first, so database changes apply automatically.
4. Check `/api/v1/health` and the System screen.

The Android APK and Firebase server credential use a dedicated read-only mount. See [Android release](ANDROID.md#publish-to-signed-in-members) for the host folder and file permissions.

Roll back by setting `TAG` back to the previous version. If the automatic jobs are on, first set
`AUTO_JOBS=off` and update the stack once on the current version (`docs/RUNBOOK.md`, "Going back to an older
version"). Migrations are forward-only, so for a rollback after a schema change, restore from backup (`docs/RUNBOOK.md`).

## 9. Before real money

Everything in `docs/GO-LIVE.md` still applies. In short: System screen shows a green backup **and** a green weekly restore test; the sheet import was verified (`pnpm import:verify`); owner decisions agreed; set `CLOUDFLARED_TAG` to a tested version instead of `latest`.

## The Google Sheet beside the app

Members have used the app since 30 October 2026, and a Google Sheet is kept beside it as a fallback. The importer
(section 7) loads a database only once: loading the sheet again means a new, empty database and new PINs for
everyone, so never do it to correct a single entry. Correct entries in the app, by reversal.

## Resources on the server

The stack limits memory to about 1.1 GB in total (db 384 MB, api 384 MB, backup 256 MB, tunnel 64 MB), well inside the 2.7 GB currently free.
