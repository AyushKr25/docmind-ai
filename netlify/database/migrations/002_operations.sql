-- Serialize reservations across all function instances, including parallel uploads.
CREATE FUNCTION reserve_request(day_key text,month_key text,daily_cap integer,month_cap integer)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(50001);
 IF EXISTS (SELECT 1 FROM usage_counts WHERE (period=day_key AND used>=daily_cap)
    OR (period=month_key AND used>=month_cap)) THEN
   RETURN false;
 END IF;
 INSERT INTO usage_counts VALUES(day_key,1),(month_key,1)
 ON CONFLICT(period) DO UPDATE SET used=usage_counts.used+1;
 RETURN true;
END $$;

CREATE FUNCTION save_document(uid uuid,did uuid,filename text,bytes integer,content jsonb,parts jsonb,cap integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(uid::text));
 IF (SELECT count(*) FROM documents WHERE owner=uid)>=cap THEN RAISE EXCEPTION 'Document limit reached'; END IF;
 INSERT INTO documents(id,owner,name,size,pages) VALUES(did,uid,filename,bytes,content);
 INSERT INTO passages(document,page,body,embedding)
 SELECT did,(item->>'page')::integer,item->>'text',(item->>'embedding')::vector FROM jsonb_array_elements(parts) item;
END $$;

CREATE FUNCTION save_chat(uid uuid,cid uuid,content jsonb,files uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(uid::text));
 PERFORM id FROM documents WHERE owner=uid AND id=ANY(files) FOR KEY SHARE;
 IF (SELECT count(*) FROM documents WHERE owner=uid AND id=ANY(files))<>cardinality(files)
 THEN RAISE EXCEPTION 'Document unavailable'; END IF;
 INSERT INTO chats(owner,id,turns,scope) VALUES(uid,cid,content,files)
 ON CONFLICT(owner,id) DO UPDATE SET turns=excluded.turns,scope=excluded.scope,updated=now();
 DELETE FROM chats WHERE owner=uid AND id IN (SELECT id FROM chats WHERE owner=uid ORDER BY updated DESC OFFSET 20);
END $$;
