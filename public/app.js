import { $, api, area, badge, btn, card, checkbox, discard, dropzone, empty, esc, icon, input, modal, select, sendVideo, showError, time, toast, uid, when } from "./ui.js";
import * as home from "./home.js";
import * as studio from "./studio.js";
import * as account from "./account.js";

const dialog = $("dialog");
let state,
  course,
  video,
  student,
  admin,
  thread,
  page = "總覽",
  tab = "影片清單",
  data = null,
  script = null,
  studioTab = "make",
  courseTab = "課程",
  statCourse = null,
  waiting = null,
  objectURL,
  clipEnd,
  playingClip = false,
  tracked = null,
  invite = null;
const userFilter = { text: "", role: "" };
const reportFilter = { category: "", severity: "", status: "" };

const menu = () =>
  student
    ? {
        總覽: "house",
        學習室: "book-open",
        我的課程: "library",
        短影音: "clapperboard",
        收藏: "bookmark",
        LINE: "messages-square",
      }
    : {
        總覽: "house",
        課程管理: "library",
        短影音: "clapperboard",
        統計: "chart-column",
        ...(admin ? { 使用者: "users", 回報: "flag", 公告: "megaphone" } : {}),
      };

async function load() {
  state = await api("state", { invite });
  if (state.guest) return;
  student = state.me.role === "學生";
  admin = state.me.role === "管理員";
  course = state.courses.find((c) => c.id === course?.id) || state.courses[0];
  video = course?.videos.find((v) => v.id === video?.id) || course?.videos[0];
  if (student && !thread)
    thread =
      course?.questions.findLast((q) => !q.thread.startsWith("line-"))
        ?.thread || uid();
  if (page !== "腳本" && !menu()[page]) page = "總覽";
  if (student && !video && page === "學習室") page = "我的課程";
}
// Pages beyond the shared state fetch their own rows.
async function fetchPage() {
  data = null;
  if (page === "總覽") data = await api("dashboard");
  if (page === "短影音") {
    if (student) data = await api("wall");
    else if (studioTab === "review") data = await api("reviews");
    else if (selected()) data = await api("studio", { course: selected().id });
  }
  if (page === "統計" && selected()) {
    const values = { course: selected().id };
    const [learners, topics] = await Promise.all([
      api("learners", values),
      api("studio", values),
    ]);
    data = { learners, studio: topics };
  }
  if (page === "腳本" && script) {
    const { shown } = script;
    script = await api("script", { id: script.id });
    script.shown = script.versions.some((v) => v.version === shown) ? shown : null;
  }
}
const selected = () =>
  state.courses.find((c) => c.id === statCourse) || state.courses[0];
async function refresh() {
  await load();
  if (state.guest) return render();
  await fetchPage();
  render();
}
async function open(name, push = true) {
  page = name;
  if (push && history.state?.page !== name) history.pushState({ page: name }, "");
  if (!student && page === "腳本") sessionStorage.removeItem("page");
  else sessionStorage.setItem("page", name);
  await fetchPage();
  render();
  if (push) scrollTo(0, 0);
}
addEventListener("popstate", (e) => {
  if (state?.guest) return;
  if (dialog.open) dialog.close();
  const name = e.state?.page || "總覽";
  open(menu()[name] ? name : "總覽", false).catch(showError);
});
async function mutate(action, values, message = "已儲存") {
  const result = await api(action, values);
  if (dialog.open) dialog.close();
  await refresh();
  toast(message);
  return result;
}
const finish = async (message) => {
  if (dialog.open) dialog.close();
  await refresh();
  toast(message);
};
async function enterRoom() {
  if (dialog.open) dialog.close();
  course = video = thread = waiting = script = null;
  page = "總覽";
  if (location.pathname === "/admin") {
    await load();
    if (!state.guest && !admin) history.replaceState(null, "", "/");
  }
  await load();
  await joinInvite();
  if (!state.guest) stayHere();
  await refresh();
}
// Reloading or going back returns to the page shown after signing in or joining.
function stayHere() {
  history.replaceState({ page }, "");
  sessionStorage.setItem("page", page);
}
// A shared link waits here until someone is signed in.
async function joinInvite() {
  if (!invite || state.guest) return;
  const token = invite;
  invite = null;
  history.replaceState(null, "", location.pathname);
  try {
    await joined(await api("join", { token }));
  } catch (error) {
    toast(error.message);
  }
}
async function joined(result) {
  course = { id: result.id };
  video = thread = null;
  page = "學習室";
  await load();
  toast("已加入 " + course.title);
}

function header() {
  const brand = `<strong class="brand"><i>▶</i>FocusFlow<span>AI</span></strong>`;
  if (state.guest) {
    $("header").innerHTML = `<div class="wrap">${brand}</div>`;
    return;
  }
  const current = page === "腳本" ? "短影音" : page;
  $("header").innerHTML =
    `<div class="wrap">${brand}
 <nav>${Object.entries(menu())
   .map(([name, symbol]) =>
     btn("page:" + name, name, symbol, current === name ? "active" : ""),
   )
   .join("")}</nav>
 <div class="tools">${admin ? "" : btn("report", "", "circle-help", "", "問題回報")}<button type="button" data-action="notices" title="通知" aria-label="通知，${state.unread} 則未讀" class="${state.unread ? "unread" : ""}">${icon("bell")}${state.unread ? `<em>${state.unread > 99 ? "99+" : state.unread}</em>` : ""}</button>
 <button class="profile" data-action="profile" title="帳號"><b class="face">${account.face(state.me)}</b><span>${esc(state.me.name)}<small>${state.me.role}${state.me.fixed ? " · 示範身分" : ""}</small></span>${icon("chevron-down")}</button></div></div>`;
  const nav = $("nav"),
    active = $("nav .active");
  if (active) nav.scrollLeft = active.offsetLeft - nav.clientWidth / 2;
}
function login(view = location.pathname === "/admin" ? "admin" : "login") {
  account.authPage(view, state, enterRoom);
}
function render(deferVideo = false) {
  header();
  clipEnd = null;
  playingClip = false;
  if (objectURL) {
    URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  if (state.guest) return login();
  if (page === "LINE" && student) return renderLine();
  if (page === "學習室" && video) {
    $("main").innerHTML =
      `<div class="crumb">${btn("page:我的課程", "我的課程")}${icon("chevron-right")}<span>${esc(course.title)}</span>${icon("chevron-right")}<button class="lessonPicker" data-action="lessons" title="切換堂次">第 ${course.videos.indexOf(video) + 1} 堂 ${icon("chevron-down")}</button></div>
	 <div class="workspace"><section class="learn"><div id="stage"></div>
	 <div class="row lesson"><h1>${esc(video.title)}</h1>${btn("save", video.saved ? "已收藏" : "收藏", "bookmark", video.saved ? "tint" : "outline")}</div>
	 <div class="progress">${icon("graduation-cap")}${esc(course.title)}<div class="meter"><i></i></div><span></span></div>
	 <div class="tabs">${["影片清單", "逐字稿"].map((t) => btn("tab:" + t, t, t === "影片清單" ? "list-video" : "file-text", tab === t ? "active" : "")).join("")}</div><div id="list"></div></section>
	 <aside><div class="row chatHead"><h2><i>${icon("sparkles")}</i>AI 學習助教</h2>${btn("askLine:" + course.id, "", "messages-square", "", "用 LINE 詢問助教")}${btn("history", "", "history", "", "對話紀錄")}${btn("new", "", "plus", "", "新對話")}</div>
	 <div id="messages" aria-live="polite"></div>
	 <form id="ask"><textarea rows="2" placeholder="輸入課程相關問題…" maxlength="100" aria-label="向助教提問" required></textarea><div class="row"><small id="quota"></small><button class="primary" aria-label="送出問題">${icon("arrow-up")}</button></div></form></aside></div>`;
    if (!deferVideo) stage().catch(showError);
    list();
    progress();
    chat();
    $("#ask").onsubmit = ask;
    $("#ask textarea").onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        $("#ask").requestSubmit();
      }
    };
    return;
  }
  const tools = {
    課程管理:
      btn("batches", "上傳紀錄", "history", "outline") +
      btn("course", "新增課程", "plus", "primary"),
    使用者: btn("userNew", "新增使用者", "plus", "primary"),
    公告: btn("announce", "發布公告", "megaphone", "primary"),
  }[page];
  $("main").innerHTML =
    `<div class="row heading"><h1>${page === "腳本" ? "短影音腳本" : page}</h1>${tools ? `<div class="actions">${tools}</div>` : ""}</div><section class="grid ${page === "腳本" ? "script" : ""}">${other()}</section>`;
}
function studentLessons(c) {
  if (!c.videos.length) return empty("等待教師加入影片");
  const next = c.videos.find((v) => !v.done);
  const completed = c.videos.filter((v) => v.done).length;
  return `<div class="row enter"><p>已完成 ${completed} / ${c.videos.length}</p>
    ${btn("play:" + (next || c.videos[0]).id + ":" + c.id, next ? "進入課程" : "複習第一堂", "play", "primary")}${btn("askLine:" + c.id, "詢問助教", "messages-square", "outline")}
    </div>${lessonChoices(c)}`;
}
function lessonChoices(c, current = null) {
  return c.videos
    .map((v, i) => {
      const status = v.done ? "已完成" : v.position > 0 ? "學習中" : "未開始";
      return `<button type="button" class="lessonChoice" data-action="play:${v.id}:${c.id}" ${v === current ? 'aria-current="true"' : ""}>
      <span>第 ${i + 1} 堂</span><strong>${esc(v.title)}</strong>
      <small>${status}</small>${icon(v.done ? "circle-check" : "circle-play")}
    </button>`;
    })
    .join("");
}
const length = (v) => v.duration || v.segments.at(-1)?.end;
function list() {
  $("#list").innerHTML =
    tab === "影片清單"
      ? course.videos
          .map(
            (v, i) =>
              `<button class="item ${v === video ? "current" : ""}" data-action="play:${v.id}:${course.id}"><span>${v === video ? icon("circle-play") : String(i + 1).padStart(2, "0")}</span>${esc(v.title)}${v.done ? icon("circle-check") : ""}<small>${length(v) ? time(length(v)) : ""}</small></button>`,
          )
          .join("")
      : video.segments
          .map(
            (s) =>
              `<button class="item transcript" data-action="seek:${video.id}:${s.start}"><span>${time(s.start)}</span>${esc(s.text)}</button>`,
          )
          .join("") || empty("尚無字幕");
}
function progress() {
  const count = course.videos.filter((v) => v.done).length;
  $(".meter i").style.width = (100 * count) / course.videos.length + "%";
  $(".progress span").textContent = `已完成 ${count} / ${course.videos.length}`;
}
function storeVideo(key, file) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("focus-media", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("videos");
    req.onerror = () => reject(Error("無法開啟瀏覽器儲存空間"));
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("videos", file === null ? "readwrite" : "readonly");
      const table = tx.objectStore("videos");
      const op = file === null ? table.delete(key) : table.get(key);
      tx.oncomplete = () => {
        db.close();
        resolve(op.result);
      };
      tx.onabort = () => reject(Error("瀏覽器儲存空間不足"));
    };
  });
}
async function stage(start, autoplay = false) {
  const node = $("#stage");
  if (start === undefined) {
    start = video.position || 0;
    // A finished lesson restarts instead of opening on its last frame.
    if (length(video) && start > length(video) - 2) start = 0;
  }
  if (video.src.startsWith("yt:")) {
    node.innerHTML = `<iframe allowfullscreen allow="autoplay" referrerpolicy="strict-origin-when-cross-origin" src="${YOUTUBE}/embed/${video.src.slice(3)}?enablejsapi=1&origin=${encodeURIComponent(location.origin)}&playsinline=1&start=${Math.floor(start)}&autoplay=${+autoplay}${clipEnd ? "&end=" + Math.ceil(clipEnd) : ""}"></iframe>`;
    followYouTube(node.querySelector("iframe"), watch(start));
    return;
  }
  let src = video.src;
  if (src.startsWith("local:")) {
    const file = await storeVideo(src);
    if (!file) {
      node.innerHTML = empty("此瀏覽器找不到原始影片，請重新匯入。");
      return;
    }
    if (!node.isConnected) return;
    src = objectURL = URL.createObjectURL(file);
  }
  node.innerHTML = `<video controls playsinline preload="metadata" ${src.endsWith(".mp4") ? 'poster="' + src.replace("mp4", "jpg") + '"' : ""} src="${src}"></video><button id="bigPlay" data-action="start" aria-label="播放影片">▶</button>`;
  const el = node.querySelector("video");
  const viewing = watch(start);
  const track = el.addTextTrack("captions", "繁體中文", "zh-TW");
  for (const s of video.segments)
    track.addCue(new VTTCue(s.start, Math.max(s.start, s.end - 0.1), s.text));
  track.mode = "showing";
  el.currentTime = start;
  el.onplay = () => {
    node.classList.add("started");
    viewing.play();
  };
  el.onerror = () => toast("無法播放，請檢查影片格式");
  el.ontimeupdate = () => {
    if (clipEnd && el.currentTime >= clipEnd) {
      el.pause();
      clipEnd = null;
    }
    viewing.time(el.currentTime, el.duration);
  };
  el.onpause = () => {
    if (el.isConnected && !playingClip) save();
  };
  if (autoplay) el.play().catch(blocked);
}
// Progress rules shared by the built-in player and YouTube.
function watch(start) {
  const shown = video,
    scope = course;
  let opened = false,
    previous = start;
  tracked = null;
  return {
    play() {
      if (opened) return;
      opened = true;
      api("open", { course: scope.id, video: shown.id }).catch(() => {});
    },
    time(now, total) {
      if (playingClip || video !== shown || page !== "學習室" || !(total > 0)) return;
      tracked = total;
      video.position = now;
      if (!video.done && now >= total * 0.8) {
        video.done = 1;
        progress();
        list();
        toast("完成這堂課了！");
        save();
      }
      if (Math.abs(previous - now) > 4) {
        previous = now;
        save();
      }
    },
  };
}
// The embedded player reports its state through postMessage once it hears "listening".
const YOUTUBE = "https://www.youtube-nocookie.com";
let youtube = null;
function followYouTube(frame, viewing) {
  youtube = { frame, viewing, total: 0 };
  frame.onload = () => {
    let tries = 0;
    const hello = setInterval(() => {
      if (!frame.isConnected || youtube?.heard === frame || tries++ > 20)
        return clearInterval(hello);
      frame.contentWindow.postMessage(
        JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
        YOUTUBE,
      );
    }, 500);
  };
}
addEventListener("message", (e) => {
  if (e.origin !== YOUTUBE || e.source !== youtube?.frame.contentWindow) return;
  let info;
  try {
    ({ info } = JSON.parse(e.data));
  } catch {
    return;
  }
  youtube.heard = youtube.frame;
  if (!info || typeof info !== "object") return;
  if (info.duration) youtube.total = info.duration;
  if (info.playerState === 1) youtube.viewing.play();
  // Before playback starts the player reports 0, which must not reset a saved position.
  if (info.currentTime > 0) youtube.viewing.time(info.currentTime, youtube.total);
});
// Leaving the page also rejects play(), which needs no message.
const blocked = (error) =>
  error.name === "AbortError" || toast("請按播放鍵開始");
function save() {
  if (!student || !video) return;
  return api("progress", {
    course: course.id,
    video: video.id,
    position: video.position || 0,
    duration: Number.isFinite(tracked) ? tracked : null,
    done: video.done,
    saved: video.saved,
  }).catch(showError);
}
function citation(s, scope) {
  return scope.videos.some((v) => v.id === s.video)
    ? btn(
        "seek:" + s.video + ":" + s.start,
        time(s.start) + " – " + time(s.end) + " · " + s.lesson + " / " + s.title,
        "circle-play",
        "citation",
      )
    : '<p class="empty">來源已下架</p>';
}
function bubbles(rows, scope) {
  return rows
    .map((q) => {
      const sources = JSON.parse(q.citations).map((s) => citation(s, scope));
      const more =
        sources.length > 3
          ? `<details><summary>顯示其他 ${sources.length - 3} 個片段</summary>${sources.slice(3).join("")}</details>`
          : "";
      return `<div class="question">${esc(q.question)}</div><div class="answer ${q.state}">${icon(q.state === "refused" ? "circle-alert" : "sparkles")}<div>${esc(q.answer)}${sources.slice(0, 3).join("")}${more}${q.cached ? "<small>取自常見問題快取</small>" : ""}</div></div>`;
    })
    .join("");
}
const pendingBubble = () =>
  waiting
    ? `<div class="question">${esc(waiting.question)}</div><div class="answer">${icon(waiting.error ? "circle-alert" : "sparkles")}<div>${
        waiting.error
          ? `<span class="error">${esc(waiting.error)}</span>${btn("askRetry", "重新嘗試", "repeat-2", "citation")}`
          : '<span class="thinking">正在搜尋課程片段並整理答案</span>'
      }</div></div>`
    : "";
function chat() {
  const rows = course.questions.filter((q) => q.thread === thread);
  const pending = waiting?.thread === thread ? pendingBubble() : "";
  const suggestions = video.segments.slice(
    video.src === "/0.mp4" ? 2 : 0,
    video.src === "/0.mp4" ? 4 : 2,
  );
  $("#messages").innerHTML =
    rows.length || pending
      ? bubbles(rows, course) + pending
      : `<div class="welcome"><div class="orb">${icon("sparkles")}</div><h2>想了解哪個觀念？</h2><p>問我課程內容，點選回答中的時間戳，<br>就能回到影片裡的講解。</p></div>
	 <div class="suggestions">${suggestions.length ? "<small>試著問問</small>" : ""}${suggestions.map((s) => btn("suggest:" + s.id, { 主鍵的作用: "主鍵和外鍵有什麼差別？", 外鍵與參照完整性: "外鍵如何維護參照完整性？" }[s.title] || "請解釋" + s.title + "？", "message-circle")).join("")}${suggestions.length ? btn("suggest:0", "整理這堂課的重點", "list-video") : ""}</div>`;
  if (rows.length || pending) $("#messages").scrollTop = $("#messages").scrollHeight;
  $("#quota").textContent =
    "依課程字幕檢索" + (state.quota.limit ? ` · ${state.quota.period}還可問 ${state.quota.left} 次` : "");
}
async function send(question) {
  const target = thread;
  waiting = { question, thread: target };
  chat();
  try {
    await api("ask", { course: course.id, question, thread: target, video: video.id });
    waiting = null;
    const playing = video.position;
    await load();
    if (playing !== undefined) video.position = playing;
  } catch (error) {
    waiting = { question, thread: target, error: error.message };
  }
  if ($("#messages")) chat();
}
async function ask(e) {
  e.preventDefault();
  const box = $("#ask textarea");
  const question = box.value.trim();
  if (!question || box.disabled) return;
  box.disabled = true;
  box.value = "";
  await send(question);
  box.disabled = false;
  if (matchMedia("(hover:hover)").matches) box.focus();
}

// Short videos play one at a time, and the first play counts as a view.
document.addEventListener(
  "play",
  (event) => {
    if (!event.target.matches?.(".reel video, .player video")) return;
    for (const player of document.querySelectorAll(".reel video"))
      if (player !== event.target) player.pause();
    const { short, seen } = event.target.dataset;
    if (student && short && !seen) {
      event.target.dataset.seen = "1";
      api("viewShort", { id: Number(short) }).catch(() => {});
    }
  },
  true,
);

function other() {
  const courses = state.courses;
  const videos = courses.flatMap((c) => c.videos);
  if (page === "總覽")
    return student
      ? home.studentHome(data, state.me, state.demo)
      : admin
        ? home.adminHome(data, state)
        : home.teacherHome(data, state);
  if (page === "統計")
    return data ? home.statistics(data, state, selected()) : empty("請先建立課程");
  if (page === "使用者") return account.usersPage(state, userFilter);
  if (page === "回報") return account.reportsPage(state, reportFilter);
  if (page === "公告") return account.announcementsPage(state);
  if (page === "腳本") return studio.scriptPage(script);
  if (page === "短影音") {
    if (student) return studio.wall(data);
    return studioTab === "review"
      ? studio.reviewPage(data)
      : studio.studioPage(data, state, selected());
  }
  if (page === "收藏") {
    const saved = new Map(videos.filter((v) => v.saved).map((v) => [v.id, v]));
    return (
      [...saved.values()]
        .map((v) => card(btn("play:" + v.id, v.title, "circle-play", "tint")))
        .join("") || empty("在影片下方按「收藏」，就能在這裡找到它。")
    );
  }
  if (student)
    return (
      courses
        .map((c) =>
          card(
            `<small>${esc(c.teacher)} · ${c.videos.length} 堂課</small><h2>${esc(c.title)}</h2><p>${esc(c.description)}</p>${studentLessons(c)}`,
          ),
        )
        .join("") || empty("目前沒有可用的課程。請老師把你加入名單，或開啟老師分享的課程連結。")
    );
  const tabs = admin
    ? `<div class="tabs full">${["課程", "全部影片"].map((t) => btn("courseTab:" + t, t, t === "課程" ? "library" : "video", courseTab === t ? "active" : "")).join("")}</div>`
    : "";
  if (admin && courseTab === "全部影片") return tabs + videoTable(courses);
  return (
    tabs +
    (courses.map(courseCard).join("") || empty("目前沒有可用的課程"))
  );
}
function courseCard(c) {
  return card(`<small>${esc(c.status)} · ${c.videos.length} 堂課${admin ? " · " + esc(c.teacher) : ""}</small><h2>${esc(c.title)}</h2><p>${esc(c.description)}</p>
	 <div class="actions">${btn("course:" + c.id, "編輯", "pencil")}${btn("roster:" + c.id, "名單 (" + c.roster + ")", "users")}${btn("upload:" + c.id, "加入影片", "upload", "tint")}${btn("mount:" + c.id, "掛載影片", "link")}${c.status === "已發布" ? btn("invite:" + c.id, "分享課程", "send") : ""}${btn("faq:" + c.id, "常見問題", "messages-square")}${btn("remove:" + c.id, "", "trash-2", "", "刪除課程")}</div>
	 ${c.videos
     .map(
       (v) =>
         `<div class="line mediaRow"><span>${esc(v.title)}<small>${v.mounted ? "掛載教材 · " : ""}${v.segments.length} 段字幕 · ${v.completed} 人完成</small></span>${jobView(v)}<div class="actions">${btn("preview:" + v.id, "預覽", "play")}${v.segments.length && !v.mounted ? btn("proof:" + v.id, "校稿", "file-text") : ""}${v.segments.length ? btn("script:pick:" + v.id + ":" + c.id, "短片腳本", "file-text") : ""}${v.mounted ? btn("unmount:" + c.id + ":" + v.id, "解除", "unlink") : btn("rename:" + v.id, "", "pencil", "", "修改影片名稱") + btn("remove:" + c.id + ":" + v.id, "", "trash-2", "", "刪除影片")}</div></div>`,
     )
     .join("")}`);
}
function videoTable(courses) {
  const rows = courses.flatMap((c) =>
    c.videos.filter((v) => !v.mounted).map((v) => ({ ...v, c })),
  );
  return card(
    `<div class="table films"><table><thead><tr><th>影片</th><th>課程</th><th>教師</th><th>狀態</th><th>字幕</th><th>加入</th><th></th></tr></thead><tbody>${rows
      .map(
        (v) =>
          `<tr><td>${esc(v.title)}${v.mounts ? `<small>另掛載於 ${v.mounts} 門課</small>` : ""}</td><td>${esc(v.c.title)}</td><td>${esc(v.c.teacher)}</td><td>${badge(home.jobName(v.job || {}))}</td><td>${v.segments.length}</td><td>${when(v.created)}</td><td><div class="actions">${btn("preview:" + v.id, "", "play", "", "預覽")}${v.job?.state === "failed" ? btn("retry:" + v.id, "", "repeat-2", "", "重新處理") : ""}${btn("remove:" + v.c.id + ":" + v.id, "", "trash-2", "", "刪除影片")}</div></td></tr>`,
      )
      .join("")}</tbody></table>${rows.length ? "" : empty("還沒有影片")}</div>`,
    "full",
  );
}
function parseSubtitles(text) {
  const clock = (s) =>
    s
      .replace(",", ".")
      .split(":")
      .reduce((n, v) => n * 60 + Number(v), 0);
  const segments = [];
  for (const block of text
    .trim()
    .replace(/\r/g, "")
    .split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const index = lines.findIndex((l) => l.includes("-->"));
    if (index < 0) continue;
    const [a, b] = lines[index]
      .split("-->")
      .map((v) => clock(v.trim().split(/\s/)[0]));
    const body = lines
      .slice(index + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (body)
      segments.push({ title: body.slice(0, 20), text: body, start: a, end: b });
  }
  if (!segments.length) throw Error("找不到有效字幕，請使用 SRT 或 VTT");
  return segments;
}
// Excel in Taiwan often saves CSV as Big5.
async function readText(file) {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("big5").decode(bytes);
  }
}
function parseRoster(text) {
  const rows = [];
  for (const [i, raw] of text.replace(/^﻿/, "").split(/\r?\n/).entries()) {
    const cells = raw
      .split(/[,，\t]/)
      .map((c) => c.trim().replace(/^"|"$/g, ""));
    if (!cells.some(Boolean)) continue;
    const at = cells.findIndex((c) => c.includes("@"));
    if (at < 0) {
      if (i) rows.push({ line: i + 1, email: cells.join(" ") });
      continue;
    }
    rows.push({ line: i + 1, name: cells[at - 1] || "", email: cells[at], number: cells[at + 1] || "" });
  }
  return rows;
}
async function enroll(id, rows) {
  if (!rows.length) throw Error("名單裡沒有找到信箱");
  if (rows.length > 200) throw Error("一次最多 200 筆");
  const r = await api("enroll", { course: id, rows });
  await refresh();
  modal(
    "名單匯入結果",
    `<p>新建帳號 ${r.created} 人，加入既有帳號 ${r.joined} 人，略過 ${r.skipped.length} 筆。</p>` +
      r.skipped
        .map(
          (s) =>
            `<div class="line row"><span>第 ${s.line} 列　${esc(s.email || "（空白）")}</span><small class="error">${esc(s.reason)}</small></div>`,
        )
        .join("") +
      btn("roster:" + id, "回到名單", "users", "tint"),
  );
}
async function rosterDialog(id) {
  const c = state.courses.find((c) => c.id === id);
  const people = await api("learners", { course: id });
  modal(
    "修課名單 · " + c.title,
    `<div class="rosterList">${people.map((u) => `<div class="row"><span>${esc(u.name)}<small>${esc(u.email)}</small></span>${btn("revoke:" + id + ":" + u.id, "撤銷")}</div>`).join("") || empty("名單裡還沒有學生")}</div>` +
      area("emails", "加入學生信箱（可貼上多行）", "", 10000, false) +
      '<label>或匯入 CSV 名單<input type="file" name="csv" accept=".csv,text/csv,text/plain"></label><small>欄位順序為姓名、Email、學號，一次最多 200 筆。沒有帳號的學生會以學號當初始密碼建立帳號。</small>',
    async (f) => {
      const rows = f.csv?.size
        ? parseRoster(await readText(f.csv))
        : f.emails
            .split(/[\s,，;]+/)
            .filter(Boolean)
            .map((email, i) => ({ line: i + 1, email }));
      await enroll(id, rows);
    },
    "加入名單",
  );
}
function upload(id) {
  modal(
    "加入影片",
    input("title", "影片名稱（留空使用檔名）", "", "text", false) +
      '<small>批次匯入請搭配同檔名字幕。留空字幕時自動辨識中文語音。YouTube 請另附字幕。</small>' +
      dropzone("file", "MP4、MOV、MKV、WebM<br>一次最多 10 支，每支 500 MB 以內", true) +
      input("link", "或使用 YouTube 連結", "", "url", false) +
      '<label>字幕檔（選填）<input type="file" name="subtitle" accept=".srt,.vtt" multiple></label><small id="batch"></small>',
    async (f) => {
      const files = Array.from(dialog.querySelector("[name=file]").files);
      const subtitles = Array.from(
        dialog.querySelector("[name=subtitle]").files,
      );
      const stem = (file) => file.name.replace(/\.[^.]+$/, "");
      if (files.length > 10) throw Error("最多 10 支影片");
      if (!files.length && !f.link) throw Error("請選擇影片或貼上連結");
      if (files.length && f.link) throw Error("請一次選擇一種來源");
      if (!files.length) files.push(null);
      const titles = files.map((file) =>
        (files.length === 1 && f.title
          ? f.title
          : file
            ? stem(file)
            : "YouTube 教材"
        ).slice(0, 100),
      );
      const { items } = await api("batch", { course: id, titles });
      const failed = [];
      const batch = $("#batch");
      for (const [index, file] of files.entries()) {
        const title = titles[index];
        const subtitle =
          files.length === 1
            ? subtitles[0]
            : subtitles.find((sub) => stem(sub) === stem(file));
        const step = index + 1 + " / " + files.length;
        batch.textContent = "匯入中 " + step;
        let src;
        try {
          const segments = subtitle
            ? parseSubtitles(await readText(subtitle))
            : [];
          if (file)
            src = await sendVideo(
              id,
              file,
              (n) => (batch.textContent = "上傳 " + step + " · " + n + "%"),
            );
          else {
            const match = f.link.match(
              /(?:youtu\.be\/|youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/))([\w-]{11})/,
            );
            if (!match) throw Error("請輸入有效的 YouTube 連結");
            src = "yt:" + match[1];
          }
          await api("video", { course: id, title, src, segments, item: items[index] });
        } catch (error) {
          if (src?.startsWith("/media/")) await discard(id, src);
          await api("batchFail", {
            course: id,
            item: items[index],
            error: error.message,
          }).catch(() => {});
          failed.push(title + "：" + error.message);
        }
      }
      await refresh();
      const good = files.length - failed.length;
      if (!batch.isConnected || !dialog.open) {
        toast(`已匯入 ${good} 支，失敗 ${failed.length} 支`);
        return;
      }
      if (failed.length) {
        batch.textContent = "";
        const picker = dialog.querySelector("[name=file]");
        picker.value = "";
        picker.dispatchEvent(new Event("change", { bubbles: true }));
        throw Error(`成功 ${good} 支，請重新選擇失敗項目。${failed.join("、")}`);
      }
      dialog.close();
      toast("已匯入 " + files.length + " 支影片");
    },
    "匯入",
  );
}
const batchState = (i) => {
  if (i.state === "失敗") return "失敗";
  if (i.state === "上傳中") return "上傳中";
  if (!i.video) return "已刪除";
  return home.jobName({ state: i.job });
};
async function batchDialog() {
  const rows = await api("batches");
  modal(
    "上傳紀錄",
    rows
      .map((b) =>
        card(
          `<small>${esc(b.title)} · ${when(b.created)} · ${b.items.length} 支</small>${b.items
            .map(
              (i) =>
                `<div class="row"><span>${esc(i.title)}${i.error || i.job_error ? `<small class="error">${esc(i.error || i.job_error)}</small>` : ""}</span>${badge(batchState(i))}${i.job === "failed" ? btn("retry:" + i.video, "重試", "repeat-2") : ""}</div>`,
            )
            .join("")}`,
        ),
      )
      .join("") || empty("還沒有上傳紀錄"),
  );
}
const reviewed = { retire: "已下架", resubmit: "已重新送審", retry: "已重新處理" };

async function act(button) {
  const [action, key, extra, end] = button.dataset.action.split(":");
  const id = Number(key);
  const c = state.courses?.find((c) => c.id === id);
  // A mounted video belongs to several courses. Prefer the one named by the button or already open.
  const holds = (c) => c?.videos.some((v) => v.id === id);
  const parent =
    (action === "play" && state.courses?.find((c) => c.id === Number(extra) && holds(c))) ||
    (holds(course) && course) ||
    state.courses?.find((c) => holds(c));
  const v = parent?.videos.find((v) => v.id === id);
  switch (action) {
    // Accounts
    case "auth":
      if (key === "admin" || location.pathname === "/admin")
        history.replaceState(null, "", key === "admin" ? "/admin" : "/");
      login(key);
      break;
    case "resetForm":
      account.resetForm(key, async () => {
        dialog.close();
        await refresh();
        toast("密碼已更新，請重新登入");
      });
      break;
    case "switch":
      await api("switch", { user: id });
      await enterRoom();
      toast("已切換身分");
      break;
    case "logout":
      await api("logout");
      await enterRoom();
      break;
    case "profile":
      modal(
        "帳號",
        `<div class="row faceRow"><b class="face">${account.face(state.me)}</b><span><strong>${esc(state.me.name)}</strong><small>${esc(state.me.email)}</small></span></div>` +
          btn("profileEdit", "個人資料與密碼", "settings", "outline") +
          btn("logout", "登出", "log-out", "outline") +
          "<h2>切換示範身分</h2><small>每個瀏覽器都有獨立的示範教室。切換身分可查看同一份資料。</small>" +
          state.identities
            .map((u) =>
              btn(
                "switch:" + u.id,
                u.role + " · " + u.name,
                u.id === state.me.id ? "check" : "user-round",
                u.id === state.me.id ? "tint" : "outline",
              ),
            )
            .join(""),
      );
      break;
    case "profileEdit":
      account.profileForm(state.me, async (message) => {
        await finish(message);
        state.me.version = Date.now();
        header();
      });
      break;

    // Navigation and notices
    case "close":
      dialog.close();
      break;
    case "page":
      if (dialog.open) dialog.close();
      await open(key);
      break;
    case "notices":
      modal(
        "通知中心",
        (admin ? btn("announce", "發布公告", "megaphone", "primary") : "") +
          account.noticeList(state),
      );
      break;
    case "noticesMore": {
      const more = await api("notices", { before: id });
      $("#notices").insertAdjacentHTML("beforeend", account.noticeRows(more.notices));
      if (more.more) button.dataset.action = "noticesMore:" + more.notices.at(-1).id;
      else button.remove();
      break;
    }
    case "read":
      await mutate("read", {}, "已全部標為已讀");
      break;
    case "notice": {
      await api("read", { id });
      const [kind, target] = button.dataset.link.split(":");
      dialog.close();
      await load();
      const playable = state.courses.some((c) => c.videos.some((v) => v.id === Number(target)));
      if (kind === "page" && menu()[target]) await open(target);
      else if (kind === "play" && student && playable) await act({ dataset: { action: "play:" + target } });
      else if (["script", "review", "report"].includes(kind))
        await act({ dataset: { action: button.dataset.link } });
      else header();
      break;
    }
    case "events": {
      const rows = await api("events", { before: id });
      $("#events").insertAdjacentHTML("beforeend", home.eventRows(rows));
      if (rows.length === 12) button.dataset.action = "events:" + rows.at(-1).id;
      else button.remove();
      break;
    }
    case "joinDemo":
      await joined(await api("joinDemo"));
      history.pushState({ page }, "");
      sessionStorage.setItem("page", page);
      await refresh();
      break;
    case "sample":
      await mutate("sample", { course: state.courses[0].id }, "已載入示範同學");
      break;
    case "learner": {
      const person = data.learners[id];
      modal(person.name, home.learnerDetail(person));
      break;
    }

    // Courses
    case "course":
      modal(
        c ? "編輯課程" : "新增課程",
        input("title", "課程名稱", c?.title) +
          area("description", "課程說明", c?.description, 500, false) +
          select("status", ["草稿", "已發布", "已封存"], c?.status, "狀態") +
          (admin
            ? select(
                "teacher",
                state.members
                  .filter((u) => u.role === "教師" && u.enabled)
                  .map((u) => [u.id, u.name]),
                c?.owner,
                "授課教師",
              )
            : ""),
        (f) => mutate("course", { ...f, course: c?.id }),
      );
      break;
    case "courseTab":
      courseTab = key;
      render();
      break;
    case "roster":
      await rosterDialog(id);
      break;
    case "revoke":
      modal(
        "撤銷修課",
        "<p>學生會立即無法觀看這門課，過去的提問紀錄仍會保留。課程分享連結會一併停用。</p>",
        () => mutate("revoke", { course: id, user: Number(extra) }, "已撤銷"),
        "確定撤銷",
      );
      break;
    case "invite": {
      const { link, qr } = await api("invite", { course: id, origin: location.origin });
      const local = /^(localhost|127\.|\[)/.test(location.hostname);
      modal(
        "分享已發布課程",
        '<p>用另一台裝置開啟連結，即可用學生身分加入。持有連結的人都能加入這門課，停用後已加入的學生仍可繼續學習。</p><div class="qr">' +
          qr +
          "</div>" +
          (local
            ? '<small class="error">目前是本機網址，手機掃描後無法開啟。請先用對外網址開啟網站再分享。</small>'
            : "") +
          '<input readonly id="shareLink" aria-label="課程連結" value="' +
          esc(link) +
          '">' +
          btn("copy", "複製連結", "send", "primary") +
          btn("cancelInvite:" + id, "停用連結", "x"),
      );
      break;
    }
    case "copy":
      $("#shareLink").select();
      await copy($("#shareLink").value);
      button.textContent = "已複製";
      break;
    case "cancelInvite":
      await mutate("cancelInvite", { course: id }, "連結已停用");
      break;
    case "faq":
      modal(
        "常見問題快取",
        "<small>相同或相近的新問題會重用這些來源。影片、字幕或掛載變動時自動清除。</small>" +
          c.faqs
            .map((f) => card(esc(f.question) + " · 命中 " + f.hits + " 次"))
            .join("") || empty("尚無可重用的回答"),
        () => mutate("clearFAQ", { course: id }, "快取已清除"),
        "清除快取",
      );
      break;
    case "mount": {
      const present = new Set(c.videos.flatMap((v) => [v.id, v.src]));
      const choices = state.courses
        .filter((o) => o !== c)
        .flatMap((o) =>
          o.videos
            .filter((v) => !v.mounted && !present.has(v.id) && !present.has(v.src))
            .map((v) => [v.id, o.title + " · " + v.title]),
        );
      if (!choices.length) {
        modal("掛載既有影片", empty("其他課程沒有可掛載的影片。"));
        break;
      }
      modal(
        "掛載既有影片",
        "<small>影片不必重新上傳，字幕與問答立即可用。解除掛載不會刪除原影片。</small>" +
          select("video", choices, "", "選擇影片"),
        (f) => mutate("mount", { course: id, video: Number(f.video) }, "已掛載"),
        "加入課程",
      );
      break;
    }
    case "unmount":
      await mutate("unmount", { course: id, video: Number(extra) }, "已解除掛載，原影片仍保留");
      break;

    // Videos
    case "upload":
      upload(id);
      break;
    case "batches":
      await batchDialog();
      break;
    case "preview":
      modal(
        v.title,
        v.src.startsWith("yt:")
          ? `<iframe class="preview" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube-nocookie.com/embed/${v.src.slice(3)}"></iframe>`
          : v.src.startsWith("local:")
            ? empty("舊版瀏覽器影片需要重新上傳才能預覽")
            : `<video class="preview" controls playsinline src="${esc(v.src)}"></video>`,
        null,
        "",
        true,
      );
      break;
    case "rename":
      modal("修改影片名稱", input("title", "影片名稱", v.title), (f) =>
        mutate("videoEdit", { ...f, course: parent.id, video: id }),
      );
      break;
    case "retry": {
      const owner = state.courses.find((c) => c.videos.some((v) => v.id === id && !v.mounted));
      await mutate("retry", { course: owner.id, video: id }, "已重新排程");
      break;
    }
    case "remove": {
      const target = c.videos.find((v) => v.id === Number(extra));
      modal(
        "確認刪除",
        target
          ? `<p>將刪除「${esc(target.title)}」、字幕和觀看進度${target.mounts ? `，另外 ${target.mounts} 門掛載課程也會一併移除` : ""}。學生過去的提問仍會保留。刪除後無法復原。</p>`
          : `<p>將刪除「${esc(c.title)}」和課程內的影片、提問、短片與修課名單，無法復原。已掛載到其他課程的影片會移到那門課保留。若只是暫停開放，可以改成已封存。</p>`,
        async () => {
          const local = (target ? [target] : c.videos).filter((v) =>
            v.src.startsWith("local:"),
          );
          await mutate(
            target ? "removeVideo" : "removeCourse",
            { course: id, video: target?.id },
            "已刪除",
          );
          for (const v of local) await storeVideo(v.src, null);
        },
        "確定刪除",
      );
      break;
    }
    case "proof":
      modal(
        "逐字稿校對",
        v.segments
          .map((s) =>
            btn(
              "editText:" + id + ":" + s.id,
              time(s.start) + "  " + s.text,
              "pencil",
              "outline",
            ),
          )
          .join(""),
      );
      break;
    case "editText": {
      const segment = v.segments.find((s) => s.id === Number(extra));
      const owner = state.courses.find((c) => c.videos.some((x) => x.id === id && !x.mounted));
      modal(
        "校對 · " + time(segment.start),
        area("text", "字幕文字", segment.text, 1500),
        (f) =>
          mutate(
            "correct",
            {
              ...f,
              course: owner.id,
              video: id,
              segment: segment.id,
              original: segment.text,
            },
            "字幕已更新，後續提問會使用新內容",
          ),
      );
      break;
    }

    // Learning
    case "tab":
      tab = key;
      renderTabs();
      break;
    case "start":
      await $("video").play();
      break;
    case "save":
      video.saved = +!video.saved;
      await save();
      button.className = video.saved ? "tint" : "outline";
      button.innerHTML = icon("bookmark") + (video.saved ? "已收藏" : "收藏");
      break;
    case "lessons":
      modal("切換堂次", lessonChoices(course, video));
      break;
    case "play":
    case "clip":
    case "seek": {
      if (!v) throw Error("影片已移除");
      if (dialog.open) dialog.close();
      const same = video === v && page === "學習室" && $("#stage video");
      if (course !== parent)
        thread =
          parent.questions.findLast((q) => !q.thread.startsWith("line-"))
            ?.thread || uid();
      course = parent;
      video = v;
      if (page !== "學習室") {
        page = "學習室";
        history.pushState({ page }, "");
        sessionStorage.setItem("page", page);
      }
      if (!same || action === "play") render(action !== "play");
      playingClip = action === "clip";
      clipEnd = Number(end) || null;
      if (action !== "play") {
        const player = $("#stage video");
        if (player) {
          player.currentTime = Number(extra);
          player.play().catch(blocked);
        } else await stage(Number(extra), true);
      }
      $("#stage").scrollIntoView({ block: "nearest" });
      break;
    }
    case "recall":
      course = c;
      video = c.videos.includes(video) ? video : c.videos[0];
      if (key && extra?.startsWith("line-")) {
        await open("LINE");
        break;
      }
      thread = button.dataset.action.split(":").slice(2).join(":");
      await open(video ? "學習室" : "我的課程");
      break;
    case "suggest":
      $("#ask textarea").value = button.textContent.trim();
      $("#ask").requestSubmit();
      break;
    case "askRetry":
      await send(waiting.question);
      break;
    case "new":
      thread = uid();
      waiting = null;
      chat();
      break;
    case "history": {
      const first = new Map();
      for (const q of course.questions.filter(
        (q) => !q.thread.startsWith("line-"),
      ))
        if (!first.has(q.thread)) first.set(q.thread, q);
      modal(
        "對話紀錄",
        [...first.values()]
          .reverse()
          .map((q) =>
            btn("thread:" + q.thread, q.question, "message-circle", "outline"),
          )
          .join("") || empty("尚無對話"),
      );
      break;
    }
    case "thread":
      thread = key;
      waiting = null;
      dialog.close();
      chat();
      break;

    // Simulated LINE
    case "askLine":
      if (!state.line) {
        modal(
          "用 LINE 詢問助教",
          `<p>綁定後就能在 LINE 聊天室詢問「${esc(c.title)}」。這裡用網站內的模擬聊天室示範，不需要掃描 QR Code。</p>`,
          async () => {
            const { code } = await api("lineCode");
            await api("bind", { code });
            await openLine(id);
          },
          "模擬綁定並開始提問",
        );
        break;
      }
      await openLine(id);
      break;
    case "lineCode": {
      const { code } = await api("lineCode");
      modal(
        "模擬 LINE 綁定",
        '<p>一次性綁定碼，10 分鐘內有效</p><strong class="binding">' +
          code +
          "</strong>" +
          input("code", "輸入上方六位數字") +
          btn("fillCode:" + code, "模擬貼上綁定碼", "clipboard-list", "tint"),
        (f) => mutate("bind", f, "已模擬綁定"),
        "確認綁定",
      );
      break;
    }
    case "fillCode":
      dialog.querySelector("input").value = key;
      break;
    case "unbind":
      await mutate("unbind", {}, "已解除模擬綁定");
      break;
    case "lineNew":
      await mutate("lineCourse", { course: state.line.course }, "已建立新對話");
      break;
    case "lineSelect":
      selectLineCourse();
      break;
    case "lineCourse":
      await mutate("lineCourse", { course: id }, "已切換課程");
      break;

    // Feedback, users and announcements
    case "report":
      account.reportForm(state, finish);
      break;
    case "reply": {
      const report = state.reports.find((r) => r.id === id);
      modal(
        "處理回報",
        select("status", state.options.reportStates, report.status === "待處理" ? "處理中" : report.status, "狀態") +
          area("reply", "說明（選填，會通知回報者）", "", 500, false),
        (f) => mutate("reply", { ...f, id }, "已更新並通知回報者"),
      );
      break;
    }
    case "userNew":
      account.userForm(null, false, finish);
      break;
    case "userEdit":
      account.userForm(
        state.members.find((u) => u.id === id),
        id === state.me.id,
        finish,
      );
      break;
    case "quota":
      modal(
        "提問上限",
        `<small>網頁與 LINE 合併計算，填 0 代表不限。這個月全站已提問 ${state.limits.used} 次。</small>` +
          input("daily", "每位學生每日上限（可在個別學生另外設定）", state.limits.daily, "number", true, 'min="0" max="500"') +
          input("monthly", "每位學生每月上限", state.limits.monthly, "number", true, 'min="0" max="10000"') +
          input("total", "全站每月上限", state.limits.total, "number", true, 'min="0" max="100000"'),
        (f) => mutate("siteQuota", f),
      );
      break;
    case "announce":
      account.announceForm(finish);
      break;
    case "announceRemove":
      await mutate("announceRemove", { id }, "公告已收回，學生通知一併移除");
      break;

    // Short videos
    case "wallMore": {
      const more = await api("wall", { before: id });
      data.items.push(...more.items);
      $("#more").outerHTML = studio.wall(more);
      break;
    }
    case "studioTab":
      studioTab = key;
      await open("短影音", false);
      break;
    case "review":
      if (dialog.open) dialog.close();
      studioTab = "review";
      await open("短影音");
      break;
    case "scriptAuto":
    case "topic": {
      const target = action === "topic" ? id : selected().id;
      const created = await api("scriptCreate", { course: target, topic: extra });
      await openScript(created.id);
      toast("證據已固定，可以生成腳本");
      break;
    }
    case "script":
      if (key !== "pick") {
        await openScript(id);
        break;
      }
      {
        const from = state.courses.find((c) => c.id === Number(end));
        const source = from.videos.find((v) => v.id === Number(extra));
        modal(
          "選取片段產生腳本",
          "<small>可選 1 至 2 段，兩段會做成比較型短片。</small>" +
            source.segments
              .map((s) =>
                checkbox("segment", time(s.start) + " " + s.title, false, s.id),
              )
              .join(""),
          async (f, form) => {
            const segments = form.getAll("segment").map(Number);
            if (!segments.length || segments.length > 2)
              throw Error("請選擇 1 至 2 段");
            const created = await api("scriptCreate", { course: from.id, segments });
            dialog.close();
            await openScript(created.id);
          },
          "固定證據並建立腳本",
        );
      }
      break;
    case "scriptFirst":
      await api("scriptGenerate", { id: script.id });
      await finish("腳本已生成，請檢查口白");
      break;
    case "scriptRedo":
      studio.redoScript(script, (m) => {
        script.shown = null;
        return finish(m);
      });
      break;
    case "scriptEdit":
      studio.editScript(script, (m) => {
        script.shown = null;
        return finish(m);
      });
      break;
    case "scriptVersion":
      script.shown = id === script.versions[0].version ? null : id;
      render();
      break;
    case "scriptCopy":
      await copy(studio.scriptText(script));
      toast("已複製完整腳本");
      break;
    case "metaphor":
      await mutate("scriptMetaphor", { id: script.id, metaphor: button.textContent.trim() }, "已套用畫面比喻");
      break;
    case "scriptDecide":
      if (key === "abandon") {
        modal(
          "放棄這份腳本",
          "<p>所有版本都會從清單移除，無法復原。之後可以用同一個主題重新建立腳本。</p>",
          () => {
            page = "短影音";
            return mutate("scriptStatus", { id: script.id, decision: key }, "已放棄，這個主題可以重新建立腳本");
          },
          "確定放棄",
        );
        break;
      }
      await mutate(
        "scriptStatus",
        { id: script.id, decision: key },
        { approve: "腳本已核准，可以上傳拍好的短片", reopen: "已重新開放修改" }[key],
      );
      break;
    case "assetNew":
      studio.uploadAsset(
        id ? state.courses.find((c) => c.id === script.course) : selected(),
        id ? script : null,
        finish,
      );
      break;
    case "short":
      studio.playShort(data.items.find((a) => a.id === id));
      break;
    case "assetDecide":
      if (key === "publish") {
        studio.publishAsset(data.find((a) => a.id === Number(extra)), finish);
        break;
      }
      await mutate("assetReview", { id: Number(extra), decision: key }, reviewed[key]);
      break;
    case "assetReject":
      studio.rejectAsset(id, state.options.reasons, finish);
      break;
    case "assetRemove":
      modal(
        "刪除短片",
        "<p>短片檔案會一併刪除，無法復原。</p>",
        () => mutate("assetRemove", { id }, "已刪除"),
        "確定刪除",
      );
      break;
  }
}
async function openLine(id) {
  if (state.line?.course !== id) await api("lineCourse", { course: id });
  if (dialog.open) dialog.close();
  await load();
  await open("LINE");
}
async function openScript(id) {
  if (dialog.open) dialog.close();
  script = { id };
  await open("腳本");
}
async function copy(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // Plain HTTP pages have no clipboard API.
  const box = document.createElement("textarea");
  box.value = text;
  (dialog.open ? dialog : document.body).append(box);
  box.select();
  document.execCommand("copy");
  box.remove();
}
function renderTabs() {
  document
    .querySelectorAll(".tabs button")
    .forEach((b) => b.classList.toggle("active", b.textContent.trim() === tab));
  list();
}
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-action]");
  if (!button || button.dataset.busy) return;
  button.dataset.busy = "1";
  act(button)
    .catch(showError)
    .finally(() => delete button.dataset.busy);
});
document.addEventListener("change", (e) => {
  const { name, value } = e.target;
  if (dialog.contains(e.target)) return;
  if (["statCourse", "studioCourse"].includes(name)) {
    statCourse = Number(value);
    refresh().catch(showError);
  } else if (name === "userRole") {
    userFilter.role = value;
    render();
  } else if (Object.hasOwn(reportFilter, name) && page === "回報") {
    reportFilter[name] = value;
    render();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.name !== "userText" || e.isComposing) return;
  userFilter.text = e.target.value;
  render();
  const box = $("[name=userText]");
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
});
document.addEventListener("compositionend", (e) => {
  if (e.target.name === "userText")
    e.target.dispatchEvent(new Event("input", { bubbles: true }));
});

async function start() {
  page = sessionStorage.getItem("page") || "總覽";
  invite = location.hash.match(/^#class=([a-f0-9-]{36})$/)?.[1] || null;
  await load();
  await joinInvite();
  // The admin entrance asks for an admin account even when a student is signed in.
  if (location.pathname === "/admin" && !state.guest && !admin) {
    const { identities } = state;
    state = { guest: true, identities };
    return render();
  }
  if (!state.guest) {
    stayHere();
    await fetchPage();
  }
  render();
}
// Opening a shared link in a tab that already shows the site only changes the hash.
addEventListener("hashchange", () => {
  if (location.hash.startsWith("#class=")) location.reload();
});
start().catch((error) => {
  $("main").innerHTML = `<p class="empty">載入失敗。${esc(error.message)}</p><button class="primary" id="reload">重新載入</button>`;
  $("#reload").onclick = () => location.reload();
});

function jobView(v) {
  const job = v.job;
  if (!job)
    return v.src.startsWith("yt:") && !v.segments.length
      ? "<small>尚無字幕，僅可播放</small>"
      : "";
  if (job.state === "failed")
    return (
      '<p class="error">' +
      esc(job.error) +
      "</p>" +
      (v.mounted ? "" : btn("retry:" + v.id, "重新處理", "repeat-2", "outline"))
    );
  if (job.state === "completed") return '<small class="ready">處理完成</small>';
  const label =
    job.state === "queued"
      ? "檢查影片格式"
      : job.state === "waiting"
        ? "等待轉錄"
        : job.percent < 5
          ? "載入語音模型"
          : job.percent >= 97
            ? "儲存字幕"
            : "語音轉文字";
  return (
    '<div class="job">' +
    label +
    " · " +
    job.percent +
    '%<progress max="100" value="' +
    job.percent +
    '"></progress></div>'
  );
}
let polling = false;
setInterval(async () => {
  if (polling || dialog.open || !state || state.guest || document.hidden) return;
  const reviewing = page === "短影音" && !student && studioTab === "review";
  const pending = reviewing
    ? data?.some((a) => a.status === "處理中")
    : ["課程管理", "學習室", "我的課程"].includes(page) &&
      state.courses
        .flatMap((c) => c.videos)
        .some((v) => ["queued", "waiting", "processing"].includes(v.job?.state));
  if (!pending) return;
  polling = true;
  try {
    const previous = page;
    const oldVideo = video?.id;
    const oldCount = video?.segments.length;
    const position = video?.position;
    if (reviewing) {
      const rows = await api("reviews");
      if (page !== previous || studioTab !== "review" || dialog.open) return;
      data = rows;
      return render();
    }
    await load();
    if (previous !== page || dialog.open) return;
    if (page !== "學習室") render();
    else if (oldVideo === video?.id) {
      video.position = position;
      if (oldCount === video.segments.length) return;
      const track = $("#stage video")?.textTracks[0];
      if (track)
        for (const s of video.segments)
          track.addCue(new VTTCue(s.start, Math.max(s.start, s.end - 0.1), s.text));
      list();
      chat();
      header();
      toast("字幕已就緒");
    }
  } catch (error) {
    showError(error);
  } finally {
    polling = false;
  }
}, 3000);
function selectLineCourse() {
  modal(
    "切換課程",
    state.courses
      .map((c) =>
        btn(
          "lineCourse:" + c.id,
          c.title + " · " + c.videos.length + " 堂",
          "book-open",
          "outline",
        ),
      )
      .join("") || empty("目前沒有已發布的修課課程"),
  );
}
function renderLine() {
  const scope = state.courses.find((c) => c.id === state.line?.course);
  const bound = !!state.line;
  const rows =
    scope?.questions.filter((q) => q.thread === state.line.thread) || [];
  const pending =
    scope && waiting?.thread === state.line.thread ? pendingBubble() : "";
  const intro = bound
    ? "已綁定 " +
      esc(state.me.name) +
      "。選擇課程後就能提問，也可以輸入「切換課程」。"
    : "這是 LINE 模擬聊天室。綁定示範帳號後，就可以用課程字幕提問。";
  $("main").innerHTML = `<section class="linePhone">
	 <div class="lineTitle"><div><strong>FocusFlow 助教</strong><small>LINE 模擬 · ${esc(scope?.title || "課程問答")}</small></div>${bound ? btn("unbind", "解除綁定") : ""}</div>
	 <div id="lineMessages" aria-live="polite"><div class="answer"><div>${intro}</div></div>
	 ${scope ? bubbles(rows, scope) + pending : btn(bound ? "lineSelect" : "lineCode", bound ? "選擇課程" : "模擬綁定", "messages-square", "bind")}</div>
	 ${scope ? `<div class="quick">${btn("lineSelect", "切換課程", "repeat-2")}${btn("lineNew", "新對話", "plus")}</div><form id="lineAsk"><input required maxlength="100" placeholder="輸入課程問題…" aria-label="LINE 提問"><button aria-label="送出訊息">${icon("send")}</button></form>` : ""}
	 </section>`;
  const log = $("#lineMessages");
  log.scrollTop = log.scrollHeight;
  if (!scope) return;
  $("#lineAsk").onsubmit = async (e) => {
    e.preventDefault();
    const box = $("#lineAsk input");
    const question = box.value.trim();
    if (!question || box.disabled) return;
    if (question === "切換課程") {
      box.value = "";
      selectLineCourse();
      return;
    }
    box.disabled = true;
    try {
      await api("ask", {
        course: scope.id,
        thread: state.line.thread,
        question,
      });
      await load();
      if (page === "LINE") renderLine();
    } catch (error) {
      showError(error);
    } finally {
      box.disabled = false;
    }
  };
}
