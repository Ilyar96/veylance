SELECT add_retention_policy(
  'monitoring.check_results_hourly_distribution',
  drop_after => INTERVAL '31 days'
);