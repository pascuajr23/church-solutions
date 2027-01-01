-- Production impact: adds church-wide life stages, each with an optional logo, and links ministries and events to them.
-- Ministries and events named after a life stage (the NXTGEN ministry, "B1G Services") take it now; staff can change it.
-- Also a short notice an event can show to everyone, services included.
CREATE TABLE life_stages (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  position int NOT NULL,
  logo bytea,
  logo_type text,
  logo_updated_at timestamptz
);
CREATE UNIQUE INDEX one_life_stage_name ON life_stages (lower(name));
INSERT INTO life_stages (id, name, position)
  SELECT gen_random_uuid(), n, p FROM unnest(ARRAY['NXTGEN', 'Elevate', 'B1G', 'Across', 'Movement', 'Women 2 Women', 'Ignite']) WITH ORDINALITY x(n, p);
GRANT SELECT, INSERT, UPDATE, DELETE ON life_stages TO church_app;

ALTER TABLE ministries ADD COLUMN life_stage_id uuid REFERENCES life_stages ON DELETE SET NULL;
UPDATE ministries m SET life_stage_id = l.id FROM life_stages l WHERE lower(l.name) = lower(m.name);

ALTER TABLE events ADD COLUMN life_stage_id uuid REFERENCES life_stages ON DELETE SET NULL;
UPDATE events e SET life_stage_id = (
  SELECT l.id FROM life_stages l WHERE e.name ~* ('\m' || l.name || '\M') ORDER BY l.position LIMIT 1);
CREATE INDEX ON events (life_stage_id);

ALTER TABLE events ADD COLUMN notice text CHECK (length(notice) <= 500), ADD COLUMN notice_at timestamptz;

-- New satellites get their ministries from here, so they are linked too.
CREATE OR REPLACE FUNCTION add_default_ministries(satellite uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  item record;
  made uuid;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('NXTGEN', ARRAY['Kids teacher', 'Kids assistant']),
    ('Elevate', ARRAY['Elevate host', 'Elevate facilitator']),
    ('B1G', ARRAY['B1G host', 'B1G facilitator']),
    ('Ushers', ARRAY['Usher', 'Greeter']),
    ('Registration', ARRAY['Registration', 'Check-in']),
    ('Music', ARRAY['Vocals', 'Acoustic guitar', 'Electric guitar', 'Bass', 'Drums', 'Keyboard']),
    ('Live production', ARRAY['Sound', 'Lights', 'Camera', 'Slides'])) d(name, roles)
  LOOP
    INSERT INTO ministries (id, name, branch_id) VALUES (gen_random_uuid(), item.name, satellite) ON CONFLICT DO NOTHING RETURNING id INTO made;
    IF made IS NOT NULL THEN
      INSERT INTO ministry_roles (ministry_id, name, position, branch_id)
        SELECT made, r, n, satellite FROM unnest(item.roles) WITH ORDINALITY x(r, n) ON CONFLICT DO NOTHING;
      IF NOT EXISTS (SELECT 1 FROM ministry_roles WHERE ministry_id = made) THEN DELETE FROM ministries WHERE id = made; END IF;
    END IF;
  END LOOP;
  -- A new satellite's NXTGEN, Elevate and B1G take their life stage, and its logo.
  UPDATE ministries m SET life_stage_id = l.id FROM life_stages l
  WHERE m.branch_id = satellite AND m.life_stage_id IS NULL AND lower(l.name) = lower(m.name);
END $$;
