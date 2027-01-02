-- Two records staff checked and found to be different people, so the data quality page stops pairing them.
-- Production impact: one new table, empty until used.
CREATE TABLE attendee_not_duplicates (
  first_id uuid NOT NULL REFERENCES attendees ON DELETE CASCADE,
  second_id uuid NOT NULL REFERENCES attendees ON DELETE CASCADE,
  decided_by uuid REFERENCES users ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (first_id, second_id),
  CHECK (first_id < second_id)
);
GRANT SELECT, INSERT, DELETE ON attendee_not_duplicates TO church_app;

-- How complete each place's records were, one row a week, for the trend on the data quality page.
CREATE TABLE data_quality_weeks (
  branch_id uuid NOT NULL REFERENCES branches ON DELETE CASCADE,
  week date NOT NULL,
  people int NOT NULL,
  complete int NOT NULL,
  gaps jsonb NOT NULL,
  PRIMARY KEY (branch_id, week)
);
GRANT SELECT, INSERT, UPDATE ON data_quality_weeks TO church_app;
