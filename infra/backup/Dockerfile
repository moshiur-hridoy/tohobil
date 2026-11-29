# The backup and restore-test sidecar (spec 12): postgres + age + restic + rclone + cron.
# Build off the server:  docker buildx build -f infra/backup/Dockerfile -t barakah-backup:$TAG infra/backup
# The same base image as the database (infra/Dockerfile.db), so pg_dump and the restore test's throwaway
# server are never older than the server whose data they copy: a newer minor release can put things in a dump
# that an older one cannot restore (docs/ASSUMPTIONS.md 142). Change the two files together.
FROM postgres:16-alpine

RUN apk add --no-cache bash curl jq tzdata su-exec age restic rclone \
 && cp /usr/share/zoneinfo/Asia/Dhaka /etc/localtime \
 && echo "Asia/Dhaka" > /etc/timezone \
 && mkdir -p /opt/backup /backups /data/status

ENV TZ=Asia/Dhaka
COPY lib.sh backup.sh restore-test.sh entrypoint.sh /opt/backup/
RUN chmod +x /opt/backup/*.sh

# The base image asks to be stopped with SIGINT, which suits a database server; this container runs cron.
STOPSIGNAL SIGTERM
# Runs as root because cron needs it; the restore test drops to the `postgres` user for its throwaway server.
ENTRYPOINT ["/opt/backup/entrypoint.sh"]
