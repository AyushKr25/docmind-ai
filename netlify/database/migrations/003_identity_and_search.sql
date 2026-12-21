-- An Identity subject cannot collide with a username or attach to an existing
-- password account by matching email. Existing accounts keep their sessions.
ALTER TABLE accounts ADD COLUMN identity_subject text UNIQUE;
ALTER TABLE accounts ADD COLUMN display_name text;
-- Legacy documents will get an offline index on first use.
ALTER TABLE documents ADD COLUMN local_index boolean NOT NULL DEFAULT false;
-- New inserts are already indexed by the app. Existing rows retain false.
ALTER TABLE documents ALTER COLUMN local_index SET DEFAULT true;

CREATE FUNCTION index_terms(uid uuid,did uuid,parts jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM documents WHERE id=did AND owner=uid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable'; END IF;
 DELETE FROM passages WHERE document=did;
 INSERT INTO passages(document,page,body,embedding)
 SELECT did,(item->>'page')::integer,item->>'text',(item->>'embedding')::vector FROM jsonb_array_elements(parts) item;
 UPDATE documents SET local_index=true WHERE id=did AND owner=uid;
END $$;
