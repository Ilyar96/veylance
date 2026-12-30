SELECT create_hypertable(
  'monitoring.check_results',
  'checked_at',
  chunk_time_interval => INTERVAL '1 day',
  create_default_indexes => FALSE,
  migrate_data => TRUE
);

CREATE MATERIALIZED VIEW monitoring.check_results_hourly
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
  time_bucket(INTERVAL '1 hour', checked_at) AS bucket,
  monitor_id,
  count(*) AS checks,
  count(*) FILTER (WHERE status IN ('up', 'degraded')) AS available_checks,
  avg(total_ms) AS avg_latency_ms,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95_latency_ms
FROM monitoring.check_results
GROUP BY 1, 2
WITH NO DATA;

CREATE MATERIALIZED VIEW monitoring.check_results_daily
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
  time_bucket(INTERVAL '1 day', checked_at) AS bucket,
  monitor_id,
  count(*) AS checks,
  count(*) FILTER (WHERE status IN ('up', 'degraded')) AS available_checks,
  avg(total_ms) AS avg_latency_ms,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95_latency_ms
FROM monitoring.check_results
GROUP BY 1, 2
WITH NO DATA;