import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, statSync, createReadStream, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mediaService } from "./media.mjs";
import { migrate, reels } from "./migrate.mjs";
import { accounts, hashPassword, DEMO_PASSWORD } from "./auth.mjs";
import { qaService } from "./qa.mjs";
import { studioService } from "./studio.mjs";
import { statsService } from "./stats.mjs";
import { seedClassmates } from "./sample.mjs";
import { classroom, PROFILE } from "./actions.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const dbFile = process.env.DB_FILE || "focus.sqlite";
const db = new DatabaseSync(dbFile);
// Keep one copy of the previous structure before the first upgrade.
const backup = dbFile + ".before-v3.sqlite";
if (
  db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get() &&
  db.prepare("PRAGMA user_version").get().user_version < 3 &&
  !existsSync(backup)
)
  db.prepare("VACUUM INTO ?").run(backup);
migrate(db);

const statements = new Map();
function query(sql) {
  if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
  return statements.get(sql);
}
const all = (sql, ...args) => query(sql).all(...args);
const one = (sql, ...args) => query(sql).get(...args);
const run = (sql, ...args) => Number(query(sql).run(...args).lastInsertRowid);
function check(ok, message = "無法執行此操作，請確認身分及課程權限") {
  if (!ok) throw new Error(message, { cause: "input" });
}
function clean(value, max = 100) {
  check(
    typeof value === "string" && value.trim() && value.length <= max,
    "請確認欄位內容與長度",
  );
  return value.trim();
}
function addVideo(course, title, src, segments) {
  check(Array.isArray(segments) && segments.length <= 2000, "字幕最多 2000 段");
  check(
    !one(
      "SELECT 1 FROM course_videos cv JOIN videos v ON v.id=cv.video WHERE cv.course=? AND v.src=?",
      course,
      src,
    ),
    "課程已有此影片",
  );
  const id = run(
    "INSERT INTO videos(course,title,src,created) VALUES(?,?,?,unixepoch())",
    course,
    clean(title),
    src,
  );
  insertSegments(id, segments);
  return id;
}
function insertSegments(id, segments) {
  for (const s of segments) {
    check(
      Number.isFinite(s.start) &&
        Number.isFinite(s.end) &&
        s.start >= 0 &&
        s.end > s.start,
      "時間格式有誤",
    );
    run(
      "INSERT INTO segments(video,title,text,tags,start,end) VALUES(?,?,?,?,?,?)",
      id,
      clean(s.title),
      clean(s.text, 1500),
      typeof s.tags === "string" ? s.tags.slice(0, 500) : "",
      s.start,
      s.end,
    );
  }
}

run("DELETE FROM spaces WHERE touched < unixepoch()-604800");
run("DELETE FROM login_failures WHERE created < unixepoch()-86400");
const base = { db, one, run, all, check, clean, insertSegments, addVideo };
const media = mediaService(base);
const auth = accounts(base);
const qa = qaService(base);
const studio = studioService({ ...base, media, qa });
const stats = statsService({ ...base, media, qa, studio });
const handle = classroom({ ...base, media, auth, qa, studio, stats });

const demoPassword = hashPassword(DEMO_PASSWORD);
function seed(space) {
  run("INSERT INTO spaces(id) VALUES(?)", space);
  const user = (name, email, role) =>
    run(
      "INSERT INTO users(space,name,email,role,password,origin,created) VALUES(?,?,?,?,?,'demo',unixepoch())",
      space,
      name,
      email,
      role,
      demoPassword,
    );
  const student = user("林小晴", "student@example.com", "學生");
  const teacher = user("陳老師", "teacher@example.com", "教師");
  user("管理員", "admin@example.com", "管理員");
  const course = run(
    "INSERT INTO courses(owner,title,description,status,created) VALUES(?,?,?,?,unixepoch())",
    teacher,
    "資料庫系統",
    "從資料表的設計到 SQL 查詢，掌握關聯式資料庫的基本概念。",
    "已發布",
  );
  run("INSERT INTO enrollments VALUES(?,?)", course, student);
  for (const [i, title] of ["關聯式資料庫入門", "SQL 查詢基礎"].entries()) {
    const id = addVideo(
      course,
      title,
      "/" + i + ".mp4",
      JSON.parse(readFileSync("public/" + i + ".json")),
    );
    const reel = reels[i];
    run(
      `INSERT INTO assets(course,segment,author,src,poster,title,description,ai_label,consent,confirmed,status,reviewer,reviewed)
       VALUES(?,(SELECT id FROM segments WHERE video=? AND title=?),?,?,?,?,?,1,1,unixepoch(),'已發布',?,unixepoch())`,
      course,
      id,
      reel.segment,
      teacher,
      `/${reel.file}.mp4`,
      `/${reel.file}.jpg`,
      reel.title,
      reel.description,
      teacher,
    );
  }
  seedClassmates({ run, all, qa }, space, course);
  run(
    "INSERT INTO notices(recipient,body,link,created) VALUES(?,?,'page:我的課程',unixepoch())",
    student,
    "資料庫系統已發布兩堂課，歡迎開始學習！",
  );
  return student;
}

const openSession = (token) =>
  token && one("SELECT * FROM sessions WHERE token=?", token);
function currentUser(session) {
  const user = session?.user && one(PROFILE + " WHERE id=?", session.user);
  return user?.enabled ? user : null;
}

const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  jpg: "image/jpeg",
  mp4: "video/mp4",
};
function attachment(me, url) {
  if (!me) return null;
  if (url === "/file/avatar")
    return one(
      "SELECT avatar data,avatar_type type FROM users WHERE id=? AND avatar IS NOT NULL",
      me.id,
    );
  const id = Number(url.match(/^\/file\/report-(\d{1,12})$/)?.[1]);
  return (
    id &&
    one(
      `SELECT x.data,x.type FROM feedback_files x JOIN feedback f ON f.id=x.feedback
       JOIN users u ON u.id=f.author WHERE x.id=? AND (f.author=? OR u.space=?)`,
      id,
      me.id,
      me.role === "管理員" ? me.space : null,
    )
  );
}

async function api(req, res, token, binary) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  try {
    check(
      req.method === "POST" &&
        req.headers["content-type"] ===
          (binary ? "application/octet-stream" : "application/json"),
    );
    const data = [];
    let length = 0;
    for await (const part of req) {
      length += part.length;
      check(length <= 4194304, "檔案分段過大");
      data.push(part);
    }
    const body = binary
      ? {
          action: "part",
          course: Number(req.headers["x-course"]),
          token: req.headers["x-upload"],
          offset: Number(req.headers["x-offset"]),
          bytes: Buffer.concat(data),
        }
      : JSON.parse(Buffer.concat(data).toString());
    check(
      typeof body?.action === "string" && (binary || body.action !== "part"),
    );
    let session = openSession(token);
    const actor = session?.user;
    const semantic =
      body.action === "ask"
        ? await qa.prepare(currentUser(session), body)
        : null;
    if (body.action === "begin") media.cleanup();
    db.exec("BEGIN IMMEDIATE");
    session = openSession(token);
    if (body.action === "ask")
      check(actor && session?.user === actor, "身分已變更，請重新整理");
    if (!session) {
      check(body.action === "state", "請重新整理頁面");
      const home = randomUUID();
      // The demo classroom is ready, but the visitor still has to sign in or pick an identity.
      seed(home);
      session = { token: randomUUID(), home, user: null };
      run("INSERT INTO sessions(token,home) VALUES(?,?)", session.token, home);
      const secure =
        req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      res.setHeader(
        "Set-Cookie",
        `ff=${session.token}; Path=/; Max-Age=604800; HttpOnly; SameSite=Strict${secure}`,
      );
    }
    const me = currentUser(session);
    run(
      "UPDATE spaces SET touched=unixepoch() WHERE id IN (?,?)",
      session.home,
      me?.space ?? session.home,
    );
    const result = handle(session, me, body, semantic);
    db.exec("COMMIT");
    if (result.error) res.statusCode = 400;
    res.end(JSON.stringify(result));
    if (["retry", "video", "assetSubmit", "assetReview"].includes(body.action))
      setImmediate(media.processNext);
    if (
      ["removeVideo", "removeCourse", "assetRemove", "discard"].includes(
        body.action,
      )
    )
      media.cleanup();
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (e.cause !== "input") console.error(e);
    if (res.writableEnded) return;
    res.statusCode = 400;
    res.end(
      JSON.stringify({
        error: e.cause === "input" ? e.message : "操作失敗，請檢查輸入內容",
      }),
    );
  }
}

const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; object-src 'none'",
  );
  const url = req.url.split("?")[0];
  const token = req.headers.cookie?.match(
    /(?:^|; )ff=([a-f0-9-]{36})(?:;|$)/,
  )?.[1];
  if (url === "/api" || url === "/upload")
    return api(req, res, token, url === "/upload");
  if (url.startsWith("/file/")) {
    const found = attachment(currentUser(openSession(token)), url);
    if (!found) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": found.type,
      "Cache-Control": "private, no-store",
    });
    return res.end(found.data);
  }
  const name = url === "/" || url === "/admin" ? "index.html" : url.slice(1);
  const privateVideo = /^\/media\/[a-f0-9-]{36}$/.test(url);
  const viewer = privateVideo && currentUser(openSession(token));
  const path = privateVideo
    ? viewer && media.path(viewer, url)
    : /^[\w-]+\.(html|css|js|jpg|mp4)$/.test(name)
      ? "public/" + name
      : null;
  if (!path || !statSync(path, { throwIfNoEntry: false })) {
    res.writeHead(404).end();
    return;
  }
  if (privateVideo) res.setHeader("Cache-Control", "private, no-store");
  else if (/\.(html|css|js)$/.test(name))
    res.setHeader("Cache-Control", "no-cache");
  const size = statSync(path).size;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(range?.[1] || 0);
  const end = Math.min(size - 1, Number(range?.[2] || size - 1));
  if (start > end) return res.writeHead(416).end();
  res.setHeader(
    "Content-Type",
    privateVideo ? "video/mp4" : types[name.split(".")[1]],
  );
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", end - start + 1);
  if (range)
    res.writeHead(206, {
      "Content-Range": "bytes " + start + "-" + end + "/" + size,
    });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(path, { start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
});
server.listen(
  Number(process.env.PORT || 4317),
  process.env.HOST || "127.0.0.1",
);
