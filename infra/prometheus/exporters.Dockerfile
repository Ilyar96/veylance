FROM prom/prometheus:v3.2.1 AS tools

FROM prometheuscommunity/postgres-exporter:v0.17.1 AS postgres
COPY --from=tools /bin/busybox /bin/busybox

FROM oliver006/redis_exporter:v1.67.0 AS redis
COPY --from=tools /bin/busybox /bin/busybox
