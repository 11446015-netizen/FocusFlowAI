import { readFileSync } from "node:fs";
import { hashPassword, DEMO_PASSWORD } from "./auth.mjs";

// Columns added after the first published schema. ALTER TABLE keeps every existing row.
const columns = {
  spaces: {
    daily: "INTEGER DEFAULT 20",
    monthly: "INTEGER DEFAULT 300",
    monthly_total: "INTEGER DEFAULT 5000",
  },
  users: {
    password: "TEXT",
    origin: "TEXT DEFAULT 'roster'",
    quota: "INTEGER",
    created: "INTEGER",
    avatar: "BLOB",
    avatar_type: "TEXT",
  },
  courses: { created: "INTEGER" },
  videos: { duration: "REAL", created: "INTEGER" },
  progress: { updated: "INTEGER" },
  questions: { state: "TEXT DEFAULT 'answered'", cached: "INTEGER DEFAULT 0" },
  notices: {
    link: "TEXT DEFAULT ''",
    urgent: "INTEGER DEFAULT 0",
    created: "INTEGER",
    announcement: "INTEGER REFERENCES announcements ON DELETE CASCADE",
  },
  feedback: {
    category: "TEXT DEFAULT '其他'",
    severity: "TEXT DEFAULT '一般'",
    created: "INTEGER",
  },
};

export const reels = [
  {
    src: "/0.mp4",
    segment: "主鍵的作用",
    file: "primary-key",
    title: "兩個林子晴，誰考了 95 分？",
    description: "用學號找出正確的成績，看看主鍵為什麼必須唯一且不能為空。",
  },
  {
    src: "/1.mp4",
    segment: "資料表連接",
    file: "inner-join",
    title: "INNER JOIN 之後，小宇去哪了？",
    description: "把學生表和選課表連起來，再換成 LEFT JOIN 看看誰回來了。",
  },
];

export function migrate(db) {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  const table = (name) =>
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name);
  const existing = !!table("users");
  if (existing && version < 4) {
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [name, added] of Object.entries(columns)) {
        if (!table(name)) continue;
        const present = db
          .prepare(`SELECT name FROM pragma_table_info('${name}')`)
          .all()
          .map((c) => c.name);
        for (const [column, type] of Object.entries(added))
          if (!present.includes(column))
            db.exec(`ALTER TABLE ${name} ADD COLUMN ${column} ${type}`);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  db.exec(readFileSync("schema.sql", "utf8"));
  if (version >= 4) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (existing && version < 3) convert(db);
    db.exec("PRAGMA user_version=4");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function convert(db) {
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  // A cookie from the previous version holds the classroom id, so it keeps working as a token.
  run("INSERT OR IGNORE INTO sessions(token,home,user) SELECT id,id,active FROM spaces");
  run(
    `UPDATE users SET origin='demo',password=? WHERE password IS NULL
     AND email IN ('student@example.com','teacher@example.com','admin@example.com')`,
    hashPassword(DEMO_PASSWORD),
  );
  run("UPDATE questions SET state='refused' WHERE citations='[]'");
  const rows = db
    .prepare(
      `SELECT h.*,s.title,s.start,v.src,v.course,c.owner FROM shorts h
       JOIN segments s ON s.id=h.segment JOIN videos v ON v.id=s.video
       JOIN courses c ON c.id=v.course ORDER BY h.id`,
    )
    .all();
  const used = new Set();
  for (const h of rows) {
    const key = h.course + h.src;
    const reel = reels.find(
      (r) => r.src === h.src && r.segment === h.title && !used.has(key),
    );
    if (reel) used.add(key);
    run(
      `INSERT INTO assets(course,segment,author,src,poster,title,description,status)
       VALUES(?,?,?,?,?,?,?,?)`,
      h.course,
      h.segment,
      h.owner,
      reel ? `/${reel.file}.mp4` : null,
      reel ? `/${reel.file}.jpg` : null,
      reel ? reel.title : h.title,
      reel ? reel.description : h.script,
      { 已發布: "已發布", 退回修改: "已退回" }[h.status] || "待審核",
    );
  }
}
