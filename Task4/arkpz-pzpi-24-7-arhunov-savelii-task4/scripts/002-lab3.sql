ALTER TABLE users ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN consent boolean NOT NULL DEFAULT true;
ALTER TABLE devices ADD COLUMN "carePlace" varchar(100) NOT NULL DEFAULT 'default';
CREATE TABLE lab_settings (id integer PRIMARY KEY CHECK (id = 1), "summaryDays" integer NOT NULL CHECK ("summaryDays" BETWEEN 1 AND 365));
INSERT INTO lab_settings (id, "summaryDays") VALUES (1, 30);
ALTER TABLE visit_tasks ADD COLUMN revision integer NOT NULL DEFAULT 1;
CREATE TABLE visit_submissions ("visitId" uuid NOT NULL REFERENCES visits(id), "submissionId" uuid NOT NULL, revision integer NOT NULL, payload jsonb NOT NULL, "clientSubmittedAt" timestamptz, "submittedAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY ("visitId", "submissionId"), UNIQUE ("visitId", revision));
INSERT INTO visit_submissions ("visitId", "submissionId", revision, payload)
SELECT v.id, uuid_generate_v4(), 1, jsonb_agg(jsonb_build_object('title', t.title, 'done', t.done) ORDER BY t.id)
FROM visits v JOIN visit_tasks t ON t."visitId" = v.id GROUP BY v.id;
CREATE TABLE notifications (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "requestId" uuid NOT NULL REFERENCES help_requests(id), "userId" uuid NOT NULL REFERENCES users(id), "createdAt" timestamptz NOT NULL DEFAULT now(), UNIQUE ("requestId", "userId"));
