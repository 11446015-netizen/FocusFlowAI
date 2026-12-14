import { $, api, area, badge, btn, card, checkbox, empty, esc, icon, input, modal, select, shrink, when } from "./ui.js";

const secret = (name, label, auto) =>
  input(name, label, "", "password", true, `minlength="8" autocomplete="${auto}"`);

export function authPage(view, { identities, invited }, done) {
  // A shared course can only be joined by students.
  const choices = invited ? identities.filter((u) => u.role === "學生") : identities;
  const demo = `<div class="demo"><small>快速體驗，不需密碼</small><div class="chips">${choices.map((u) => btn("switch:" + u.id, u.role + " · " + u.name, "user-round", invited ? "tint" : "outline")).join("")}</div></div>`;
  const views = {
    login: {
      title: "登入 FocusFlow",
      body:
        select("role", ["學生", "教師"], "學生", "身分") +
        input("email", "信箱", "", "email", true, 'autocomplete="username"') +
        input("password", "密碼", "", "password", true, 'autocomplete="current-password"'),
      label: "登入",
      links: btn("auth:forgot", "忘記密碼？") + btn("auth:register", "註冊學生帳號") + btn("auth:admin", "管理員入口", "shield"),
      submit: (f) => api("login", f),
    },
    admin: {
      title: "管理員登入",
      body:
        input("email", "信箱", "", "email", true, 'autocomplete="username"') +
        input("password", "密碼", "", "password", true, 'autocomplete="current-password"'),
      label: "登入管理後台",
      links: btn("auth:login", "學生與教師登入"),
      submit: (f) => api("login", { ...f, admin: true }),
    },
    register: {
      title: "註冊學生帳號",
      body:
        input("name", "姓名", "", "text", true, 'autocomplete="name"') +
        input("email", "信箱", "", "email", true, 'autocomplete="username"') +
        secret("password", "密碼（至少 8 個字元）", "new-password") +
        secret("confirm", "再輸入一次密碼", "new-password") +
        "<small>這是課堂示範網站，請勿使用其他網站的密碼。教師帳號由管理員建立。</small>",
      label: "建立帳號",
      links: btn("auth:login", "返回登入"),
      submit: (f) => api("register", f),
    },
    forgot: {
      title: "重設密碼",
      body:
        input("email", "信箱", "", "email", true, 'autocomplete="username"') +
        '<div id="mail" aria-live="polite"></div>',
      label: "寄送驗證碼",
      links: btn("auth:login", "返回登入"),
      stay: true,
      async submit(f) {
        const result = await api("requestReset", f);
        $("#mail").innerHTML =
          `<p>${esc(result.message)}</p>` +
          (result.mail
            ? card(
                `<small>模擬信箱 · 寄給 ${esc(result.mail.to)}</small><strong>FocusFlow 密碼重設驗證碼</strong><strong class="binding">${result.mail.code}</strong>`,
              )
            : "<small>示範環境不寄信。模擬信箱只會在建立帳號的瀏覽器開啟。</small>") +
          btn("resetForm:" + f.email, "我有驗證碼", "check", "tint");
      },
    },
  };
  const v = views[view];
  $("main").innerHTML =
    `<section class="auth">${card(`<h1>${v.title}</h1>${invited && view !== "admin" ? `<p class="invited">${view === "register" ? "註冊" : "登入"}後會加入「${esc(invited)}」</p>` : ""}<form id="auth">${v.body}<p class="error" role="alert"></p><button class="primary">${v.label}</button></form><div class="links">${v.links}</div>${view === "admin" ? "" : demo}`)}</section>`;
  $("#auth").onsubmit = async (e) => {
    e.preventDefault();
    const button = e.submitter;
    const error = $("#auth .error");
    error.textContent = "";
    if (button) button.disabled = true;
    try {
      await v.submit(Object.fromEntries(new FormData(e.target)));
      if (!v.stay) await done();
    } catch (problem) {
      error.textContent = problem.message;
    } finally {
      if (button) button.disabled = false;
    }
  };
}
export function resetForm(email, done) {
  modal(
    "設定新密碼",
    input("code", "六位數驗證碼", "", "text", true, 'inputmode="numeric" autocomplete="one-time-code"') +
      secret("password", "新密碼（至少 8 個字元）", "new-password") +
      secret("confirm", "再輸入一次新密碼", "new-password"),
    async (f) => {
      await api("confirmReset", { ...f, email });
      await done();
    },
    "設定新密碼",
  );
}

export const face = (me) =>
  me.pictured
    ? `<img src="/file/avatar?v=${me.version || 0}" alt="">`
    : esc(me.name[0]);
export function profileForm(me, done) {
  modal(
    "個人資料",
    `<div class="row faceRow"><b class="face">${face(me)}</b><label>更換頭像<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label></div>` +
      (me.pictured ? checkbox("clear", "移除目前頭像") : "") +
      input("name", "姓名", me.name) +
      (me.fixed
        ? `<small>${esc(me.email)} 是示範帳號，信箱與密碼固定。想試用完整功能可以登出後註冊。</small>`
        : input("email", "信箱", me.email, "email") +
          input("current", "目前密碼（變更信箱或密碼時填寫）", "", "password", false, 'autocomplete="current-password"') +
          input("password", "新密碼（不變更請留空）", "", "password", false, 'minlength="8" autocomplete="new-password"') +
          input("confirm", "再輸入一次新密碼", "", "password", false, 'autocomplete="new-password"')),
    async ({ photo, clear, ...f }) => {
      const avatar = photo?.size ? await shrink(photo, 256, true) : clear ? null : undefined;
      await api("profile", { ...f, avatar });
      await done("個人資料已更新");
    },
  );
}

// Administration -------------------------------------------------------------------
export function usersPage(state, filter) {
  const text = filter.text.trim().toLowerCase();
  const rows = state.members.filter(
    (u) =>
      (!filter.role || u.role === filter.role) &&
      (!text || (u.name + u.email).toLowerCase().includes(text)),
  );
  return `<div class="full filters"><input name="userText" type="search" placeholder="搜尋姓名或信箱" aria-label="搜尋使用者" value="${esc(filter.text)}">${select("userRole", [["", "所有身分"], "學生", "教師", "管理員"], filter.role, "身分")}${btn("quota", `提問上限：每日 ${state.limits.daily || "不限"}`, "timer", "outline")}</div>${
    rows
      .map((u) =>
        card(
          `<div class="row"><h2>${esc(u.name)}</h2>${u.enabled ? "" : badge("已停用")}</div><p>${u.role} · ${esc(u.email)}</p><small>${u.role === "教師" ? "授課 " + u.courses + " 門" : u.role === "學生" ? `修課 ${u.courses} 門 · 提問 ${u.asked} 次${u.quota === null ? "" : " · 每日上限 " + (u.quota || "不限")}` : "系統管理"}${u.created ? " · 加入於 " + when(u.created) : ""}</small>${btn("userEdit:" + u.id, "編輯", "pencil", "outline")}`,
        ),
      )
      .join("") || empty("找不到符合的使用者")
  }`;
}
export function userForm(u, self, done) {
  modal(
    u ? "編輯使用者" : "新增使用者",
    input("name", "姓名", u?.name) +
      (u
        ? `<small>${esc(u.email)}</small>`
        : input("email", "信箱", "", "email") + secret("password", "初始密碼（至少 8 個字元）", "new-password")) +
      select("role", ["學生", "教師", "管理員"], u?.role || "教師", "身分") +
      (u?.role === "學生"
        ? input("quota", "每日提問上限（留空跟隨全站，0 為不限）", u.quota ?? "", "number", false, 'min="0" max="500"')
        : "") +
      (u ? checkbox("enabled", "帳號啟用中", !!u.enabled) : "") +
      (self ? "<small>這是你目前的帳號，無法停用或變更身分。</small>" : ""),
    async (f) => {
      if (u) await api("userSave", { ...f, user: u.id, enabled: !!f.enabled });
      else await api("userCreate", f);
      await done(u ? "使用者已更新" : "帳號已建立");
    },
  );
}

const history = (r) =>
  r.log.length
    ? `<details><summary>處理歷程 ${r.log.length} 筆</summary>${r.log.map((l) => `<p>${esc(l.status)} · ${esc(l.actor)} · ${when(l.created)}${l.note ? "<br>" + esc(l.note) : ""}</p>`).join("")}</details>`
    : "";
export const reportCard = (r, admin) =>
  card(
    `<div class="row"><small>${admin ? esc(r.name) + " · " + r.role + " · " : ""}${esc(r.category)} · ${when(r.created)}</small>${badge(r.severity)}${badge(r.status)}</div><p>${esc(r.body)}</p>${
      r.files.length
        ? `<div class="shots">${r.files.map((f) => `<a href="/file/report-${f}" target="_blank" rel="noopener"><img src="/file/report-${f}" alt="回報截圖" loading="lazy"></a>`).join("")}</div>`
        : ""
    }${r.reply ? `<p class="replyText">回覆：${esc(r.reply)}</p>` : ""}${history(r)}${admin ? btn("reply:" + r.id, "處理", "pencil", "outline") : ""}`,
  );
export function reportsPage(state, filter) {
  const { categories, severities, reportStates } = state.options;
  const rows = state.reports.filter(
    (r) =>
      (!filter.category || r.category === filter.category) &&
      (!filter.severity || r.severity === filter.severity) &&
      (!filter.status || r.status === filter.status),
  );
  return `<div class="full filters">${select("category", [["", "所有分類"], ...categories], filter.category, "分類")}${select("severity", [["", "所有程度"], ...severities], filter.severity, "影響程度")}${select("status", [["", "所有狀態"], ...reportStates], filter.status, "狀態")}</div>${
    rows.map((r) => reportCard(r, true)).join("") || empty("沒有符合的回報")
  }`;
}
export function reportForm(state, done) {
  const { categories, severities } = state.options;
  modal(
    "問題回報",
    select("category", categories, "課程或影片", "分類") +
      select("severity", severities, "一般", "影響程度") +
      area("body", "遇到的狀況（請勿填寫私人資訊）", "", 600) +
      '<label>截圖（選填，最多 3 張）<input type="file" name="shots" accept="image/jpeg,image/png,image/webp" multiple></label>' +
      (state.reports.length
        ? `<h2>我的回報</h2>${state.reports.map((r) => reportCard(r, false)).join("")}`
        : ""),
    async (f, data) => {
      const files = data.getAll("shots").filter((x) => x.size);
      if (files.length > 3) throw Error("截圖最多 3 張");
      const images = [];
      for (const file of files) images.push(await shrink(file, 1600));
      await api("report", { category: f.category, severity: f.severity, body: f.body, images });
      await done("已送出，處理進度會通知你");
    },
    "送出回報",
  );
}
export const announcementsPage = (state) =>
  state.announcements
    .map((a) =>
      card(
        `<div class="row"><h2>${esc(a.title)}</h2>${a.urgent ? badge("緊急") : ""}</div><p class="lines">${esc(a.body)}</p><small>${when(a.created)} · 送達 ${a.sent} 人 · 已讀 ${a.seen} 人</small>${btn("announceRemove:" + a.id, "收回公告", "trash-2")}`,
      ),
    )
    .join("") || empty("還沒有公告。發布後會送到所有啟用中的學生。");
export function announceForm(done) {
  modal(
    "發布公告",
    input("title", "標題", "", "text", true, 'maxlength="60"') +
      area("body", "公告內容") +
      checkbox("urgent", "緊急公告，在通知中醒目顯示"),
    async (f) => {
      const { sent } = await api("announce", { ...f, urgent: !!f.urgent });
      await done(`已送達 ${sent} 位學生`);
    },
    "發布",
  );
}
export function noticeList(state) {
  return (
    (state.unread ? btn("read", "全部標為已讀", "check", "tint") : "") +
    (state.notices.length
      ? `<div id="notices">${noticeRows(state.notices)}</div>`
      : empty("目前沒有通知")) +
    (state.more ? btn("noticesMore:" + state.notices.at(-1).id, "載入更多", "history") : "")
  );
}
export const noticeRows = (rows) =>
  rows
    .map(
      (n) =>
        `<button type="button" class="notice ${n.seen ? "" : "outline"} ${n.urgent ? "urgent" : ""}" data-action="notice:${n.id}" data-link="${esc(n.link)}">${icon(n.urgent ? "circle-alert" : n.seen ? "check" : "bell")}<span>${esc(n.body)}<small>${when(n.created)}</small></span></button>`,
    )
    .join("");
