local now = redis.call('TIME')
-- BullMQ uses the lower 12 score bits to order jobs within a millisecond.
local cutoff = string.format('%.0f', (tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)) * 4096 - 1)
local prefix = 'veylance:checks:'
local backlog = redis.call('LLEN', prefix .. 'wait')
  + redis.call('LLEN', prefix .. 'paused')
  + redis.call('ZCARD', prefix .. 'prioritized')
  + redis.call('ZCOUNT', prefix .. 'delayed', '-inf', cutoff)

return { 'checks_backlog', tostring(backlog) }
