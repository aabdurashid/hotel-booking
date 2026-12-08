-- The hotel booking app's tables.
-- Each module owns its own data.

-- P09 Step 7: the overlap rule, enforced by PostgreSQL itself.
-- btree_gist lets a GiST index hold plain equality (room WITH =) next to a range test
-- (daterange WITH &&). Without it PostgreSQL refuses the constraint: gist has no
-- equality operator class for text on its own.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE rooms (
    number text PRIMARY KEY,
    type   text NOT NULL
);

CREATE TABLE reservations (
    id          text PRIMARY KEY,
    guest_name  text NOT NULL,
    guest_email text NOT NULL,
    room        text NOT NULL,
    check_in    date NOT NULL,
    check_out   date NOT NULL,
    status      text NOT NULL CHECK (status IN ('Confirmed', 'Cancelled')),
    CHECK (check_out > check_in),

    CONSTRAINT reservations_no_overlap EXCLUDE USING gist (
        room WITH =,
        daterange(check_in, check_out, '[)') WITH &&
    ) WHERE (status = 'Confirmed')
);

-- P09 Step 1: reservation ids come from here, not from counting the rows.
-- nextval never returns the same number twice, even to two transactions running at the same moment.
CREATE SEQUENCE reservation_ids START 101;

INSERT INTO rooms (number, type)
VALUES ('R7', 'Standard'), ('R8', 'Deluxe');

-- P11 Step 2: one row per booking attempt a client has claimed.
-- key is the PRIMARY KEY, so a second request carrying it collides here rather than booking again.
CREATE TABLE idempotency_keys (
    key            text PRIMARY KEY,
    request_hash   text NOT NULL,
    reservation_id text,                -- R101, R102 ... filled in once the booking is made
    created_at     timestamptz NOT NULL DEFAULT now()
);

-- P12 Step 1: the replica's place in the primary's memory. The primary keeps every change the
-- replica has not received yet, so a replica that was stopped for a while can catch up again.
SELECT pg_create_physical_replication_slot('replica');

-- P12b Step 1: the coordinator's log. One row per booking that changed both databases, written in its
-- own transaction before either database is told to finish. "commit" means: finish both.
-- No row means nobody was ever told to commit, so undoing both is safe.
CREATE TABLE decisions (
    reservation_id text        PRIMARY KEY,
    decision       text        NOT NULL CHECK (decision IN ('commit', 'abort')),
    decided_at     timestamptz NOT NULL DEFAULT now()
);

-- P12c Step 2: the outbox. "Somebody must be told" is a row in the booking's own transaction, so it
-- commits or rolls back with the booking. The relay publishes it to the broker, then marks it sent.
CREATE TABLE outbox (
    id             bigint      GENERATED ALWAYS AS IDENTITY (START WITH 9001) PRIMARY KEY,
    event          text        NOT NULL,
    reservation_id text        NOT NULL,
    payload        jsonb       NOT NULL,
    sent           boolean     NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (reservation_id, event)
);

-- Every note the email service has acted on: a note handed over twice is emailed once.
CREATE TABLE emails (
    note_id        bigint      PRIMARY KEY,
    reservation_id text        NOT NULL,
    sent_at        timestamptz NOT NULL DEFAULT now()
);
