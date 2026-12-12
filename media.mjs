import {
  openSync,
  readSync,
  closeSync,
  mkdirSync,
  writeFileSync,
  truncateSync,
  statSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const folder = process.env.MEDIA_DIR || "media";
const max = 500 * 1024 * 1024;
const file = (token) => join(folder, token + ".mp4");
mkdirSync(folder, { recursive: true });

export function mediaService({ db, one, run, all, check, insertSegments }) {
  function cleanup() {
    run("DELETE FROM uploads WHERE created<unixepoch()-86400");
    // Only unlink media explicitly retired by this database after a committed deletion.
    for (const { token } of all("SELECT token FROM retired_media")) {
      if (!/^[a-f0-9-]{36}$/.test(token)) continue;
      try {
        unlinkSync(file(token));
      } catch (error) {
        if (error.code !== "ENOENT") continue;
      }
      run("DELETE FROM retired_media WHERE token=?", token);
    }
  }
  function begin(course, size) {
    check(
      Number.isSafeInteger(size) && size > 0 && size <= max,
      "影片上限 500 MB",
    );
    const occupied = readdirSync(folder)
      .filter((n) => n.endsWith(".mp4"))
      .reduce((sum, n) => sum + statSync(join(folder, n)).size, 0);
    check(
      occupied +
        one("SELECT COALESCE(SUM(size-received),0) n FROM uploads").n +
        size <=
        max * 10,
      "示範站儲存空間不足，請刪除舊影片",
    );
    const token = randomUUID();
    run(
      "INSERT INTO uploads(token,course,size) VALUES(?,?,?)",
      token,
      course,
      size,
    );
    return { token };
  }
  function append(course, token, offset, bytes) {
    const row = one(
      "SELECT * FROM uploads WHERE token=? AND course=?",
      token,
      course,
    );
    check(
      row &&
        offset === row.received &&
        bytes.length &&
        offset + bytes.length <= row.size,
      "上傳進度不符，請重新匯入",
    );
    const path = file(token);
    if (offset) truncateSync(path, offset);
    writeFileSync(path, bytes, { flag: offset ? "a" : "w" });
    run(
      "UPDATE uploads SET received=received+? WHERE token=?",
      bytes.length,
      token,
    );
  }
  function finish(course, src) {
    const token = src.slice(7);
    check(
      one(
        "SELECT 1 FROM uploads WHERE token=? AND course=? AND received=size",
        token,
        course,
      ),
      "影片尚未上傳完成",
    );
    const header = Buffer.alloc(12);
    const fd = openSync(file(token), "r");
    try {
      readSync(fd, header);
    } finally {
      closeSync(fd);
    }
    check(header.toString("ascii", 4, 8) === "ftyp", "請使用 MP4 影片");
    run("DELETE FROM uploads WHERE token=?", token);
    run("DELETE FROM retired_media WHERE token=?", token);
  }
  function path(space, src) {
    const access = one(
      `SELECT v.id FROM videos v JOIN courses c ON c.id=v.course
 JOIN users owner ON owner.id=c.owner JOIN spaces w ON w.id=? JOIN users u ON u.id=w.active
 WHERE v.src=? AND u.enabled=1 AND (c.owner=u.id OR (u.role='管理員' AND owner.space=w.id)
 OR (c.status='已發布' AND EXISTS(SELECT 1 FROM enrollments WHERE course=c.id AND student=u.id)))`,
      space,
      src,
    );
    return access ? file(src.slice(7)) : null;
  }
  let busy = false;
  async function processNext() {
    if (busy) return;
    const job = one(
      "SELECT v.* FROM videos v JOIN jobs j ON v.id=j.video WHERE j.state='queued' ORDER BY v.id LIMIT 1",
    );
    if (!job) return;
    busy = true;
    try {
      run("UPDATE jobs SET state='processing',percent=1 WHERE video=?", job.id);
      const { transcribe } = await import("./transcribe.mjs");
      const segments = await transcribe(file(job.src.slice(7)), (percent) => {
        if (!one("SELECT 1 FROM jobs WHERE video=?", job.id))
          throw Error("影片已刪除");
        run("UPDATE jobs SET percent=? WHERE video=?", percent, job.id);
      });
      db.exec("BEGIN IMMEDIATE");
      insertSegments(job.id, segments);
      run(
        "UPDATE jobs SET state='completed',percent=100 WHERE video=?",
        job.id,
      );
      run("DELETE FROM faqs WHERE course=?", job.course);
      run(
        "INSERT INTO notices(recipient,body) SELECT student,? FROM enrollments WHERE course=?",
        "轉錄完成：" + job.title,
        job.course,
      );
      db.exec("COMMIT");
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      console.warn("轉錄失敗", e.message);
      const message = /^(未辨識|無法讀取)/.test(e.message)
        ? e.message
        : "無法完成辨識，請檢查模型或改用字幕檔";
      run(
        "UPDATE jobs SET state='failed',error=? WHERE video=?",
        message,
        job.id,
      );
    } finally {
      busy = false;
      setImmediate(processNext);
    }
  }
  run("UPDATE jobs SET state='queued',percent=0 WHERE state='processing'");
  cleanup();
  setImmediate(processNext);
  return { begin, append, finish, path, cleanup, processNext };
}
