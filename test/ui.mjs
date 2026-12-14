// node test/ui.mjs [截圖資料夾]
// 需要 Chrome 與 playwright-core。可用 PLAYWRIGHT 指定已安裝的套件路徑。
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const dir = mkdtempSync(join(tmpdir(), "ff-ui-"));
const shots = resolve(process.argv[2] || join(dir, "shots"));
mkdirSync(shots, { recursive: true });
const PORT = "4393";
const base = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ["server.mjs"], {
  env: { ...process.env, PORT, DB_FILE: join(dir, "ui.sqlite"), MEDIA_DIR: join(dir, "media") },
  stdio: "inherit",
});
const problems = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
async function person(name, viewport, mobile = false) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(name + " " + e.message));
  page.on("console", (m) => m.type() === "error" && !/400|404|ERR_FAILED/.test(m.text()) && problems.push(name + " " + m.text()));
  let count = 0;
  return Object.assign(page, {
    tap: (id) => page.locator(`[data-action="${id}"]:visible`).first().click(),
    async shot(label) {
      await page.waitForTimeout(250);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) problems.push(`${name} ${label} 橫向超出 ${wide}px`);
      await page.screenshot({ path: join(shots, `${name}-${String(++count).padStart(2, "0")}-${label}.png`) });
    },
    async as(role) {
      await page.tap("profile");
      await page.locator("dialog button", { hasText: role + " · " }).first().click();
      await page.locator(".profile small", { hasText: role }).waitFor({ state: "attached" });
      await page.locator("h1", { hasText: "總覽" }).waitFor();
    },
    go: async (name) => {
      await page.tap("page:" + name);
      await page.locator("nav .active", { hasText: name }).waitFor();
    },
    done: () => page.waitForSelector("dialog[open]", { state: "hidden" }),
  });
}
const steps = [];
const step = (name, fn) => steps.push([name, fn]);
let desk, phone;

step("學生首頁、續看、提問與引用跳轉", async () => {
  await desk.goto(base);
  await desk.locator("h1", { hasText: "登入 FocusFlow" }).waitFor();
  await desk.shot("第一次進站");
  await desk.locator(".demo button", { hasText: "學生 · " }).click();
  await desk.locator(".resume").waitFor();
  await desk.shot("學生總覽");
  await desk.locator(".resume .primary").click();
  await desk.locator("#stage video").waitFor();
  await desk.shot("學習室");
  await desk.locator(".suggestions button").first().click();
  await desk.locator(".citation").nth(1).waitFor();
  await desk.shot("比較回答");
  await desk.locator(".citation").nth(1).click();
  await desk.waitForFunction(() => document.querySelector("#stage video").currentTime > 37);
  await desk.fill("#ask textarea", "整理這堂課的重點");
  await desk.keyboard.press("Enter");
  await desk.locator(".answer details").waitFor();
  await desk.shot("整理重點");
  await desk.fill("#ask textarea", "紅燒牛肉怎麼煮");
  await desk.keyboard.press("Enter");
  await desk.locator(".refused").waitFor();
  await desk.route("**/api", (r) => (r.request().postData().includes('"ask"') ? r.abort() : r.continue()));
  await desk.fill("#ask textarea", "外鍵是什麼");
  await desk.keyboard.press("Enter");
  await desk.locator('[data-action="askRetry"]').waitFor();
  await desk.unroute("**/api");
  await desk.tap("askRetry");
  await desk.locator('[data-action="askRetry"]').waitFor({ state: "detached" });
  await desk.shot("拒答與重試");
});
step("切換堂次、上一頁、重新整理保留頁面", async () => {
  await desk.go("我的課程");
  await desk.shot("我的課程");
  await desk.locator(".lessonChoice").nth(1).click();
  await desk.locator(".lesson h1", { hasText: "SQL" }).waitFor();
  await desk.goBack();
  await desk.locator("h1", { hasText: "我的課程" }).waitFor();
  await desk.reload();
  await desk.locator("h1", { hasText: "我的課程" }).waitFor();
});
step("短影音播放", async () => {
  await desk.go("短影音");
  assert.equal(await desk.locator(".reel .poster").count(), 2);
  await desk.shot("短影音牆");
  await desk.locator(".poster").first().click();
  await desk.waitForFunction(() => document.querySelector(".player video").currentTime > 0.3);
  await desk.shot("短片播放");
  await desk.keyboard.press("Escape");
  await desk.done();
  // 關閉後移除播放器，聲音才會停
  await desk.locator("dialog video").waitFor({ state: "detached", timeout: 2000 });
  await desk.locator(".poster").nth(1).click();
  await desk.locator(".player video").waitFor();
  await desk.mouse.click(20, 400);
  await desk.done();
});
step("教師：首頁、課程、名單、統計", async () => {
  await desk.as("教師");
  await desk.shot("教師總覽");
  await desk.go("課程管理");
  await desk.shot("課程管理");
  await desk.locator('[data-action^="roster:"]').click();
  const csv = join(dir, "roster.csv");
  writeFileSync(csv, "姓名,Email,學號\n王大明,da@test.example,11446001\n壞資料,not-an-email,1\n");
  await desk.setInputFiles("[name=csv]", csv);
  await desk.click("dialog .primary");
  await desk.locator("dialog h2", { hasText: "名單匯入結果" }).waitFor();
  await desk.shot("名單匯入結果");
  await desk.tap("close");
  await desk.go("統計");
  await desk.shot("統計");
  await desk.locator('[data-action^="learner:"]').first().click();
  await desk.shot("個別學生");
  await desk.tap("close");
});
step("教師：選題、腳本、重新生成、核准、上傳、退回、發布", async () => {
  await desk.go("短影音");
  await desk.shot("選題與腳本");
  await desk.go("總覽");
  for (const round of [1, 2]) {
    await desk.locator('[data-action^="topic:"]').first().click();
    await desk.locator('[data-action="scriptFirst"]').waitFor();
    if (round === 2) {
      await desk.tap("scriptFirst");
      await desk.tap("scriptDecide:abandon");
      await desk.click("dialog .primary");
      await desk.locator("h1", { hasText: /^短影音$/ }).waitFor();
    }
    await desk.go("總覽");
    await desk.locator("h2", { hasText: "學生常問" }).waitFor();
    assert.equal(await desk.locator('button:has-text("看腳本")').count(), 0);
  }
  await desk.shot("放棄後的總覽");
  await desk.go("短影音");
  await desk.tap("scriptAuto");
  await desk.tap("scriptFirst");
  await desk.locator(".scene").first().waitFor();
  await desk.shot("腳本");
  await desk.tap("scriptRedo");
  await desk.selectOption("[name=feedback]", "先舉例再說明");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.tap("scriptEdit");
  await desk.fill("[name=title]", "主鍵外鍵一次搞懂");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.tap("scriptCopy");
  assert.match(await desk.evaluate(() => navigator.clipboard.readText()), /主鍵外鍵一次搞懂/);
  await desk.tap("scriptDecide:approve");
  await desk.locator('[data-action^="assetNew:"]').click();
  await desk.setInputFiles("[name=file]", "public/primary-key.mp4");
  await desk.check("[name=aiLabel]");
  await desk.check("[name=consent]");
  await desk.shot("上傳成品");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.locator('.tools [data-action="notices"]').click();
  await desk.tap("close");
  await desk.locator('[data-action="review"]').first().click();
  await desk.locator('[data-action^="assetReject:"]').waitFor({ timeout: 15000 });
  await desk.shot("成品審核");
  await desk.locator('[data-action^="assetReject:"]').click();
  await desk.check('[value="字幕問題"]');
  await desk.fill("[name=note]", "第 5 秒有錯字");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.tap("notices");
  await desk.locator(".notice", { hasText: "被退回" }).click();
  await desk.locator('[data-action^="assetNew:"]').click();
  await desk.setInputFiles("[name=file]", "public/inner-join.mp4");
  await desk.check("[name=aiLabel]");
  await desk.check("[name=consent]");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.locator('[data-action="review"]').first().click();
  await desk.locator('[data-action^="assetDecide:publish:"]').click({ timeout: 15000 });
  await desk.shot("發布確認");
  await desk.click("dialog .primary");
  await desk.locator("#toast", { hasText: "已發布" }).waitFor();
});
step("教師：批次上傳與紀錄、掛載", async () => {
  await desk.go("課程管理");
  await desk.locator('[data-action^="upload:"]').first().click();
  const srt = join(dir, "1.srt");
  writeFileSync(srt, "1\n00:00:00,000 --> 00:00:05,000\n交易可以保證資料一致。\n");
  await desk.setInputFiles("[name=file]", ["public/1.mp4", join(process.cwd(), "README.md")]);
  await desk.setInputFiles("[name=subtitle]", srt);
  await desk.click("dialog .primary");
  await desk.locator("dialog .error", { hasText: "成功 1 支" }).waitFor();
  await desk.tap("close");
  await desk.tap("batches");
  await desk.locator("dialog .badge", { hasText: "失敗" }).waitFor();
  await desk.shot("上傳紀錄");
  await desk.tap("close");
  await desk.tap("course");
  await desk.fill("[name=title]", "資料庫實習");
  await desk.selectOption("[name=status]", "已發布");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.locator('[data-action^="mount:"]').last().click();
  await desk.click("dialog .primary");
  await desk.done();
  await desk.locator('[data-action^="unmount:"]').waitFor();
  await desk.locator('[data-action^="preview:"]').first().click();
  await desk.locator("dialog video").waitFor();
  await desk.tap("close");
});
let link;
step("手機：分享連結加入、觀看、提問、LINE", async () => {
  await desk.locator('[data-action^="invite:"]').first().click();
  await desk.locator(".qr svg").waitFor();
  await desk.shot("分享課程");
  link = await desk.inputValue("#shareLink");
  await desk.tap("close");
  await phone.goto(link);
  await phone.locator(".invited", { hasText: "資料庫系統" }).waitFor();
  assert.equal(await phone.locator(".demo button").count(), 1, "分享連結只能用學生身分加入");
  await phone.shot("掃碼進站");
  await phone.locator(".demo button").tap();
  await phone.locator("#stage video").waitFor();
  await phone.reload();
  await phone.locator("#stage video").waitFor();
  await phone.shot("分享加入");
  await phone.locator(".suggestions button").first().tap();
  await phone.locator(".citation").first().waitFor();
  await phone.shot("手機回答");
  await phone.locator(".citation").first().tap();
  await phone.waitForFunction(() => document.querySelector("#stage video").currentTime > 24);
  const box = await phone.locator("#stage").boundingBox();
  assert.ok(box.y >= 0 && box.y < 600, "點引用後畫面回到影片");
  for (const name of ["總覽", "我的課程", "短影音", "收藏"]) {
    await phone.go(name);
    await phone.shot(name);
  }
  assert.equal(await phone.locator("nav button").count(), 6);
  await phone.go("我的課程");
  await phone.locator('[data-action^="askLine:"]').first().tap();
  await phone.shot("詢問助教");
  await phone.locator("dialog .primary").tap();
  await phone.locator("#lineAsk").waitFor();
  await phone.tap("unbind");
  await phone.tap("lineCode");
  await phone.locator('[data-action^="fillCode:"]').tap();
  await phone.locator("dialog .primary").tap();
  await phone.done();
  await phone.tap("lineSelect");
  await phone.locator('[data-action^="lineCourse:"]').first().tap();
  await phone.done();
  for (const q of ["主鍵和外鍵有什麼差別？", "後者能舉例嗎？"]) {
    await phone.fill("#lineAsk input", q);
    await phone.locator("#lineAsk button").tap();
    await phone.locator("#lineMessages .question", { hasText: q }).waitFor();
  }
  await phone.shot("LINE");
});
step("手機：回報附圖、教師與管理員頁面不超出寬度", async () => {
  await phone.tap("report");
  await phone.fill("dialog [name=body]", "字幕被控制列擋住");
  await phone.setInputFiles("[name=shots]", "public/0.jpg");
  await phone.shot("回報");
  await phone.locator("dialog .primary").tap();
  await phone.done();
  for (const role of ["教師", "管理員"]) {
    await phone.as(role);
    const names = await phone.locator("nav button").allInnerTexts();
    for (const name of names.map((n) => n.trim())) {
      await phone.go(name);
      await phone.shot(role + name);
    }
  }
  await phone.go("回報");
  await phone.locator(".shots img").waitFor();
});
step("管理員：首頁、影片、使用者、回報、公告", async () => {
  await desk.as("學生");
  await desk.tap("report");
  await desk.fill("dialog [name=body]", "影片播放時字幕太小");
  await desk.selectOption("dialog [name=severity]", "嚴重");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.as("管理員");
  await desk.shot("管理員總覽");
  await desk.go("課程管理");
  await desk.tap("courseTab:全部影片");
  await desk.shot("全部影片");
  await desk.go("使用者");
  await desk.fill("[name=userText]", "小宇");
  assert.equal(await desk.locator('[data-action^="userEdit:"]').count(), 1);
  await desk.fill("[name=userText]", "");
  await desk.shot("使用者");
  await desk.locator('[data-action^="userEdit:"]').first().click();
  await desk.fill("[name=quota]", "8");
  await desk.shot("編輯使用者");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.go("回報");
  await desk.locator('[data-action^="reply:"]').first().click();
  await desk.fill("[name=reply]", "已調整字幕大小");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.shot("回報");
  await desk.go("公告");
  await desk.tap("announce");
  await desk.fill("[name=title]", "週四下午維護");
  await desk.fill("[name=body]", "維護期間無法觀看影片。");
  await desk.check("[name=urgent]");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.shot("公告");
  await desk.as("學生");
  await desk.tap("notices");
  await desk.shot("通知中心");
  await desk.tap("close");
});
step("YouTube 進度、提問上限、拖曳上傳", async () => {
  // A stand-in for the embedded player that speaks the same postMessage protocol.
  await desk.context().route("https://www.youtube-nocookie.com/**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<script>addEventListener("message",(e)=>{if(JSON.parse(e.data).event!=="listening")return;
        const tell=(info)=>parent.postMessage(JSON.stringify({event:"infoDelivery",info}),"*");
        tell({duration:100,currentTime:0,playerState:-1});tell({playerState:1});
        setTimeout(()=>tell({currentTime:40}),100);setTimeout(()=>tell({currentTime:85}),1500)})</script>`,
    }),
  );
  await desk.as("教師");
  await desk.go("課程管理");
  await desk.locator('[data-action^="upload:"]').first().click();
  const data = await desk.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["x"], "拖曳.mp4", { type: "video/mp4" }));
    return d;
  });
  await desk.dispatchEvent(".drop", "dragover", { dataTransfer: data });
  await desk.locator(".drop.over").waitFor();
  await desk.setInputFiles("[name=file]", ["public/1.mp4", "public/0.mp4"]);
  await desk.locator(".drop strong", { hasText: "1.mp4、0.mp4" }).waitFor();
  await desk.shot("拖曳上傳");
  await desk.setInputFiles("[name=file]", []);
  await desk.fill("[name=title]", "YouTube 教材");
  await desk.fill("[name=link]", "https://youtu.be/abcdefghijk");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.as("學生");
  await desk.go("我的課程");
  await desk.locator(".lessonChoice", { hasText: "YouTube 教材" }).click();
  await desk.locator("#toast", { hasText: "完成這堂課了" }).waitFor();
  await desk.go("我的課程");
  await desk.locator(".lessonChoice", { hasText: "YouTube 教材" }).getByText("已完成").waitFor();
  await desk.as("管理員");
  await desk.go("使用者");
  await desk.tap("quota");
  await desk.fill("[name=monthly]", "1");
  await desk.shot("提問上限");
  await desk.click("dialog .primary");
  await desk.done();
  await desk.as("學生");
  await desk.go("學習室");
  await desk.locator("#quota", { hasText: "這個月還可問 0 次" }).waitFor();
  await desk.fill("#ask textarea", "什麼是主鍵");
  await desk.keyboard.press("Enter");
  await desk.locator(".answer .error", { hasText: "這個月的 1 次提問已用完" }).waitFor();
});
step("登出、註冊、重設密碼、管理員入口", async () => {
  await phone.as("學生");
  await phone.tap("profile");
  await phone.shot("帳號");
  await phone.tap("logout");
  await phone.locator("#auth").waitFor();
  await phone.shot("登入");
  await phone.tap("auth:register");
  await phone.fill("[name=name]", "測試同學");
  await phone.fill("[name=email]", "phone@test.example");
  await phone.fill("[name=password]", "first-pass");
  await phone.fill("[name=confirm]", "first-pass");
  await phone.shot("註冊");
  await phone.locator("#auth .primary").tap();
  await phone.locator("h2", { hasText: "歡迎" }).waitFor();
  await phone.shot("新帳號首頁");
  await phone.tap("joinDemo");
  await phone.locator("#stage video").waitFor();
  await phone.reload();
  await phone.locator("#stage video").waitFor();
  await phone.shot("加入示範課程");
  await phone.tap("profile");
  await phone.tap("profileEdit");
  await phone.setInputFiles("[name=photo]", "public/0.jpg");
  await phone.locator("dialog .primary").tap();
  await phone.done();
  await phone.locator(".profile img").waitFor();
  await phone.tap("profile");
  await phone.tap("logout");
  await phone.tap("auth:forgot");
  await phone.fill("[name=email]", "phone@test.example");
  await phone.locator("#auth .primary").tap();
  const code = await phone.locator(".binding").innerText();
  await phone.shot("模擬信箱");
  await phone.locator('[data-action^="resetForm:"]').tap();
  await phone.fill("dialog [name=code]", code);
  await phone.fill("dialog [name=password]", "second-pass");
  await phone.fill("dialog [name=confirm]", "second-pass");
  await phone.locator("dialog .primary").tap();
  await phone.done();
  await phone.fill("[name=email]", "phone@test.example");
  await phone.fill("[name=password]", "wrong-pass");
  await phone.locator("#auth .primary").tap();
  await phone.locator("#auth .error", { hasText: "還可以嘗試 4 次" }).waitFor();
  await phone.fill("[name=password]", "second-pass");
  await phone.locator("#auth .primary").tap();
  await phone.locator("h1", { hasText: "總覽" }).waitFor();
  await desk.goto(base + "admin");
  await desk.locator("h1", { hasText: "管理員登入" }).waitFor();
  await desk.fill("[name=email]", "admin@example.com");
  await desk.fill("[name=password]", "focus1234");
  await desk.click("#auth .primary");
  await desk.locator("h2", { hasText: "服務狀態" }).waitFor();
});

let failed = 0;
try {
  desk = await person("桌機", { width: 1366, height: 820 });
  phone = await person("手機", { width: 390, height: 844 }, true);
  for (let i = 0; i < 60; i++)
    try {
      await fetch(base);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  for (const [name, fn] of steps)
    try {
      await fn();
      console.log("通過　" + name);
    } catch (error) {
      failed++;
      console.log("失敗　" + name + "\n" + error.message.split("\n").slice(0, 5).join("\n"));
      await desk.screenshot({ path: join(shots, "失敗-桌機-" + failed + ".png") });
      await phone.screenshot({ path: join(shots, "失敗-手機-" + failed + ".png") });
      break;
    }
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => server.once("exit", r));
  if (problems.length) console.log("問題\n" + [...new Set(problems)].join("\n"));
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed || problems.length ? 1 : 0);
