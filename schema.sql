-- FocusFlow AI 資料庫結構。新資料庫直接建立，既有資料庫先由 migrate.mjs 補欄位再套用本檔。
PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;

-- 帳號與工作階段 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS spaces (
 id TEXT PRIMARY KEY, active INTEGER DEFAULT 1, touched INTEGER DEFAULT (unixepoch()),
 -- 每日與每月提問上限，0 代表不限。monthly 為每位學生，monthly_total 為全站合計
 daily INTEGER DEFAULT 20, monthly INTEGER DEFAULT 300, monthly_total INTEGER DEFAULT 5000
);
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT REFERENCES spaces ON DELETE CASCADE,
 name TEXT NOT NULL, email TEXT COLLATE NOCASE, role TEXT, enabled INTEGER DEFAULT 1,
 password TEXT, quota INTEGER, created INTEGER,
 -- register 自行註冊，roster 名單匯入，demo 快速切換身分，sample 示範同學
 origin TEXT DEFAULT 'roster',
 avatar BLOB, avatar_type TEXT,
 UNIQUE(space,email)
);
CREATE INDEX IF NOT EXISTS user_email ON users(email);
-- home 是瀏覽器自己的示範教室，user 可以是其他教室的註冊帳號
CREATE TABLE IF NOT EXISTS sessions (
 token TEXT PRIMARY KEY, home TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE,
 user INTEGER REFERENCES users ON DELETE SET NULL, created INTEGER DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS login_failures (
 account TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS failure_account ON login_failures(account,created);
CREATE TABLE IF NOT EXISTS resets (
 user INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 code TEXT NOT NULL, created INTEGER DEFAULT (unixepoch()), tries INTEGER DEFAULT 0
);

-- 課程、影片與字幕 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS courses (
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner INTEGER REFERENCES users ON DELETE CASCADE,
 title TEXT, description TEXT, status TEXT, created INTEGER
);
CREATE TABLE IF NOT EXISTS enrollments (
 course INTEGER REFERENCES courses ON DELETE CASCADE, student INTEGER REFERENCES users ON DELETE CASCADE,
 PRIMARY KEY(course, student)
);
CREATE TABLE IF NOT EXISTS invitations (
 course INTEGER PRIMARY KEY REFERENCES courses ON DELETE CASCADE,
 token TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS videos (
 id INTEGER PRIMARY KEY AUTOINCREMENT, course INTEGER REFERENCES courses ON DELETE CASCADE,
 title TEXT, src TEXT, duration REAL, created INTEGER, UNIQUE(course, src)
);
-- 影片掛載到其他課程，解除掛載不影響影片本身
CREATE TABLE IF NOT EXISTS mounts (
 course INTEGER REFERENCES courses ON DELETE CASCADE, video INTEGER REFERENCES videos ON DELETE CASCADE,
 PRIMARY KEY(course, video)
);
CREATE VIEW IF NOT EXISTS course_videos AS
 SELECT course, id AS video, 0 AS mounted FROM videos
 UNION ALL SELECT course, video, 1 FROM mounts;
CREATE TABLE IF NOT EXISTS segments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, video INTEGER REFERENCES videos ON DELETE CASCADE,
 title TEXT, text TEXT, tags TEXT, start REAL, end REAL, CHECK(end>start AND start>=0)
);
CREATE INDEX IF NOT EXISTS timeline ON segments(video,start);
CREATE TABLE IF NOT EXISTS progress (
 student INTEGER REFERENCES users ON DELETE CASCADE, video INTEGER REFERENCES videos ON DELETE CASCADE,
 position REAL, done INTEGER, saved INTEGER DEFAULT 0, updated INTEGER, PRIMARY KEY(student,video)
);

-- 上傳與處理 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS jobs (
 video INTEGER PRIMARY KEY REFERENCES videos ON DELETE CASCADE,
 state TEXT NOT NULL, percent INTEGER DEFAULT 0, error TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS uploads (
 token TEXT PRIMARY KEY, course INTEGER REFERENCES courses ON DELETE CASCADE,
 size INTEGER, received INTEGER DEFAULT 0, created INTEGER DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS batches (
 id INTEGER PRIMARY KEY AUTOINCREMENT, course INTEGER REFERENCES courses ON DELETE CASCADE,
 actor INTEGER REFERENCES users ON DELETE SET NULL, created INTEGER DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS batch_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT, batch INTEGER NOT NULL REFERENCES batches ON DELETE CASCADE,
 title TEXT, video INTEGER REFERENCES videos ON DELETE SET NULL,
 state TEXT DEFAULT '上傳中', error TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS retired_media (token TEXT PRIMARY KEY);

-- 問答 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS questions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, student INTEGER REFERENCES users ON DELETE CASCADE,
 course INTEGER REFERENCES courses ON DELETE CASCADE, thread TEXT, question TEXT, answer TEXT, citations TEXT,
 created INTEGER DEFAULT (unixepoch()), state TEXT DEFAULT 'answered', cached INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS history ON questions(student,course,thread);
CREATE INDEX IF NOT EXISTS course_questions ON questions(course,created);
CREATE TABLE IF NOT EXISTS faqs (
 course INTEGER REFERENCES courses ON DELETE CASCADE, question TEXT, citations TEXT,
 hits INTEGER DEFAULT 0, PRIMARY KEY(course,question)
);
CREATE TABLE IF NOT EXISTS line_accounts (
 student INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 code TEXT, expires INTEGER, bound INTEGER DEFAULT 0,
 course INTEGER REFERENCES courses ON DELETE SET NULL, thread TEXT
);

-- 短影音：選題 → 固定證據 → 腳本版本 → 成品 → 審核 ---------------------------------
CREATE TABLE IF NOT EXISTS scripts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, course INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
 author INTEGER REFERENCES users ON DELETE SET NULL, topic TEXT NOT NULL, source_key TEXT NOT NULL,
 evidence TEXT NOT NULL, status TEXT NOT NULL DEFAULT '待生成'
  CHECK(status IN ('待生成','已生成','已核准','已放棄')),
 metaphor TEXT DEFAULT '', created INTEGER DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX IF NOT EXISTS open_topic ON scripts(course,source_key) WHERE status!='已放棄';
CREATE TABLE IF NOT EXISTS script_versions (
 script INTEGER NOT NULL REFERENCES scripts ON DELETE CASCADE, version INTEGER NOT NULL,
 content TEXT NOT NULL, feedback TEXT DEFAULT '', note TEXT DEFAULT '',
 created INTEGER DEFAULT (unixepoch()), PRIMARY KEY(script,version)
);
CREATE TRIGGER IF NOT EXISTS freeze_evidence BEFORE UPDATE OF evidence ON scripts BEGIN
 SELECT RAISE(ABORT,'evidence is frozen');
END;
CREATE TABLE IF NOT EXISTS assets (
 id INTEGER PRIMARY KEY AUTOINCREMENT, course INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
 script INTEGER REFERENCES scripts ON DELETE SET NULL, segment INTEGER REFERENCES segments ON DELETE SET NULL,
 author INTEGER REFERENCES users ON DELETE SET NULL,
 src TEXT, poster TEXT, title TEXT NOT NULL, description TEXT DEFAULT '',
 ai_label INTEGER DEFAULT 0, consent INTEGER DEFAULT 0, confirmed INTEGER,
 status TEXT NOT NULL CHECK(status IN ('處理中','處理失敗','待審核','已發布','已退回','已下架')),
 reasons TEXT DEFAULT '', note TEXT DEFAULT '',
 reviewer INTEGER REFERENCES users ON DELETE SET NULL, reviewed INTEGER,
 created INTEGER DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS wall ON assets(course,status,id);
-- 第一版的片段腳本，遷移後資料在 assets，保留原表供舊版讀取
CREATE TABLE IF NOT EXISTS shorts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, segment INTEGER REFERENCES segments ON DELETE CASCADE,
 script TEXT, status TEXT
);

-- 通知、公告、回報與事件 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS announcements (
 id INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT REFERENCES spaces ON DELETE CASCADE,
 title TEXT NOT NULL, body TEXT NOT NULL, urgent INTEGER DEFAULT 0, sent INTEGER DEFAULT 0,
 created INTEGER DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS notices (
 id INTEGER PRIMARY KEY AUTOINCREMENT, recipient INTEGER REFERENCES users ON DELETE CASCADE,
 body TEXT, seen INTEGER DEFAULT 0, link TEXT DEFAULT '', urgent INTEGER DEFAULT 0, created INTEGER,
 announcement INTEGER REFERENCES announcements ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS inbox ON notices(recipient,seen);
CREATE TABLE IF NOT EXISTS feedback (
 id INTEGER PRIMARY KEY AUTOINCREMENT, author INTEGER REFERENCES users ON DELETE CASCADE,
 body TEXT, status TEXT DEFAULT '待處理', reply TEXT DEFAULT '',
 category TEXT DEFAULT '其他', severity TEXT DEFAULT '一般', created INTEGER
);
CREATE TABLE IF NOT EXISTS feedback_files (
 id INTEGER PRIMARY KEY AUTOINCREMENT, feedback INTEGER NOT NULL REFERENCES feedback ON DELETE CASCADE,
 type TEXT NOT NULL, data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, feedback INTEGER NOT NULL REFERENCES feedback ON DELETE CASCADE,
 actor TEXT, status TEXT, note TEXT, created INTEGER DEFAULT (unixepoch())
);
-- 課程刪除後事件仍保留，名稱另存於 label
CREATE TABLE IF NOT EXISTS events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT REFERENCES spaces ON DELETE CASCADE,
 user INTEGER REFERENCES users ON DELETE SET NULL, course INTEGER REFERENCES courses ON DELETE SET NULL,
 type TEXT NOT NULL, label TEXT DEFAULT '', created INTEGER DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS recent_events ON events(space,created);

-- 觸發器：課程內容變動時清除常見問題快取 ---------------------------------------------
CREATE TRIGGER IF NOT EXISTS video_added AFTER INSERT ON videos BEGIN
 DELETE FROM faqs WHERE course=NEW.course;
END;
CREATE TRIGGER IF NOT EXISTS video_removing BEFORE DELETE ON videos BEGIN
 DELETE FROM faqs WHERE course IN (SELECT course FROM mounts WHERE video=OLD.id);
END;
CREATE TRIGGER IF NOT EXISTS video_removed AFTER DELETE ON videos BEGIN
 DELETE FROM faqs WHERE course=OLD.course;
END;
CREATE TRIGGER IF NOT EXISTS mount_added AFTER INSERT ON mounts BEGIN
 DELETE FROM faqs WHERE course=NEW.course;
END;
CREATE TRIGGER IF NOT EXISTS mount_removed AFTER DELETE ON mounts BEGIN
 DELETE FROM faqs WHERE course=OLD.course;
END;
-- 觸發器：撤銷修課或下架課程時清除 LINE 的課程範圍
CREATE TRIGGER IF NOT EXISTS clear_line AFTER DELETE ON enrollments BEGIN
 UPDATE line_accounts SET course=NULL,thread=NULL WHERE student=OLD.student AND course=OLD.course;
END;
CREATE TRIGGER IF NOT EXISTS archive_line AFTER UPDATE OF status ON courses WHEN NEW.status!='已發布' BEGIN
 UPDATE line_accounts SET course=NULL,thread=NULL WHERE course=NEW.id;
END;
-- 觸發器：記下待清除的影片檔，交易完成後才刪除檔案
CREATE TRIGGER IF NOT EXISTS retire_video AFTER DELETE ON videos WHEN OLD.src LIKE '/media/%' BEGIN
 INSERT OR IGNORE INTO retired_media VALUES(substr(OLD.src,8));
END;
CREATE TRIGGER IF NOT EXISTS retire_asset AFTER DELETE ON assets WHEN OLD.src LIKE '/media/%' BEGIN
 INSERT OR IGNORE INTO retired_media VALUES(substr(OLD.src,8));
END;
CREATE TRIGGER IF NOT EXISTS retire_upload AFTER DELETE ON uploads BEGIN
 INSERT OR IGNORE INTO retired_media VALUES(OLD.token);
END;
