// 慢速測試：HEVC MOV 轉檔、無字幕影片中文辨識、壞檔失敗與重試。首次執行會下載 Whisper 模型。
import { spawn, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";

const dir = mkdtempSync(join(tmpdir(), "ff-media-"));
const base = "http://127.0.0.1:4394";
const mov = join(dir, "phone.mov");
const made = spawnSync(ffmpeg, ["-y", "-i", "public/1.mp4", "-t", "24", "-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1", "-c:a", "aac", mov]);
assert.equal(made.status, 0);
const server = spawn(process.execPath, ["server.mjs"], {
  env: { ...process.env, PORT: "4394", DB_FILE: join(dir, "m.sqlite"), MEDIA_DIR: join(dir, "media") },
  stdio: "ignore",
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = "";
async function api(action, values = {}) {
  const r = await fetch(base + "/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ action, ...values }),
  });
  if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
  const result = await r.json();
  assert.ok(!result.error, action + " " + result.error);
  return result;
}
async function add(course, title, bytes) {
  const { token } = await api("begin", { course, size: bytes.length });
  for (let offset = 0; offset < bytes.length; offset += 4194304) {
    const r = await fetch(base + "/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-upload": token, "x-course": String(course), "x-offset": String(offset), cookie },
      body: bytes.subarray(offset, offset + 4194304),
    });
    assert.equal(r.status, 200);
  }
  return (await api("video", { course, title, src: "/media/" + token, segments: [] })).id;
}
async function settle(id) {
  for (let i = 0; i < 600; i++) {
    const v = (await api("state")).courses[0].videos.find((v) => v.id === id);
    if (["completed", "failed"].includes(v.job.state)) return v;
    await wait(500);
  }
  throw Error("處理逾時");
}
try {
  for (let i = 0; i < 60; i++)
    try {
      await fetch(base);
      break;
    } catch {
      await wait(200);
    }
  const first = await api("state");
  await api("switch", { user: first.identities.find((u) => u.role === "教師").id });
  const course = (await api("state")).courses[0].id;
  const bytes = readFileSync(mov);
  const started = Date.now();
  const phone = await settle(await add(course, "手機錄影", bytes));
  assert.equal(phone.job.state, "completed", phone.job.error);
  assert.ok(phone.segments.length, "沒有辨識出字幕");
  assert.ok(Math.abs(phone.duration - 24) < 1.5);
  const out = Buffer.from(await (await fetch(base + phone.src, { headers: { cookie } })).arrayBuffer());
  assert.ok(out.includes("avc1"), "應轉為 H.264");
  console.log(`通過　HEVC MOV 轉檔與辨識，${Math.round((Date.now() - started) / 1000)} 秒`);
  console.log(phone.segments.map((s) => `  ${s.start.toFixed(1)} ${s.text}`).join("\n"));
  const broken = await settle(await add(course, "壞檔", bytes.subarray(0, 3000)));
  assert.equal(broken.job.state, "failed");
  assert.match(broken.job.error, /無法/);
  await api("retry", { course, video: broken.id });
  assert.equal((await settle(broken.id)).job.state, "failed");
  console.log("通過　壞檔顯示原因並可重試：" + broken.job.error);
} finally {
  server.kill();
  await new Promise((r) => server.once("exit", r));
  rmSync(dir, { recursive: true, force: true });
}
