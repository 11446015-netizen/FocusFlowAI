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
  renameSync,
} from "node:fs";
import { spawn } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const folder = process.env.MEDIA_DIR || "media";
const max = 500 * 1024 * 1024;
const file = (token) => join(folder, token + ".mp4");
mkdirSync(folder, { recursive: true });

const guard = [
  "-nostdin",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,avi",
];
function ffrun(args) {
  return new Promise((resolve) => {
    const child = spawn(process.env.FFMPEG_PATH || ffmpeg, args, {
      windowsHide: true,
    });
    let log = "";
    child.stderr.on("data", (data) => (log = (log + data).slice(-20000)));
    child.once("error", () => resolve({ code: -1, log }));
    child.once("close", (code) => resolve({ code, log }));
  });
}
// Phones often record HEVC or MOV. Convert anything the browsers cannot play to H.264 MP4.
async function normalize(path) {
  const { log } = await ffrun([...guard, "-hide_banner", "-i", path]);
  const video = /Stream #.*Video: (\w+)/.exec(log)?.[1];
  if (!video) throw Error("無法讀取影像，請確認檔案是完整的影片");
  const audio = /Stream #.*Audio: (\w+)/.exec(log)?.[1];
  const brand = /major_brand\s*:\s*(\S+)/.exec(log)?.[1];
  const pixels = /Video: h264.*yuvj?420p[ ,(]/.test(log);
  const ready =
    brand && brand !== "qt" && pixels && (!audio || /^(aac|mp3)$/.test(audio));
  if (!ready) {
    const temporary = path + ".tmp";
    const { code } = await ffrun([
      ...guard,
      "-y",
      "-i",
      path,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      "scale='min(1920,iw)':-2",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      temporary,
    ]);
    if (code) {
      try {
        unlinkSync(temporary);
      } catch {}
      throw Error("無法轉換影片格式，請改用 H.264 MP4");
    }
    renameSync(temporary, path);
  }
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  return time ? time[1] * 3600 + time[2] * 60 + Number(time[3]) : null;
}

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
  const occupied = () =>
    readdirSync(folder)
      .filter((n) => n.endsWith(".mp4"))
      .reduce((sum, n) => sum + statSync(join(folder, n)).size, 0);
  function begin(course, size) {
    check(
      Number.isSafeInteger(size) && size > 0 && size <= max,
      "影片上限 500 MB",
    );
    check(
      occupied() +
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
    check(
      header.toString("ascii", 4, 8) === "ftyp" ||
        header.toString("hex", 0, 4) === "1a45dfa3",
      "請使用 MP4、MOV、MKV 或 WebM 影片",
    );
    run("DELETE FROM uploads WHERE token=?", token);
    run("DELETE FROM retired_media WHERE token=?", token);
  }
  // Access is checked for every request, including each range of a playing video.
  function path(user, src) {
    const admin = user.role === "管理員" ? user.space : null;
    const access = one(
      `SELECT 1 FROM (
         SELECT cv.course,0 AS hidden FROM videos v JOIN course_videos cv ON cv.video=v.id WHERE v.src=?
         UNION ALL SELECT course,status!='已發布' FROM assets WHERE src=?
       ) m JOIN courses c ON c.id=m.course JOIN users owner ON owner.id=c.owner
       WHERE c.owner=? OR owner.space=? OR (NOT m.hidden AND c.status='已發布'
         AND EXISTS(SELECT 1 FROM enrollments WHERE course=c.id AND student=?)) LIMIT 1`,
      src,
      src,
      user.id,
      admin,
      user.id,
    );
    return access ? file(src.slice(7)) : null;
  }
  const members = (video) =>
    all(
      `SELECT DISTINCT e.student FROM course_videos cv JOIN courses c ON c.id=cv.course
       JOIN enrollments e ON e.course=c.id WHERE cv.video=? AND c.status='已發布'`,
      video,
    ).map((r) => r.student);
  function complete(job, segments) {
    db.exec("BEGIN IMMEDIATE");
    try {
      check(one("SELECT 1 FROM jobs WHERE video=?", job.id), "影片已刪除");
      if (segments) insertSegments(job.id, segments);
      run("UPDATE jobs SET state='completed',percent=100 WHERE video=?", job.id);
      run(
        "DELETE FROM faqs WHERE course IN (SELECT course FROM course_videos WHERE video=?)",
        job.id,
      );
      for (const student of members(job.id))
        run(
          "INSERT INTO notices(recipient,body,link,created) VALUES(?,?,?,unixepoch())",
          student,
          "新影片可以觀看與提問了：" + job.title,
          "play:" + job.id,
        );
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  function failed(job, e) {
    console.warn("影片處理失敗", e.message);
    run(
      "UPDATE jobs SET state='failed',error=? WHERE video=?",
      /^(未辨識|無法讀取|無法轉換)/.test(e.message)
        ? e.message
        : "無法完成辨識，請檢查模型或改用字幕檔",
      job.id,
    );
  }
  let preparing = false;
  async function prepareNext() {
    if (preparing) return;
    const job = one(
      "SELECT v.* FROM videos v JOIN jobs j ON v.id=j.video WHERE j.state='queued' ORDER BY v.id LIMIT 1",
    );
    const asset =
      !job && one("SELECT * FROM assets WHERE status='處理中' ORDER BY id LIMIT 1");
    if (!job && !asset) return;
    preparing = true;
    try {
      const duration = await normalize(file((job || asset).src.slice(7)));
      if (asset) {
        run(
          "UPDATE assets SET status='待審核' WHERE id=? AND status='處理中'",
          asset.id,
        );
        if (asset.author)
          run(
            "INSERT INTO notices(recipient,body,link,created) VALUES(?,?,'review',unixepoch())",
            asset.author,
            `短片「${asset.title}」可以審核了`,
          );
      } else {
        run("UPDATE videos SET duration=? WHERE id=?", duration, job.id);
        if (one("SELECT 1 FROM segments WHERE video=?", job.id)) complete(job);
        else run("UPDATE jobs SET state='waiting' WHERE video=?", job.id);
      }
    } catch (e) {
      if (job) failed(job, e);
      else
        run(
          "UPDATE assets SET status='處理失敗',note=? WHERE id=?",
          /^無法/.test(e.message) ? e.message : "影片處理失敗，請重試",
          asset.id,
        );
    } finally {
      preparing = false;
      setImmediate(processNext);
    }
  }
  let busy = false;
  async function transcribeNext() {
    if (busy) return;
    const job = one(
      "SELECT v.* FROM videos v JOIN jobs j ON v.id=j.video WHERE j.state='waiting' ORDER BY v.id LIMIT 1",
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
      complete(job, segments);
    } catch (e) {
      failed(job, e);
    } finally {
      busy = false;
      setImmediate(processNext);
    }
  }
  // Format conversion runs beside recognition, so a long lecture never blocks a short clip.
  function processNext() {
    prepareNext();
    transcribeNext();
  }
  run(
    "UPDATE jobs SET state='queued',percent=0 WHERE state IN ('processing','waiting')",
  );
  run(
    "UPDATE batch_items SET state='失敗',error='上傳中斷，請重新選擇檔案' WHERE state='上傳中'",
  );
  cleanup();
  setImmediate(processNext);
  const usage = () => ({ used: occupied(), limit: max * 10 });
  return { begin, append, finish, path, cleanup, processNext, usage };
}
