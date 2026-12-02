-- Signing in with a code sent by email (Milestone 2, step 7).
--
-- What is kept, and for how long: a code lasts ten minutes, and its row is
-- swept away about an hour after that. Neither the email address nor the code
-- is stored in a form that can be read back: the address is the same keyed
-- scramble used for sign-in identities, and the code is a keyed scramble tied
-- to this one request.

-- One code sent to one address.
CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,            -- random; known only to the browser that asked for the code
  fingerprint TEXT NOT NULL,      -- keyed scramble of the address, as in `identities`
  code_hash TEXT NOT NULL,        -- keyed scramble of the code; the code itself is never stored
  -- 'sending': made, but the email has not been confirmed as sent, so the code does not work yet
  -- 'active':  the email went out; this is the code to use
  -- 'retired': a newer code replaced it
  -- 'used':    it signed someone in
  state TEXT NOT NULL,
  wrong INTEGER NOT NULL DEFAULT 0,   -- wrong codes tried against it; five retires it
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX email_challenges_fingerprint ON email_challenges(fingerprint, created_at);
CREATE INDEX email_challenges_expiry ON email_challenges(expires_at);

-- One try at a code. The browser names each try, so that asking again after a
-- lost connection gets the same answer and is counted once.
CREATE TABLE email_attempts (
  challenge_id TEXT NOT NULL REFERENCES email_challenges(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL,       -- chosen by the browser, reused when it retries
  run TEXT NOT NULL,              -- which request recorded this try
  outcome TEXT NOT NULL,          -- accepted | incorrect | expired | locked
  session_hash TEXT,              -- for an accepted try: the session it led to (a scramble, as in `sessions`)
  created_at INTEGER NOT NULL,
  PRIMARY KEY (challenge_id, attempt_id)
);
