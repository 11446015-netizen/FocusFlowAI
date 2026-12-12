import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, statSync, createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { retrieve } from "./search.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const db = new DatabaseSync(process.env.DB_FILE || "focus.sqlite");
db.exec(readFileSync("schema.sql", "utf8"));
const all = (sql, ...args) => db.prepare(sql).all(...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args).lastInsertRowid;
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
    !one("SELECT id FROM videos WHERE course=? AND src=?", course, src),
    "課程已有此影片",
  );
  const id = run(
    "INSERT INTO videos(course,title,src) VALUES(?,?,?)",
    course,
    clean(title),
    src,
  );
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
      s.tags || "",
      s.start,
      s.end,
    );
  }
  return id;
}
function seed(space) {
  run("INSERT INTO spaces(id) VALUES(?)", space);
  const user = (name, email, role) =>
    run(
      "INSERT INTO users(space,name,email,role) VALUES(?,?,?,?)",
      space,
      name,
      email,
      role,
    );
  const student = user("林小晴", "student@example.com", "學生");
  const teacher = user("陳老師", "teacher@example.com", "教師");
  user("管理員", "admin@example.com", "管理員");
  const course = run(
    "INSERT INTO courses(owner,title,description,status) VALUES(?,?,?,?)",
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
    const segment = one(
      "SELECT * FROM segments WHERE video=? ORDER BY start LIMIT 1 OFFSET 2",
      id,
    );
    run(
      "INSERT INTO shorts(segment,script,status) VALUES(?,?,?)",
      segment.id,
      segment.text,
      "已發布",
    );
  }
  run(
    "INSERT INTO notices(recipient,body) VALUES(?,?)",
    student,
    "資料庫系統已發布兩堂課，歡迎開始學習！",
  );
  return student;
}

let rank;
import("./semantic.mjs")
  .then((model) => {
    rank = model.rank;
    console.log("中文語意模型已載入");
  })
  .catch(() => console.warn("模型未載入，使用關鍵字檢索"));

// Resolve vectors outside the write transaction. Recheck access and source IDs before saving.
async function findSemanticMatch(space, body) {
  if (!rank || !space || body.action !== "ask") return;
  const question = clean(body.question, 100);
  const rows = all(
    `SELECT s.id,s.title,s.text FROM spaces w JOIN enrollments e ON e.student=w.active
    JOIN courses c ON c.id=e.course JOIN videos v ON v.course=c.id JOIN segments s ON s.video=v.id
    WHERE w.id=? AND c.id=? AND c.status='已發布' LIMIT 81`,
    space,
    body.course,
  );
  if (!rows.length || rows.length > 80) return;
  try {
    return await rank(rows, question);
  } catch {
    return undefined;
  }
}
function handle(space, b, semantic) {
  const members = all(
    "SELECT id,name,email,role,enabled FROM users WHERE space=?",
    space,
  );
  const me = members.find(
    (u) => u.id === one("SELECT active FROM spaces WHERE id=?", space).active,
  );
  const member = members.find((u) => u.id === b.user);
  const admin = me.role === "管理員";
  const student = me.role === "學生";
  const courses = all(
    "SELECT c.* FROM courses c JOIN users u ON u.id=c.owner WHERE u.space=?",
    space,
  ).filter(
    (c) =>
      admin ||
      c.owner === me.id ||
      (student &&
        c.status === "已發布" &&
        one(
          "SELECT 1 FROM enrollments WHERE course=? AND student=?",
          c.id,
          me.id,
        )),
  );
  const course = courses.find((c) => c.id === b.course);
  const notify = (id, text) =>
    run("INSERT INTO notices(recipient,body) VALUES(?,?)", id, text);
  const roster = (id) =>
    all("SELECT student FROM enrollments WHERE course=?", id).map(
      (r) => r.student,
    );
  const broadcast = (id, text) =>
    roster(id).forEach((uid) => notify(uid, text));
  const manage = () => check(course && !student);
  switch (b.action) {
    case "state": {
      for (const c of courses) {
        if (!student) {
          c.roster = roster(c.id);
          c.faqs = all(
            "SELECT question,hits FROM faqs WHERE course=? ORDER BY hits DESC",
            c.id,
          );
        }
        c.videos = all(
          "SELECT v.*,p.position,p.done,p.saved FROM videos v LEFT JOIN progress p ON p.video=v.id AND p.student=? WHERE v.course=? ORDER BY v.id",
          me.id,
          c.id,
        );
        for (const v of c.videos) {
          v.segments = all(
            "SELECT id,title,text,start,end FROM segments WHERE video=? ORDER BY start",
            v.id,
          );
          v.shorts = all(
            "SELECT h.* FROM shorts h JOIN segments s ON s.id=h.segment WHERE s.video=? AND (? OR status='已發布')",
            v.id,
            +!student,
          );
          if (!student)
            v.completed = one(
              "SELECT COUNT(*) n FROM progress WHERE video=? AND done=1",
              v.id,
            ).n;
        }
        c.questions = all(
          "SELECT * FROM questions WHERE course=? AND (? OR student=?) ORDER BY id",
          c.id,
          +!student,
          me.id,
        );
      }
      return {
        me,
        members,
        courses,
        notices: all(
          "SELECT * FROM notices WHERE recipient=? ORDER BY id DESC",
          me.id,
        ),
        reports: all(
          "SELECT f.*,u.name FROM feedback f JOIN users u ON f.author=u.id WHERE space=? AND (? OR author=?) ORDER BY f.id DESC",
          space,
          +admin,
          me.id,
        ),
      };
    }
    case "switch":
      check(member?.enabled);
      run("UPDATE spaces SET active=? WHERE id=?", member.id, space);
      break;
    case "profile":
      run("UPDATE users SET name=? WHERE id=?", clean(b.name, 30), me.id);
      break;
    case "enable":
      check(admin && member && member.id !== me.id);
      run("UPDATE users SET enabled=1-enabled WHERE id=?", member.id);
      break;
    case "notice":
      check(admin);
      for (const u of members) if (u.enabled) notify(u.id, clean(b.body, 500));
      break;
    case "read":
      run(
        "UPDATE notices SET seen=1 WHERE recipient=? AND (? IS NULL OR id=?)",
        me.id,
        b.id ?? null,
        b.id ?? null,
      );
      break;
    case "report":
      run(
        "INSERT INTO feedback(author,body) VALUES(?,?)",
        me.id,
        clean(b.body, 600),
      );
      members
        .filter((u) => u.role === "管理員")
        .forEach((u) => notify(u.id, "收到新的問題回報"));
      break;
    case "reply": {
      const item = one("SELECT * FROM feedback WHERE id=?", b.id);
      check(admin && members.some((u) => u.id === item?.author));
      run(
        "UPDATE feedback SET status=?,reply=? WHERE id=?",
        clean(b.status),
        clean(b.reply, 500),
        b.id,
      );
      notify(item.author, "回報更新：" + b.reply);
      break;
    }
    case "course": {
      check(!student && ["已發布", "草稿", "已封存"].includes(b.status));
      const values = [
        clean(b.title),
        String(b.description || "").slice(0, 500),
        b.status,
      ];
      if (b.course) {
        manage();
        run(
          "UPDATE courses SET title=?,description=?,status=? WHERE id=?",
          ...values,
          course.id,
        );
        broadcast(course.id, "課程更新：" + b.title + " · " + b.status);
      } else {
        const teacher = admin ? members.find((u) => u.role === "教師") : me;
        const id = run(
          "INSERT INTO courses(title,description,status,owner) VALUES(?,?,?,?)",
          ...values,
          teacher.id,
        );
        return { id };
      }
      break;
    }
    case "remove":
      manage();
      if (b.video)
        run("DELETE FROM videos WHERE id=? AND course=?", b.video, course.id);
      else run("DELETE FROM courses WHERE id=?", course.id);
      break;
    case "enroll": {
      manage();
      const emails = [
        ...new Set(
          clean(b.emails, 10000)
            .toLowerCase()
            .split(/[\s,，;]+/)
            .filter(Boolean),
        ),
      ];
      check(emails.length <= 200, "每次至多 200 人");
      for (const email of emails) {
        check(
          /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 120,
          "請確認電子信箱格式",
        );
        const user = members.find((u) => u.email === email);
        check(!user || user.role === "學生", "僅能指派學生");
        const uid =
          user?.id ||
          run(
            "INSERT INTO users(space,name,email,role) VALUES(?,?,?,'學生')",
            space,
            email.split("@")[0],
            email,
          );
        if (!roster(course.id).includes(uid)) {
          run("INSERT INTO enrollments VALUES(?,?)", course.id, uid);
          notify(uid, "已加入課程：" + course.title);
        }
      }
      break;
    }
    case "revoke":
      manage();
      run(
        "DELETE FROM enrollments WHERE course=? AND student=?",
        course.id,
        b.user,
      );
      break;
    case "clearFAQ":
      manage();
      run("DELETE FROM faqs WHERE course=?", course.id);
      break;
    case "video":
      manage();
      check(/^local:[\da-f-]{36}$|^yt:[\w-]{11}$/.test(b.src), "影片來源無效");
      addVideo(course.id, b.title, b.src, b.segments);
      broadcast(course.id, "新增影片：" + b.title);
      break;
    case "progress":
      check(
        student &&
          course &&
          one(
            "SELECT id FROM videos WHERE id=? AND course=?",
            b.video,
            course.id,
          ),
      );
      check(Number.isFinite(b.position) && b.position >= 0);
      run(
        "INSERT INTO progress VALUES(?,?,?,?,?) ON CONFLICT(student,video) DO UPDATE SET position=excluded.position,done=max(done,excluded.done),saved=excluded.saved",
        me.id,
        b.video,
        b.position,
        +!!b.done,
        +!!b.saved,
      );
      break;
    case "ask": {
      check(course && student);
      const q = clean(b.question, 100);
      const thread = clean(b.thread, 60);
      const rows = all(
        "SELECT s.*,v.title AS lesson FROM segments s JOIN videos v ON v.id=s.video WHERE v.course=?",
        course.id,
      );
      const fresh = !one(
        "SELECT 1 FROM questions WHERE student=? AND course=? AND thread=?",
        me.id,
        course.id,
        thread,
      );
      const key = q.toLowerCase().replace(/[？?。\s]/g, "");
      const cached =
        fresh &&
        one(
          "SELECT citations FROM faqs WHERE course=? AND question=?",
          course.id,
          key,
        );
      let hits = cached ? JSON.parse(cached.citations) : retrieve(rows, q);
      if (!cached && hits.length < 2 && semantic?.score >= 0.63) {
        const best = rows.find((s) => s.id === semantic.id);
        if (
          best &&
          (!hits.length ||
            !hits[0].tags.split(" ").some((t) => t && key.includes(t)))
        )
          hits = [best];
      }
      if (cached)
        run(
          "UPDATE faqs SET hits=hits+1 WHERE course=? AND question=?",
          course.id,
          key,
        );
      else if (fresh && hits.length && key)
        run(
          "INSERT INTO faqs(course,question,citations) VALUES(?,?,?)",
          course.id,
          key,
          JSON.stringify(hits),
        );
      if (
        !hits.length &&
        /^(那|它|這|再|舉|例子|為什麼|例如)/.test(q) &&
        q.length <= 10
      ) {
        const previous = one(
          "SELECT citations FROM questions WHERE course=? AND student=? AND thread=? ORDER BY id DESC LIMIT 1",
          course.id,
          me.id,
          thread,
        );
        const last = JSON.parse(previous?.citations || "[]")[0];
        if (last && /例子|舉例|例如|再說|解釋一下|為什麼[？?]?$/.test(q))
          hits = rows.filter((s) => s.id === last.id);
      }
      const answer =
        hits.map((s) => s.text).join("\n") ||
        "課程資料不足以回答這個問題。請換個關鍵字試試。";
      run(
        "INSERT INTO questions(student,course,thread,question,answer,citations) VALUES(?,?,?,?,?,?)",
        me.id,
        course.id,
        thread,
        q,
        answer,
        JSON.stringify(hits),
      );
      break;
    }
    case "short":
      manage();
      check(
        one(
          "SELECT s.id FROM segments s JOIN videos v ON v.id=s.video WHERE s.id=? AND v.course=?",
          b.segment,
          course.id,
        ),
      );
      if (b.id) {
        check(
          one(
            "SELECT id FROM shorts WHERE id=? AND segment=?",
            b.id,
            b.segment,
          ),
        );
        run(
          "UPDATE shorts SET script=?,status=? WHERE id=?",
          clean(b.script, 1500),
          clean(b.status),
          b.id,
        );
      } else
        run(
          "INSERT INTO shorts(segment,script,status) VALUES(?,?,'待審核')",
          b.segment,
          clean(b.script, 1500),
        );
      if (b.status === "已發布")
        broadcast(course.id, "短影音已發布：" + course.title);
      break;
    default:
      check(false);
  }
  return { ok: true };
}

const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  jpg: "image/jpeg",
  mp4: "video/mp4",
};
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; object-src 'none'",
  );
  const url = req.url.split("?")[0];
  if (url === "/api") {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    try {
      check(
        req.method === "POST" &&
          req.headers["content-type"] === "application/json",
      );
      let data = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        data += part;
        check(data.length <= 1500000, "字幕檔案過大");
      }
      const body = JSON.parse(data);
      let space = req.headers.cookie?.match(
        /(?:^|; )ff=([a-f0-9-]{36})(?:;|$)/,
      )?.[1];
      const semantic = await findSemanticMatch(space, body);
      db.exec("BEGIN IMMEDIATE");
      if (!space || !one("SELECT 1 FROM spaces WHERE id=?", space)) {
        check(body.action === "state", "請重新整理頁面");
        space = randomUUID();
        const uid = seed(space);
        run("UPDATE spaces SET active=? WHERE id=?", uid, space);
        res.setHeader(
          "Set-Cookie",
          "ff=" + space + "; Path=/; Max-Age=604800; HttpOnly; SameSite=Strict",
        );
      }
      run("UPDATE spaces SET touched=unixepoch() WHERE id=?", space);
      const result = handle(space, body, semantic);
      db.exec("COMMIT");
      res.end(JSON.stringify(result));
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: e.cause === "input" ? e.message : "操作失敗，請檢查輸入內容",
        }),
      );
    }
    return;
  }
  const name = url === "/" ? "index.html" : url.slice(1);
  if (
    !/^[\w-]+\.(html|css|js|jpg|mp4)$/.test(name) ||
    !statSync("public/" + name, { throwIfNoEntry: false })
  ) {
    res.writeHead(404).end();
    return;
  }
  const path = "public/" + name;
  const size = statSync(path).size;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(range?.[1] || 0);
  const end = Math.min(size - 1, Number(range?.[2] || size - 1));
  if (start > end) return res.writeHead(416).end();
  res.setHeader("Content-Type", types[name.split(".")[1]]);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", end - start + 1);
  if (range)
    res.writeHead(206, {
      "Content-Range": "bytes " + start + "-" + end + "/" + size,
    });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(path, { start, end });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
});
run("DELETE FROM spaces WHERE touched < unixepoch()-604800");
server.listen(
  Number(process.env.PORT || 4317),
  process.env.HOST || "127.0.0.1",
);
