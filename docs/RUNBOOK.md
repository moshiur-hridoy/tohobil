# Runbook

> The backup sidecar (`infra/backup`) exists and is part of the stack. A stack without working backups must
> not go live; see `docs/GO-LIVE.md`.

The real server runs as a **Portainer stack**. Commands below are typed in Portainer unless a section says
otherwise: **Containers**, the container named, **Console**, **Connect** (`/bin/sh`).

| I want to | Go to |
|---|---|
| Deploy a new version | `DEPLOY-PORTAINER.md`, section 8 |
| Make dues, fines, reminders and vote closing run by themselves | "Automatic jobs" |
| Make one month's dues by hand | "A month's dues by hand" |
| Check or take a backup | "Backups" |
| Something is lost or broken | "Disaster recovery" |

## Automatic jobs

The scheduled jobs run only when `AUTO_JOBS` is `on`. In production it is **off** until you switch it on
(ASSUMPTIONS 136). While it is off: no monthly dues are made, no late fine is added by the night job (one can
still be added when the cashier confirms, rejects or reverses a payment), no reminders go out, finished votes
are not closed and counted, the nightly ledger check does not run, and nobody is told that a backup is missing.

### Switching them on (once)

1. **Before you start.** The cashier enters and confirms every payment already received. Take a backup: console of
   the `backup` container, `/opt/backup/backup.sh`.
2. **Stack lines.** Portainer, the stack, **Editor**. Add the lines that are not there yet, indented like their
   neighbours. Add only lines: replacing the whole text would remove values typed into it, such as the push keys.

   Under `migrate:` then `environment:`

   ```yaml
         AUTO_JOBS: ${AUTO_JOBS:-}
   ```

   Under `api:` then `environment:`

   ```yaml
         AUTO_JOBS: ${AUTO_JOBS:-}
         AUTO_FINES_FROM: ${AUTO_FINES_FROM:-}
   ```

3. **Set where fines start.** In the stack's **Environment variables** (below the editor) add `AUTO_FINES_FROM`
   with the first due date the night job may fine, for example `2026-12-01`. Do not add `AUTO_JOBS` yet.
   **Update the stack**. Nothing automatic happens yet.
4. **Preview.** Console of the `api` container: `node dist/cli/jobs-preview.js`. It changes nothing. Read the late
   fines (the heading must name your start date), the member status changes, the votes to be closed and the
   waiting notifications. If anything listed is not wanted, stop here.
5. **Switch on.** Add the environment variable `AUTO_JOBS` = `on` and **Update the stack**.
6. **Check.** The `api` log must show neither `Automatic jobs are OFF` nor `a job queue is missing` (the second
   means the line under `migrate` is missing). The preview now says `Automatic jobs are currently ON`.
7. **Next morning.** The System screen shows a green ledger check. The jobs do not run at the moment they are
   switched on, only at their next time. A month's dues are made on a night from the 1st up to the day before
   its due date; switched on later than that, make them by hand (below).

`SEND_NOTIFICATIONS` may stay: with the jobs on it does nothing, because the jobs send.

### What runs when (Asia/Dhaka)

| When | Job |
|---|---|
| Every minute | Send waiting notifications; close and count votes whose time is over |
| Every 15 minutes | SMS in place of a push nobody opened |
| Every hour | Tell the cashier about payments waiting too long; meeting reminders |
| 00:05 | Late fines (those of the last fine day); expected rent |
| 00:10 | This month's dues |
| 00:20 | Draft of the monthly meeting |
| 00:30 | Member status: warning, final notice, a draft suspension proposal (suspended only if a vote passes) |
| 03:00 | Ledger check |
| 04:00 | Clean-up of used codes and old request keys |
| 08:30 | Zakat notice, on the date the cashier set |
| 09:00 | Dues reminders (15th to 20th) and notices of new fines |
| 09:15 | Alert if there is no fresh backup; a Friday report when all is well |

Days, amounts and hours come from the rules, so a rule change moves them.

### Switching them off

Set `AUTO_JOBS` = `off` and **Update the stack**. Phone notifications keep going if `SEND_NOTIFICATIONS` is `on`.
A fine is never deleted: one that should not stand is waived by a vote (a fine waiver proposal).

### Going back to an older version

While the jobs are off, the database has no job queue to run them from, so setting `TAG` back is enough. If
you have switched the jobs **on**, do it in two separate updates, because version 1.14.0 and older run the jobs
whatever `AUTO_JOBS` says (ASSUMPTIONS 141):

1. Set `AUTO_JOBS=off`, keep the same `TAG`, update the stack, and wait until it is healthy. This removes the
   job queue.
2. Only then set `TAG` to the older version and update the stack again.

## A month's dues by hand

Needed only while the jobs are off, or for a month the jobs missed. Console of the `api` container, with the
month you want:

```
node dist/cli/generate-dues.js 2026-12
```

It works from the 1st of that month (a future month is refused), puts money paid in advance onto the new dues, and
running it twice makes nothing twice.

## Phone notifications only (without the other jobs)

The jobs also send the notifications, so while they are off nothing reaches a phone. To send them without
switching on dues, fines, reminders or vote closing (ASSUMPTIONS 147):

1. Console of the `api` container: `node dist/cli/jobs-preview.js`. "Waiting notifications" shows how many go
   out at once (anything older than 48 hours is not sent; it stays readable in the app). Between 21:00 and 08:00
   ordinary ones wait until 08:00; only backup and ledger failure alerts and meeting reminders go at night.
2. Portainer, the stack, **Editor**: under `api:` then `environment:` make sure this line is there, indented like
   its neighbours. Add only this line; do not replace the stack text.

   ```yaml
         SEND_NOTIFICATIONS: ${SEND_NOTIFICATIONS:-}
   ```

3. In the stack's **Environment variables** add `SEND_NOTIFICATIONS` = `on`, then **Update the stack**.
4. The `api` log says `Sending notifications is ON`. Between 08:00 and 21:00, send a notice from the app to a
   phone that has notifications turned on and check that it arrives within about a minute.

To stop, set it to `off` and update the stack. Waiting SMS rows are processed too: with `SMS_PROVIDER=console`
they are only written to the log (no member receives an SMS), with a real gateway they are sent and cost money.
This switch makes no job queue, so going back to an older version needs no extra step.

## Monitoring

- Point an external uptime monitor (UptimeRobot, Healthchecks.io, ...) at `GET https://<domain>/api/v1/health`. It returns **503** when the database is unreachable, so a plain HTTP check is enough. It is exempt from rate limiting.
- Container healthchecks run `node dist/healthcheck.js` every 30 s.
- `/system/status` (cashier and auditor, the "System" screen) shows the last backup, the weekly restore test, the daily ledger check, the job queue and free disk space. A failed backup or restore test also sends a push and an SMS to the cashier and auditor.

## Ledger verification

`pnpm verify-ledger` recomputes the hash chain and exits 1 with the first broken `seq`. The daily `verify-ledger` job (03:00) does the same, shows the result on the System screen and SMSes the cashier and auditor on failure. The System screen also has a "Check now" button. A failure means someone bypassed the triggers or the data was altered: stop, do not "fix" rows, restore from the last good backup and investigate.

## Backups

What runs by itself (the `backup` container, times in Asia/Dhaka):

- **02:00 every night:** a database dump, encrypted with `age` for three people (cashier, auditor and an automation key), stored on the `backups` volume and, if `RCLONE_REMOTE` is set, copied off-site. The uploaded files are backed up incrementally and encrypted (restic). Old dumps are thinned: everything for 30 days, then only the first backup of each month and the last of each year.
- **Sunday 03:30:** the restore test. It decrypts the newest backup with the automation key, restores it into a throwaway database, re-checks the whole ledger hash chain and compares every account balance and row count with what the system held when the backup was taken. The result is on the System screen. If it fails, the cashier and auditor get a push and an SMS. Any error while restoring fails the test, and the screen shows the first one.

The `backup` image is built from the same Postgres image as the database, so its tools are never older than the server (`docs/ASSUMPTIONS.md` 142).

Check the System screen at least once a week. Green on both the backup and the restore test is what "safe" means.

### One-time setup: the three keys

Make three keys on any computer (never on the server's only disk):

```
docker run --rm --entrypoint age-keygen barakah-backup:$TAG > cashier.key
docker run --rm --entrypoint age-keygen barakah-backup:$TAG > auditor.key
docker run --rm --entrypoint age-keygen barakah-backup:$TAG > automation.key
```

Each file holds a line `# public key: age1...` and a secret line starting `AGE-SECRET-KEY`.

- Put the three **public** keys (the `age1...` text), separated by commas, in `.env` as `BACKUP_AGE_RECIPIENTS`.
- Give `cashier.key` to the cashier and `auditor.key` to the auditor (they alone can open a backup). Keep a sealed paper copy of each with the auditor.
- Put `automation.key` on the server, set `AUTOMATION_KEY_FILE` to its path, and make it readable only by root.
- Set `RESTIC_PASSWORD` (a long random passphrase) and put a copy in the recovery kit.

### Doing a backup or restore test by hand

Console of the `backup` container:

```
/opt/backup/backup.sh
/opt/backup/restore-test.sh
```

The restore test uses a throwaway database and leaves the real one alone. It ends with `restore test ok` and the
number of ledger rows checked, and the System screen shows the same result.

### Opening a backup (for example to recover)

Restore with the same Postgres release as the server that made the backup, or a newer one: use the newest
`postgres:16` image (the stack's `db` image of a recent release). An older minor release can refuse parts of the
dump (`unrecognized parameter "pg_attver"` is one such case).

```
age -d -i cashier.key barakah-YYYYMMDD-HHMMSS.dump.age > barakah.dump
pg_restore --no-owner -d barakah barakah.dump
```

### Every month

Copy the newest encrypted backup (`*.dump.age`) to the external drive held by the auditor, then press "Confirm offline copy" on the System screen. The screen shows when this was last confirmed.

## Month end and year end (the cashier and auditor)

1. After the last day of a month: the cashier counts what is really in cash, bank, bKash and Nagad and enters it on **Reconcile**. The books' figure is computed by the system. A difference needs a note and the auditor is told.
2. The auditor approves the count, then locks the month. No entry can be dated in a locked month afterwards. An open objection in the month blocks the lock until it is resolved.
3. When all twelve months are locked: the cashier requests the annual audit, the auditor signs it, then the cashier creates the year's archive. The archive (statements, CSV files, the constitution in force, the documents, a fingerprint list) is written once to the `archives` volume, is included in the backups, and can be downloaded as a ZIP. It is never overwritten.

## Disaster recovery (RPO 24 h, RTO 4 h)

See `RECOVERY-KIT.md` for where credentials are.

> These steps use the command line with `infra/docker-compose.yml` and **have not been rehearsed on the Portainer
> server**. Rehearse them on a spare machine before they are needed.

1. Provision a new host with Docker.
2. Get this repository onto it (it holds the compose file and the database set-up).
3. Place `.env` and keys from the recovery kit. Set `TAG` to the release that was running.
4. `cd infra && docker compose --env-file ../.env up -d db`
5. Restore the latest backup (`age -d -i <your key> ...dump.age > barakah.dump`, then `pg_restore --no-owner -d barakah barakah.dump` as the `barakah_migrator` role). Restore the files with `restic restore latest --target /` from the file repository.
6. `docker compose --env-file ../.env up -d`
7. Restart the tunnel.
8. Verify with the System screen's ledger check and the balances page.

## Operational notes

- Production values must not be placeholders; the API refuses to start otherwise (`apps/api/src/lib/env.ts`).
- The database roles are made only on a _new_ data directory (`infra/initdb/10-roles.sh`): changing their
  passwords later needs `ALTER ROLE`.
- The `backups` volume must be bind-mounted from a different disk or path than `pgdata`.
- Pin `cloudflared` to a tested tag before go-live.
- Seeding is for local development only; `pnpm seed` refuses non-local databases.
