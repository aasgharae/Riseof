CREATE OR REPLACE FUNCTION mark_direct_messages_read(p_reader uuid,p_sender uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_count integer;
BEGIN
 IF p_reader=p_sender THEN RAISE EXCEPTION 'invalid_reader_sender'; END IF;
 UPDATE direct_messages SET read_at=now()
 WHERE recipient_id=p_reader AND sender_id=p_sender AND read_at IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END $$;
CREATE INDEX direct_conversations_low_recent ON direct_conversations(account_low,updated_at DESC);
CREATE INDEX direct_conversations_high_recent ON direct_conversations(account_high,updated_at DESC);
