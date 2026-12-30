CALL refresh_continuous_aggregate(
  'monitoring.check_results_hourly_distribution',
  time_bucket(INTERVAL '1 hour', now()),
  time_bucket(INTERVAL '1 hour', now()) + INTERVAL '1 hour'
);