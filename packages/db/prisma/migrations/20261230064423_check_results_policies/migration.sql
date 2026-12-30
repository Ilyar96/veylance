SELECT add_continuous_aggregate_policy(
  'monitoring.check_results_hourly',
  start_offset => INTERVAL '28 days',
  end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '15 minutes'
);

SELECT add_continuous_aggregate_policy(
  'monitoring.check_results_daily',
  start_offset => INTERVAL '28 days',
  end_offset => INTERVAL '1 day',
  schedule_interval => INTERVAL '1 hour'
);

ALTER TABLE monitoring.check_results SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'monitor_id',
  timescaledb.compress_orderby = 'checked_at DESC'
);

SELECT add_compression_policy(
  'monitoring.check_results',
  compress_after => INTERVAL '7 days'
);

SELECT add_retention_policy(
  'monitoring.check_results',
  drop_after => INTERVAL '30 days'
);