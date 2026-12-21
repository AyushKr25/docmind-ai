CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE accounts (
 id uuid PRIMARY KEY, username text NOT NULL UNIQUE, salt text NOT NULL, digest text NOT NULL
);
CREATE TABLE sessions (
 token text PRIMARY KEY, owner uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 expires timestamptz NOT NULL DEFAULT (now() + interval '7 days')
);
CREATE TABLE documents (
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 name text NOT NULL, size integer NOT NULL, pages jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_owner ON documents(owner);
CREATE TABLE passages (
 document uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
 page integer NOT NULL, body text NOT NULL, embedding vector(1536) NOT NULL
);
CREATE INDEX passages_document ON passages(document);
CREATE TABLE chats (
 owner uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id uuid NOT NULL, turns jsonb NOT NULL,
 scope uuid[] NOT NULL, updated timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner,id)
);
CREATE TABLE usage_counts (
 period text PRIMARY KEY, used int NOT NULL
);
