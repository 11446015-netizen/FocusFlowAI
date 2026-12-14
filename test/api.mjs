// Runs the real server on its own port, database and media folder. K's data is never touched.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "ff-api-"));
const DB_FILE = join(dir, "test.sqlite");
const PORT = process.env.TEST_PORT || "4391";
const base = `http://127.0.0.1:${PORT}`;
if (process.argv[2]) copyFileSync(process.argv[2], DB_FILE);
const server = spawn(process.execPath, ["server.mjs"], {
  env: { ...process.env, PORT, DB_FILE, MEDIA_DIR: join(dir, "media") },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Browser {
  async raw(action, values = {}) {
    const r = await fetch(base + "/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: this.cookie || "" },
      body: JSON.stringify({ action, ...values }),
    });
    const set = r.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return r.json();
  }
  async do(action, values) {
    const result = await this.raw(action, values);
    assert.ok(!result.error, action + "：" + result.error);
    return result;
  }
  async fails(pattern, action, values) {
    const result = await this.raw(action, values);
    assert.match(String(result.error), pattern, action);
  }
  async as(role) {
    const { identities } = await this.do("state");
    await this.do("switch", { user: identities.find((u) => u.role === role).id });
    return this.do("state");
  }
  get(path, headers = {}) {
    return fetch(base + path, { headers: { cookie: this.cookie || "", ...headers } });
  }
  async upload(course, bytes) {
    const { token } = await this.do("begin", { course, size: bytes.length });
    const r = await fetch(base + "/upload", {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        "x-upload": token,
        "x-course": String(course),
        "x-offset": "0",
        cookie: this.cookie,
      },
      body: bytes,
    });
    assert.equal(r.status, 200);
    return "/media/" + token;
  }
}
const steps = [];
const step = (name, fn) => steps.push([name, fn]);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
).toString("base64");
const a = new Browser(),
  b = new Browser();
let course, state;

step("第一次進站先看到登入畫面，再選示範身分", async () => {
  const first = await a.do("state");
  assert.equal(first.guest, true);
  assert.equal(first.me, undefined, "登入前沒有任何人的資料");
  assert.equal(first.identities.length, 3);
  await a.fails(/請先登入/, "dashboard");
  state = await a.as("學生");
  assert.equal(state.me.role, "學生");
  assert.equal(state.me.space, undefined);
  assert.equal(state.members.length, 0, "學生看不到其他人的資料");
  course = state.courses[0].id;
  const home = await a.do("dashboard");
  assert.equal(home.progress[0].total, 2);
  assert.equal(home.daily.length, 7);
});
step("問答、比較、整理、追問、拒答", async () => {
  const video = state.courses[0].videos[0].id;
  const ask = async (question, thread = "t1") => {
    await a.do("ask", { course, question, thread, video });
    return (await a.do("state")).courses[0].questions.at(-1);
  };
  let q = await ask("主鍵和外鍵有什麼差別？");
  assert.equal(JSON.parse(q.citations).length, 2);
  q = await ask("後者能舉例嗎？");
  assert.match(q.answer, /選課表/);
  q = await ask("整理這堂課的重點", "t2");
  assert.equal(JSON.parse(q.citations).length, 6);
  q = await ask("整門課的大綱", "t3");
  assert.match(q.answer, /【SQL 查詢基礎】/);
  q = await ask("紅燒牛肉怎麼煮", "t4");
  assert.equal(q.state, "refused");
  assert.match(q.answer, /資料不足/);
  q = await ask("主鍵和外鍵有什麼差別", "t5");
  assert.equal(q.cached, 1, "相同問題重用常見問題");
});
step("觀看進度與續看", async () => {
  const video = state.courses[0].videos[0].id;
  await a.do("open", { course, video });
  await a.do("progress", { course, video, position: 30, duration: 78.4, done: 0, saved: 1 });
  const home = await a.do("dashboard");
  assert.equal(home.resume[0].percent, 38);
});
step("註冊、登出、鎖定、重設密碼、跨裝置登入", async () => {
  await a.do("logout");
  assert.ok((await a.do("state")).guest);
  await a.fails(/先登入/, "dashboard");
  await a.fails(/至少 8/, "register", { name: "小明", email: "ming@test.example", password: "short", confirm: "short" });
  await a.do("register", { name: "小明", email: "ming@test.example", password: "first-pass", confirm: "first-pass" });
  assert.equal((await a.do("state")).me.name, "小明");
  await b.do("state");
  await b.fails(/已經註冊/, "register", { name: "x", email: "ming@test.example", password: "first-pass", confirm: "first-pass" });
  await b.fails(/身分與帳號不符/, "login", { email: "ming@test.example", password: "first-pass", role: "教師" });
  for (let i = 4; i; i--)
    await b.fails(new RegExp(i + " 次"), "login", { email: "ming@test.example", password: "wrong-pass", role: "學生" });
  await b.fails(/鎖定/, "login", { email: "ming@test.example", password: "wrong-pass", role: "學生" });
  await b.fails(/分鐘後/, "login", { email: "ming@test.example", password: "first-pass", role: "學生" });
  const other = await b.do("requestReset", { email: "ming@test.example" });
  assert.equal(other.mail, undefined, "別的瀏覽器看不到模擬信箱");
  await a.fails(/一分鐘/, "requestReset", { email: "ming@test.example" });
  await b.do("requestReset", { email: "nobody@test.example" });
});
step("沒有分享連結也能加入示範課程", async () => {
  const solo = new Browser();
  await solo.do("state");
  await solo.fails(/請先登入/, "joinDemo");
  await solo.do("register", { name: "小安", email: "an@test.example", password: "first-pass", confirm: "first-pass" });
  const before = await solo.do("state");
  assert.equal(before.courses.length, 0);
  assert.equal(before.demo, "資料庫系統");
  const { id } = await solo.do("joinDemo");
  const after = await solo.do("state");
  assert.deepEqual(after.courses.map((c) => [c.id, c.videos.length]), [[id, 2]]);
  assert.equal(after.demo, undefined);
  await solo.fails(/沒有可加入/, "joinDemo");
  await solo.do("ask", { course: id, question: "什麼是主鍵？", thread: "t1" });
  await solo.as("教師");
  assert.equal((await solo.do("state")).demo, undefined);
  await solo.fails(/沒有可加入/, "joinDemo");
  await solo.do("course", { course: id, title: "資料庫系統", description: "", status: "草稿" });
  await solo.do("logout");
  await solo.do("login", { email: "an@test.example", password: "first-pass", role: "學生" });
  assert.equal((await solo.do("state")).demo, undefined, "草稿課程不開放加入");
  await solo.fails(/沒有可加入/, "joinDemo");
});
step("重設後可從另一台裝置登入同一帳號", async () => {
  const c = new Browser();
  await c.do("state");
  await c.do("logout");
  await c.do("register", { name: "小華", email: "hua@test.example", password: "first-pass", confirm: "first-pass" });
  const { mail } = await c.do("requestReset", { email: "hua@test.example" });
  await c.fails(/不正確/, "confirmReset", { email: "hua@test.example", code: "000000", password: "second-pass", confirm: "second-pass" });
  await c.do("confirmReset", { email: "hua@test.example", code: mail.code, password: "second-pass", confirm: "second-pass" });
  assert.ok((await c.do("state")).guest, "重設後需重新登入");
  const phone = new Browser();
  await phone.do("state");
  await phone.do("login", { email: "hua@test.example", password: "second-pass", role: "學生" });
  const s = await phone.do("state");
  assert.equal(s.me.name, "小華");
  // 在別台裝置登入時，只能切換那台裝置自己教室的示範身分
  const mine = (await c.do("state")).identities.map((u) => u.id);
  assert.ok(s.identities.every((u) => !mine.includes(u.id)));
  await phone.fails(/無法執行/, "switch", { user: mine[0] });
  await phone.fails(/目前密碼/, "profile", { name: "小華", email: "hua@test.example", current: "x", password: "third-pass", confirm: "third-pass" });
  await phone.do("profile", { name: "小華二", email: "hua@test.example", avatar: png });
  assert.equal((await phone.get("/file/avatar")).headers.get("content-type"), "image/png");
  assert.equal((await b.get("/file/avatar")).status, 404);
  await phone.fails(/JPEG/, "profile", { name: "小華", email: "hua@test.example", avatar: Buffer.from("<svg>").toString("base64") });
});
step("管理員入口分流與使用者維護", async () => {
  await a.do("logout");
  await a.fails(/管理員入口/, "login", { email: "admin@example.com", password: "focus1234", role: "教師" });
  await a.fails(/僅供管理員/, "login", { email: "teacher@example.com", password: "focus1234", admin: true });
  await a.do("login", { email: "admin@example.com", password: "focus1234", admin: true });
  const s = await a.do("state");
  const ming = s.members.find((u) => u.name === "小明");
  await a.do("userSave", { user: ming.id, name: "王小明", role: "學生", enabled: true, quota: "2" });
  const teacher = s.members.find((u) => u.role === "教師");
  await a.fails(/改派/, "userSave", { user: teacher.id, name: "陳老師", role: "學生", enabled: true });
  await a.fails(/無法停用自己/, "userSave", { user: s.me.id, name: "管理員", role: "管理員", enabled: false });
  await a.do("userCreate", { name: "李老師", email: "li@test.example", role: "教師", password: "teacher-pass" });
  const li = (await a.do("state")).members.find((u) => u.name === "李老師");
  await a.fails(/授課教師/, "course", { title: "資料結構", description: "", status: "草稿" });
  const { id } = await a.do("course", { title: "資料結構", description: "", status: "已發布", teacher: li.id });
  const d = await a.do("dashboard");
  assert.ok(d.events.length && d.services.length === 5);
  assert.ok(!JSON.stringify(d).includes((a.cookie || "").slice(3)));
  // 教師只看得到自己的課
  await a.as("教師");
  assert.ok(!(await a.do("state")).courses.some((c) => c.id === id));
  await a.fails(/權限/, "course", { course: id, title: "x", status: "草稿" });
  await a.fails(/權限/, "userSave", { user: ming.id, name: "x", role: "管理員", enabled: true });
});
step("名單匯入逐筆回報、提問上限", async () => {
  const r = await a.do("enroll", {
    course,
    rows: [
      { line: 2, name: "王小明", email: "ming@test.example" },
      { line: 3, name: "新生", email: "new@test.example", number: "11446099" },
      { line: 4, email: "bad-email" },
      { line: 5, email: "teacher@example.com" },
      { line: 6, email: "new@test.example" },
      { line: 7, email: "student@example.com" },
    ],
  });
  assert.equal(r.joined, 1);
  assert.equal(r.created, 1);
  assert.deepEqual(r.skipped.map((s) => s.line), [4, 5, 6, 7]);
  const phone = new Browser();
  await phone.do("state");
  await phone.do("login", { email: "new@test.example", password: "11446099", role: "學生" });
  assert.equal((await phone.do("state")).courses[0].id, course);
  const locked = new Browser();
  await locked.do("state");
  await locked.fails(/分鐘後/, "login", { email: "ming@test.example", password: "first-pass", role: "學生" });
  const learners = await a.do("learners", { course });
  assert.ok(learners.some((u) => u.name === "林小晴" && u.percent === 19));
});
step("每月與全站提問上限", async () => {
  await a.as("管理員");
  const { limits } = await a.do("state");
  assert.deepEqual([limits.daily, limits.monthly, limits.total], [20, 300, 5000]);
  await a.fails(/每月上限/, "siteQuota", { daily: 20, monthly: -1, total: 5000 });
  const ask = { question: "什麼是主鍵？", thread: "quota" };
  for (const [values, message] of [
    [{ daily: 0, monthly: 1, total: 0 }, /這個月的 1 次/],
    [{ daily: 0, monthly: 0, total: 1 }, /全站這個月/],
  ]) {
    await a.as("管理員");
    await a.do("siteQuota", values);
    await a.as("學生");
    const s = await a.do("state");
    assert.equal(s.quota.left, 0);
    await a.fails(message, "ask", { course: s.courses[0].id, ...ask });
  }
  await a.fails(/權限|./, "siteQuota", { daily: 0, monthly: 0, total: 0 });
  await a.as("管理員");
  await a.do("siteQuota", { daily: 20, monthly: 300, total: 5000 });
  await a.as("教師");
});
step("掛載、解除、刪課時保留仍在使用的影片", async () => {
  const { id } = await a.do("course", { title: "資料庫實習", description: "", status: "已發布" });
  const video = state.courses[0].videos[1].id;
  await a.do("mount", { course: id, video });
  await a.fails(/已有此影片/, "mount", { course: id, video });
  await a.fails(/掛載教材/, "removeVideo", { course: id, video });
  await a.do("unmount", { course: id, video });
  const { id: source } = await a.do("course", { title: "暫時", description: "", status: "草稿" });
  const { id: yt } = await a.do("video", { course: source, title: "外部", src: "yt:abcdefghijk", segments: [] });
  await a.do("mount", { course: id, video: yt });
  await a.do("removeCourse", { course: source });
  const kept = (await a.do("state")).courses.find((c) => c.id === id);
  assert.equal(kept.videos[0].id, yt);
  assert.equal(kept.videos[0].mounted, 0);
});
step("批次歷史與影片處理", async () => {
  const bytes = readFileSync("public/primary-key.mp4");
  const { items } = await a.do("batch", { course, titles: ["第一支", "第二支"] });
  const src = await a.upload(course, bytes);
  await a.do("video", { course, title: "第一支", src, item: items[0], segments: [{ title: "測試", text: "測試字幕", start: 0, end: 5 }] });
  await a.do("batchFail", { course, item: items[1], error: "檔案過大" });
  for (let i = 0; i < 40; i++) {
    const [batch] = await a.do("batches");
    if (batch.items[0].job === "completed") break;
    await wait(250);
  }
  const [batch] = await a.do("batches");
  assert.equal(batch.items[0].job, "completed");
  assert.equal(batch.items[1].state, "失敗");
  assert.equal((await a.get(src, { range: "bytes=0-99" })).status, 206);
  assert.equal((await b.get(src)).status, 404, "其他教室看不到影片");
  await a.do("removeVideo", { course, video: batch.items[0].video });
  assert.equal((await a.get(src)).status, 404);
});
step("短影音：選題、凍結證據、版本、送審、退回、發布", async () => {
  const s = await a.do("studio", { course });
  assert.match(s.topics[0].title, /主鍵/);
  assert.ok(s.topics[0].people >= 4);
  assert.ok(s.gaps.some((g) => /期中考/.test(g.question)));
  const top = s.topics[0].key;
  const listed = async () => (await a.do("studio", { course })).topics.find((t) => t.key === top).script;
  const { id: peek } = await a.do("scriptCreate", { course, topic: top });
  assert.equal(await listed(), null, "只開啟主題不算建立腳本");
  const { id: first } = await a.do("scriptCreate", { course, topic: top });
  await a.fails(/./, "script", { id: peek });
  await a.do("scriptGenerate", { id: first });
  assert.equal(await listed(), first);
  await a.do("scriptStatus", { id: first, decision: "abandon" });
  assert.equal(await listed(), null, "放棄後可重新建立");
  assert.equal((await a.do("studio", { course })).scripts.length, 0, "放棄的腳本不列出");
  const { id } = await a.do("scriptCreate", { course });
  await a.do("scriptGenerate", { id });
  await a.fails(/已經有腳本/, "scriptCreate", { course, topic: top });
  await a.fails(/調整/, "scriptGenerate", { id });
  await a.do("scriptGenerate", { id, feedback: "太長了" });
  let script = await a.do("script", { id });
  assert.equal(script.versions.length, 2);
  assert.ok(script.versions[0].content.total < script.versions[1].content.total);
  for (const scene of script.versions[1].content.scenes.filter((x) => x.source !== null))
    assert.ok(script.evidence[scene.source].text.replace(/\s/g, "").includes(scene.narration.slice(0, 12)));
  await a.do("scriptEdit", { id, version: 2, title: "主鍵與外鍵", lines: script.versions[0].content.scenes.map((x) => x.narration) });
  await a.fails(/新版本/, "scriptEdit", { id, version: 2, title: "x", lines: [] });
  const src = await a.upload(course, readFileSync("public/primary-key.mp4"));
  const asset = { course, script: id, src, title: "測試短片", description: "", aiLabel: true, consent: true };
  await a.fails(/先核准/, "assetSubmit", asset);
  await a.do("scriptStatus", { id, decision: "approve" });
  await a.fails(/無法再修改/, "scriptGenerate", { id, feedback: "太長了" });
  await a.fails(/勾選/, "assetSubmit", { ...asset, consent: false });
  const { id: assetId } = await a.do("assetSubmit", asset);
  for (let i = 0; i < 40; i++) {
    if ((await a.do("reviews")).find((x) => x.id === assetId).status === "待審核") break;
    await wait(250);
  }
  await a.as("學生");
  assert.equal((await a.get(src)).status, 404, "審核前學生看不到");
  assert.ok(!(await a.do("wall", {})).items.some((x) => x.id === assetId));
  await a.fails(/權限/, "assetReview", { id: assetId, decision: "publish" });
  await a.as("教師");
  await a.fails(/理由/, "assetReview", { id: assetId, decision: "reject", reasons: [] });
  await a.do("assetReview", { id: assetId, decision: "reject", reasons: ["字幕問題"], note: "第 5 秒錯字" });
  assert.match((await a.do("state")).notices[0].body, /退回：字幕問題。第 5 秒錯字/);
  await a.fails(/已由其他人處理/, "assetReview", { id: assetId, decision: "publish" });
  const src2 = await a.upload(course, readFileSync("public/inner-join.mp4"));
  const { id: again } = await a.do("assetSubmit", { ...asset, src: src2 });
  for (let i = 0; i < 40; i++) {
    if ((await a.do("reviews")).find((x) => x.id === again).status === "待審核") break;
    await wait(250);
  }
  await a.do("assetReview", { id: again, decision: "publish" });
  await a.as("學生");
  const wall = await a.do("wall", {});
  assert.equal(wall.items[0].id, again);
  assert.equal((await a.get(src2, { range: "bytes=0-9" })).status, 206);
  await a.do("viewShort", { id: again });
});
step("LINE 模擬、撤銷修課同步清除範圍", async () => {
  const { code } = await a.do("lineCode");
  await a.do("bind", { code });
  await a.do("lineCourse", { course });
  const { line, me } = await a.do("state");
  await a.do("ask", { course, question: "什麼是外鍵？", thread: line.thread });
  await a.as("教師");
  await a.do("revoke", { course, user: me.id });
  const after = await a.as("學生");
  assert.equal(after.line.course, null);
  assert.equal(after.courses.filter((c) => c.id === course).length, 0);
  await a.fails(/權限/, "ask", { course, question: "什麼是外鍵？", thread: "x" });
  assert.equal((await a.get("/media/00000000-0000-0000-0000-000000000000")).status, 404);
});
step("分享連結加入", async () => {
  await a.as("教師");
  const { token, qr } = await a.do("invite", { course, origin: "https://example.test" });
  assert.match(qr, /^<svg/);
  const guest = new Browser();
  assert.equal((await guest.do("state", { invite: token })).invited, "資料庫系統");
  assert.equal((await guest.do("state", { invite: "x" })).invited, undefined);
  await guest.fails(/請先登入/, "join", { token });
  await b.as("學生");
  await b.do("join", { token });
  assert.ok((await b.do("state")).courses.some((c) => c.id === course));
});
step("回報附圖、處理歷程、公告與未讀數", async () => {
  await a.as("學生");
  await a.do("report", { category: "AI 問答", severity: "嚴重", body: "回答沒有出現", images: [png] });
  const own = (await a.do("state")).reports[0];
  assert.equal((await a.get("/file/report-" + own.files[0])).status, 200);
  assert.equal((await b.get("/file/report-" + own.files[0])).status, 404);
  await a.as("管理員");
  await a.do("reply", { id: own.id, status: "處理中", reply: "正在確認" });
  await a.do("reply", { id: own.id, status: "已解決", reply: "" });
  const { sent } = await a.do("announce", { title: "停機通知", body: "週五晚間維護", urgent: true });
  assert.ok(sent >= 6);
  const s = await a.as("學生");
  assert.equal(s.reports[0].log.length, 2);
  assert.equal(s.notices[0].urgent, 1);
  const { unread } = s;
  await a.do("read", { id: s.notices[0].id });
  assert.equal((await a.do("state")).unread, unread - 1);
  const admin = await a.as("管理員");
  await a.do("announceRemove", { id: admin.announcements[0].id });
  assert.ok(!(await a.as("學生")).notices.some((n) => /停機/.test(n.body)));
});

let failed = 0;
try {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(base);
      break;
    } catch {
      await wait(200);
    }
  }
  for (const [name, fn] of steps) {
    try {
      await fn();
      console.log("通過　" + name);
    } catch (error) {
      failed++;
      console.log("失敗　" + name + "\n" + error.stack.split("\n").slice(0, 6).join("\n"));
    }
  }
} finally {
  server.kill();
  await new Promise((r) => server.once("exit", r));
  rmSync(dir, { recursive: true, force: true });
}
if (/Error/.test(log)) console.log(log.slice(0, 3000));
process.exit(failed ? 1 : 0);
