-- Adds server-issued admin sessions. Safe to run more than once.
CREATE TABLE IF NOT EXISTS admin_sessions(token TEXT PRIMARY KEY, created TEXT);
