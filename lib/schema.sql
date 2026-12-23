PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=1500;
CREATE TABLE IF NOT EXISTS runtime(id INTEGER PRIMARY KEY,session TEXT,scene TEXT,scenario TEXT,clock INTEGER,revision INTEGER);
CREATE TABLE IF NOT EXISTS flights(
 flight_no TEXT PRIMARY KEY, tail TEXT,origin TEXT,destination TEXT,air_state TEXT,ground_state TEXT,
 air_time INTEGER,ground_time INTEGER,air_ver INTEGER,ground_ver INTEGER,signed_ver INTEGER,ack_ver INTEGER,progress REAL
);
CREATE TABLE IF NOT EXISTS devices(device_id TEXT PRIMARY KEY,tail TEXT,online INTEGER,app_version TEXT);
CREATE TABLE IF NOT EXISTS services(host TEXT PRIMARY KEY,service TEXT,state TEXT,disk_pct INTEGER,
 active TEXT,pending TEXT,validated INTEGER,restarted INTEGER);
CREATE TABLE IF NOT EXISTS messages(
 seq INTEGER PRIMARY KEY, id TEXT UNIQUE, flight_no TEXT REFERENCES flights(flight_no),direction TEXT,kind TEXT,body TEXT,
 version INTEGER,ref TEXT,created_at INTEGER,updated_at INTEGER,node TEXT,status TEXT,source TEXT,position REAL
);
CREATE INDEX IF NOT EXISTS message_flight ON messages(flight_no,seq);
CREATE TABLE IF NOT EXISTS queue(
 message_id TEXT PRIMARY KEY REFERENCES messages(id), node TEXT, attempts INTEGER,last_error TEXT,state TEXT,hop INTEGER
);
CREATE TABLE IF NOT EXISTS receipts(message_id TEXT PRIMARY KEY,ref TEXT,flight_no TEXT,version INTEGER,received_at INTEGER);
CREATE TABLE IF NOT EXISTS flight_events(message_id TEXT PRIMARY KEY,flight_no TEXT,event TEXT,event_time INTEGER,received_at INTEGER);
CREATE TABLE IF NOT EXISTS event_log(id INTEGER PRIMARY KEY,ts INTEGER,host TEXT,service TEXT,level TEXT,message_id TEXT,flight_no TEXT,detail TEXT);
CREATE INDEX IF NOT EXISTS log_host ON event_log(host,id);
CREATE INDEX IF NOT EXISTS log_time ON event_log(host,ts,id);
CREATE INDEX IF NOT EXISTS log_msg ON event_log(message_id);
CREATE TABLE IF NOT EXISTS work_orders(
 id TEXT PRIMARY KEY,flight_no TEXT,title TEXT,description TEXT,severity TEXT,created_at INTEGER,status TEXT,ref TEXT,
 notes TEXT,closed_at INTEGER,hints INTEGER DEFAULT 0,log_read INTEGER DEFAULT 0,db_read INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,ts INTEGER,host TEXT,action TEXT,detail TEXT);
CREATE TABLE IF NOT EXISTS archives(id INTEGER PRIMARY KEY,session TEXT,scene TEXT,finished INTEGER,records TEXT,steps TEXT);
-- Exercise bookkeeping is not part of the SQL analyst's read-only dataset.
CREATE TABLE IF NOT EXISTS investigation(
 id INTEGER PRIMARY KEY CHECK(id=1), scope TEXT NOT NULL DEFAULT '', plan TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS evidence(
 message_id TEXT PRIMARY KEY, host TEXT NOT NULL, log_seen INTEGER DEFAULT 0, sql_seen INTEGER DEFAULT 0
);
-- The UI needs stable keys to select versions and pair signed receipts. These
-- are independent of the reference the operator has to find in the logs.
CREATE TABLE IF NOT EXISTS ui_keys(
 message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
 handle TEXT NOT NULL UNIQUE
);
CREATE TRIGGER IF NOT EXISTS ui_key_created AFTER INSERT ON messages
 BEGIN
 INSERT INTO ui_keys(message_id,handle) VALUES(NEW.id,lower(hex(randomblob(16))));
 END;
INSERT INTO ui_keys(message_id,handle)
 SELECT id,lower(hex(randomblob(16))) FROM messages WHERE id NOT IN (SELECT message_id FROM ui_keys);
