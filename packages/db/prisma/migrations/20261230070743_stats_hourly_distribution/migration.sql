CREATE MATERIALIZED VIEW monitoring.check_results_hourly_distribution
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
  time_bucket(INTERVAL '1 hour', checked_at) AS bucket,
  monitor_id,
  count(*) AS checks,
  count(*) FILTER (WHERE status IN ('up', 'degraded')) AS available_checks,
  avg(total_ms) AS avg_latency_ms,
  array_agg(total_ms) AS latency_values
FROM monitoring.check_results
GROUP BY 1, 2
WITH NO DATA;