-- Scheduled dispatch outbox (additive). Keyed by execution ID so a send can be
-- retried without creating a second execution. Pending rows are drained by the
-- Worker tick; sent/failed/expired rows are terminal for outbox purposes.
CREATE TABLE IF NOT EXISTS dispatch_outbox (
  execution_id TEXT PRIMARY KEY,
  scheduler_id TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'expired')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (execution_id) REFERENCES scheduler_executions(id),
  FOREIGN KEY (scheduler_id) REFERENCES schedulers(id)
);

CREATE INDEX IF NOT EXISTS idx_dispatch_outbox_pending
  ON dispatch_outbox(status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dispatch_outbox_scheduler
  ON dispatch_outbox(scheduler_id, scheduled_for DESC);
