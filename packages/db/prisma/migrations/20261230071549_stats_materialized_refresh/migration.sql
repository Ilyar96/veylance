SELECT remove_continuous_aggregate_policy('monitoring.check_results_hourly_distribution');

SELECT add_continuous_aggregate_policy(
  'monitoring.check_results_hourly_distribution',
  start_offset => INTERVAL '28 days',
  end_offset => INTERVAL '-1 hour',
  schedule_interval => INTERVAL '15 minutes'
);

ALTER MATERIALIZED VIEW monitoring.check_results_hourly_distribution
  SET (timescaledb.materialized_only = true);