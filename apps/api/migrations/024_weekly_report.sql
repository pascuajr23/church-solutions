-- Production impact: none until used. A satellite can have its analytics report emailed to its pastors every Monday.
-- sent_on is the Manila date it last went, so a restart or a second server never sends it twice.
ALTER TABLE branches
  ADD COLUMN weekly_report boolean NOT NULL DEFAULT false,
  ADD COLUMN weekly_report_sent_on date;
