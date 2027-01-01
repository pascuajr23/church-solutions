-- People may check themselves in with their own phone by scanning the QR code shown at the door.
ALTER TABLE events ADD COLUMN phone_checkin boolean NOT NULL DEFAULT false;
