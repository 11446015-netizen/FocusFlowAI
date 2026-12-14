import icons from "./icons.js";
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (n) => icons[n] || "";
const time = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
const btn = (action, label = "", symbol = "", cls = "", title = "") =>
  `<button type="button" class="${cls}" data-action="${esc(action)}" title="${esc(title || label)}">${icon(symbol)}${esc(label)}</button>`;
const empty = (t) => `<p class="empty">${esc(t)}</p>`;
const input = (name, label, value = "", type = "text", required = true) =>
  `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${required ? "required" : ""} maxlength="100"></label>`;
const area = (name, label, value = "", max = 500) =>
  `<label>${label}<textarea name="${name}" required maxlength="${max}">${esc(value)}</textarea></label>`;
const select = (name, items, value) =>
  `<select name="${name}">${items.map((i) => `<option ${i === value ? "selected" : ""}>${esc(i)}</option>`).join("")}</select>`;
const card = (body) => `<article>${body}</article>`;
const dialog = $("dialog");
let state,
  course,
  video,
  student,
  admin,
  thread,
  page = "學習室",
  tab = "影片清單",
  timer,
  objectURL,
  clipEnd,
  playingClip = false;
const uid = () => crypto.randomUUID();
const toast = (message) => {
  $("#toast").textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").textContent = ""), 3600);
};
async function api(action, values = {}) {
  const r = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...values }),
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.error);
  return result;
}
async function load() {
  state = await api("state");
  student = state.me.role === "學生";
  admin = state.me.role === "管理員";
  course = state.courses.find((c) => c.id === course?.id) || state.courses[0];
  video = course?.videos.find((v) => v.id === video?.id) || course?.videos[0];
  if (!thread)
    thread =
      course?.questions.findLast((q) => !q.thread.startsWith("line-"))
        ?.thread || uid();
  if (!student && page === "學習室") page = "課程管理";
  if (student && !video && page === "學習室") page = "我的課程";
}
async function refresh() {
  await load();
  render();
}
async function mutate(action, values, message = "已儲存") {
  const result = await api(action, values);
  dialog.close();
  await refresh();
  toast(message);
  return result;
}
function modal(title, body, submit, label = "儲存") {
  dialog.innerHTML = `<form><div class="row"><h2>${esc(title)}</h2>${btn("close", "", "x", "", "關閉")}</div>${body}${submit ? `<button class="primary">${label}</button>` : ""}</form>`;
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const submitter = e.submitter;
    if (submitter) submitter.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(e.target)));
    } catch (error) {
      showError(error);
    } finally {
      if (submitter) submitter.disabled = false;
    }
  };
  dialog.showModal();
}
function showError(error) {
  if (dialog.open) {
    dialog.querySelector(".error")?.remove();
    dialog
      .querySelector("form")
      .insertAdjacentHTML(
        "beforeend",
        `<p class="error">${esc(error.message)}</p>`,
      );
  } else toast(error.message);
}
function header() {
  const nav = student
    ? {
        學習室: "book-open",
        我的課程: "library",
        短影音: "clapperboard",
        收藏: "bookmark",
        LINE: "messages-square",
      }
    : {
        課程管理: "library",
        短影音: "clapperboard",
        統計: "layout-dashboard",
        ...(admin ? { 使用者: "users", 公告: "megaphone" } : {}),
      };
  $("header").innerHTML =
    `<div class="wrap"><strong class="brand"><i>▶</i>FocusFlow<span>AI</span></strong>
 <nav>${Object.entries(nav)
   .map(([name, symbol]) =>
     btn("page:" + name, name, symbol, page === name ? "active" : ""),
   )
   .join("")}</nav>
 <div class="tools">${btn("report", "", "circle-help", "", "問題回報")}${btn("notices", "", "bell", state.notices.some((n) => !n.seen) ? "unread" : "", "通知")}
 <button class="profile" data-action="profile"><b>${esc(state.me.name[0])}</b><span>${esc(state.me.name)}<small>${state.me.role} · 示範身分</small></span>${icon("chevron-down")}</button></div></div>`;
}
function render(deferVideo = false) {
  header();
  clipEnd = null;
  playingClip = false;
  if (objectURL) {
    URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  if (page === "LINE" && student) {
    renderLine();
    return;
  }
  if (page === "學習室" && video) {
    $("main").innerHTML =
      `<div class="crumb">${btn("page:我的課程", "我的課程")}${icon("chevron-right")}<span>${esc(course.title)}</span>${icon("chevron-right")}<button class="lessonPicker" data-action="lessons" title="切換堂次">第 ${course.videos.indexOf(video) + 1} 堂 ${icon("chevron-down")}</button></div>
 <div class="workspace"><section class="learn"><div id="stage"></div>
 <div class="row lesson"><h1>${esc(video.title)}</h1>${btn("save", video.saved ? "已收藏" : "收藏", "bookmark", video.saved ? "tint" : "outline")}</div>
 <div class="progress">${icon("graduation-cap")}${esc(course.title)}<div class="meter"><i></i></div><span></span></div>
 <div class="tabs">${["影片清單", "逐字稿"].map((t) => btn("tab:" + t, t, t === "影片清單" ? "list-video" : "file-text", tab === t ? "active" : "")).join("")}</div><div id="list"></div></section>
 <aside><div class="row chatHead"><h2><i>${icon("sparkles")}</i>AI 學習助教</h2>${btn("history", "", "history", "", "對話紀錄")}${btn("new", "", "plus", "", "新對話")}</div>
 <div id="messages" aria-live="polite"></div>
 <form id="ask"><textarea rows="2" placeholder="輸入課程相關問題…" maxlength="100" aria-label="向助教提問" required></textarea><div class="row"><small>依課程字幕檢索</small><button class="primary" aria-label="送出問題">${icon("arrow-up")}</button></div></form></aside></div>`;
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
  } else {
    $("main").innerHTML =
      `<div class="row heading"><h1>${page}</h1>${page === "課程管理" ? btn("course", "新增課程", "plus", "primary") : ""}</div><section class="grid">${other()}</section>`;
  }
}
function studentLessons(c) {
  if (!c.videos.length) return empty("等待教師加入影片");
  const next = c.videos.find((v) => !v.done);
  const completed = c.videos.filter((v) => v.done).length;
  return `<div class="row"><p>已完成 ${completed} / ${c.videos.length}</p>
    ${btn("play:" + (next || c.videos[0]).id, next ? "進入課程" : "複習第一堂", "play", "primary")}
    </div>${lessonChoices(c)}`;
}
function lessonChoices(c, current = null) {
  return c.videos.map((v, i) => {
    const status = v.done ? "已完成" : v.position > 0 ? "學習中" : "未開始";
    return `<button type="button" class="lessonChoice" data-action="play:${v.id}" ${v === current ? 'aria-current="true"' : ""}>
      <span>第 ${i + 1} 堂</span><strong>${esc(v.title)}</strong>
      <small>${status}</small>${icon(v.done ? "circle-check" : "circle-play")}
    </button>`;
  }).join("");
}
function list() {
  $("#list").innerHTML =
    tab === "影片清單"
      ? course.videos
          .map(
            (v, i) =>
              `<button class="item ${v === video ? "current" : ""}" data-action="play:${v.id}"><span>${v === video ? icon("circle-play") : String(i + 1).padStart(2, "0")}</span>${esc(v.title)}${v.done ? icon("circle-check") : ""}<small>${v.segments.length ? time(v.segments.at(-1).end) : ""}</small></button>`,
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
      const tx = db.transaction("videos", file ? "readwrite" : "readonly");
      const table = tx.objectStore("videos");
      const op =
        file === null
          ? table.delete(key)
          : file
            ? table.put(file, key)
            : table.get(key);
      tx.oncomplete = () => {
        db.close();
        resolve(op.result);
      };
      tx.onabort = () => reject(Error("瀏覽器儲存空間不足"));
    };
  });
}
async function stage(start = video.position || 0, autoplay = false) {
  const node = $("#stage");
  if (video.src.startsWith("yt:")) {
    node.innerHTML = `<iframe allowfullscreen allow="autoplay" src="https://www.youtube-nocookie.com/embed/${video.src.slice(3)}?start=${Math.floor(start)}&autoplay=${+autoplay}${clipEnd ? "&end=" + Math.ceil(clipEnd) : ""}"></iframe>`;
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
  const track = el.addTextTrack("captions", "繁體中文", "zh-TW");
  for (const s of video.segments)
    track.addCue(new VTTCue(s.start, s.end, s.text));
  track.mode = "showing";
  el.currentTime = start;
  el.onplay = () => node.classList.add("started");
  el.onerror = () => toast("無法播放，請檢查影片格式");
  let previous = start;
  el.ontimeupdate = () => {
    if (clipEnd && el.currentTime >= clipEnd) {
      el.pause();
      clipEnd = null;
    }
    if (playingClip) return;
    video.position = el.currentTime;
    if (!video.done && el.currentTime >= el.duration * 0.8) {
      video.done = 1;
      progress();
      list();
      toast("完成這堂課了！");
      save();
    }
    if (Math.abs(previous - el.currentTime) > 4) {
      previous = el.currentTime;
      save();
    }
  };
  el.onpause = () => {
    if (el.isConnected && !playingClip) save();
  };
  if (autoplay) el.play().catch(() => toast("請按播放鍵開始"));
}
function save() {
  if (!student || !video) return;
  return api("progress", {
    course: course.id,
    video: video.id,
    position: video.position || 0,
    done: video.done,
    saved: video.saved,
  }).catch(showError);
}
function bubbles(rows, scope) {
  return rows
    .map(
      (q) =>
        `<div class="question">${esc(q.question)}</div><div class="answer">${icon("sparkles")}<div>${esc(q.answer)}${JSON.parse(
          q.citations,
        )
          .map((s) =>
            scope.videos.some((v) => v.id === s.video)
              ? btn(
                  "seek:" + s.video + ":" + s.start,
                  time(s.start) + " · " + s.lesson + " / " + s.title,
                  "circle-play",
                  "citation",
                )
              : empty("來源已移除"),
          )
          .join("")}</div></div>`,
    )
    .join("");
}
function chat() {
  const rows = course.questions.filter((q) => q.thread === thread);
  const suggestions = video.segments.slice(
    video.src === "/0.mp4" ? 2 : 0,
    video.src === "/0.mp4" ? 5 : 3,
  );
  $("#messages").innerHTML = rows.length
    ? bubbles(rows, course)
    : `<div class="welcome"><div class="orb">${icon("sparkles")}</div><h2>想了解哪個觀念？</h2><p>問我課程內容，點選回答中的時間戳，<br>就能回到影片裡的講解。</p></div>
 <div class="suggestions">${suggestions.length ? "<small>試著問問</small>" : ""}${suggestions.map((s) => btn("suggest:" + s.id, { 主鍵的作用: "主鍵和外鍵有什麼差別？", 外鍵與參照完整性: "外鍵如何維護參照完整性？", 多對多關係: "如何設計多對多關係？" }[s.title] || "請解釋" + s.title + "？", "message-circle")).join("")}</div>`;
  if (rows.length) $("#messages").scrollTop = $("#messages").scrollHeight;
}
async function ask(e) {
  e.preventDefault();
  const box = $("#ask textarea");
  if (!box.value.trim() || box.disabled) return;
  box.disabled = true;
  try {
    await api("ask", { course: course.id, question: box.value, thread });
    await load();
    box.value = "";
    if ($("#messages")) chat();
  } catch (error) {
    showError(error);
  } finally {
    box.disabled = false;
  }
}
const producedShorts = {
  "/0.mp4": {
    source: "主鍵的作用",
    file: "primary-key",
    title: "兩個林子晴，誰考了 95 分？",
    summary: "用學號找出正確的成績，看看主鍵為什麼必須唯一且不能為空。",
  },
  "/1.mp4": {
    source: "資料表連接",
    file: "inner-join",
    title: "INNER JOIN 之後，小宇去哪了？",
    summary: "把學生表和選課表連起來，再換成 LEFT JOIN 看看誰回來了。",
  },
};

function shortFeature(v, h, segment) {
  const reel = producedShorts[v.src];
  if (!reel || segment.title !== reel.source || segment.start !== 25.5)
    return null;
  return v.shorts.find(item => item.segment === segment.id)?.id === h.id ? reel : null;
}

function shortCard(v, h) {
  const s = v.segments.find(item => item.id === h.segment);
  const reel = shortFeature(v, h, s);
  const review = btn("review:" + v.id + ":" + h.id, "審核腳本", "pencil", "tint");
  if (!reel) {
    const play = btn("clip:" + v.id + ":" + s.start + ":" + s.end, "播放課程片段", "play", "primary");
    return card(`<small>課程片段 · ${esc(v.title)} · ${esc(h.status)}</small><h2>${esc(s.title)}</h2><p>${esc(h.script)}</p>${student ? play : review}`);
  }
  const source = btn("seek:" + v.id + ":" + s.start, "回到課程 " + time(s.start), "book-open", "tint");
  return `<article class="reel">
    <video aria-label="${reel.title}" controls playsinline preload="metadata" poster="/${reel.file}.jpg" src="/${reel.file}.mp4"></video>
    <div><small>${esc(v.title)} · ${esc(h.status)}</small><h2>${reel.title}</h2>
    <p>${esc(h.script === s.text ? reel.summary : h.script)}</p>${student ? source : review}</div>
  </article>`;
}
document.addEventListener("play", (event) => {
  if (!event.target.matches?.(".reel video")) return;
  for (const player of document.querySelectorAll(".reel video")) {
    if (player !== event.target) player.pause();
  }
}, true);

function other() {
  const courses = state.courses;
  const videos = courses.flatMap((c) => c.videos);
  const members = state.members;
  if (page === "統計")
    return (
      [
        ["課程", courses.length],
        ["影片", videos.length],
        ["修課人次", courses.reduce((n, c) => n + c.roster.length, 0)],
        ["完課影片人次", videos.reduce((n, v) => n + v.completed, 0)],
        ["提問", courses.flatMap((c) => c.questions).length],
      ]
        .map(([key, n]) => card(`<small>${key}</small><h1>${n}</h1>`))
        .join("") +
      courses
        .map((c) =>
          card(
            `<h2>${esc(c.title)} · 近期提問</h2>${
              c.questions
                .slice(-10)
                .reverse()
                .map((q) => `<p>${esc(q.question)}</p>`)
                .join("") || empty("尚無提問")
            }`,
          ),
        )
        .join("")
    );
  if (page === "公告")
    return (
      btn("notice", "發布全站公告", "megaphone", "primary") +
      state.notices.map((n) => card(esc(n.body))).join("")
    );
  if (page === "使用者")
    return members
      .map((u) =>
        card(
          `<h2>${esc(u.name)}</h2><p>${u.role} · ${esc(u.email)}</p>${u.id === state.me.id ? "目前身分" : btn("enable:" + u.id, u.enabled ? "停用" : "啟用", "", "outline")}`,
        ),
      )
      .join("");
  if (page === "收藏")
    return (
      videos
        .filter((v) => v.saved)
        .map((v) => card(btn("play:" + v.id, v.title, "circle-play", "tint")))
        .join("") || empty("在影片下方按「收藏」，就能在這裡找到它。")
    );
  if (page === "短影音")
    return (
      videos
        .flatMap((v) => v.shorts.map((h) => shortCard(v, h)))
        .join("") ||
      empty(
        student
          ? "還沒有已發布的短影音"
          : "可從課程管理挑選影片片段製作短影音。",
      )
    );
  return (
    courses
      .map((c) =>
        card(`<small>${esc(c.status)} · ${c.videos.length} 堂課</small><h2>${esc(c.title)}</h2><p>${esc(c.description)}</p>
 ${
   student
     ? studentLessons(c)
     : `<div class="actions">${btn("course:" + c.id, "編輯", "pencil")}${btn("roster:" + c.id, "名單 (" + c.roster.length + ")", "users")}${btn("upload:" + c.id, "加入影片", "upload", "tint")}${c.status === "已發布" ? btn("invite:" + c.id, "分享課程", "send") : ""}${btn("faq:" + c.id, "常見問題", "messages-square")}${btn("remove:" + c.id, "", "trash-2", "", "刪除課程")}</div>
 ${c.videos.map((v) => `<div class="line mediaRow"><span>${esc(v.title)}<small>${v.segments.length} 段字幕 · ${v.completed} 人完成</small></span>${jobView(v)}<div class="actions">${v.segments.length ? btn("proof:" + v.id, "校稿", "file-text") : ""}${v.segments.length ? btn("script:" + v.id, "製作短片") : ""}${btn("remove:" + c.id + ":" + v.id, "", "trash-2", "", "刪除影片")}</div></div>`).join("")}`
 }`),
      )
      .join("") || empty("目前沒有可用的課程")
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
function upload(id) {
  modal(
    "加入影片",
    input("title", "影片名稱（留空使用檔名）", "", "text", false) +
      '<small>一次最多 10 支影片，批次匯入請搭配同檔名字幕。MP4 會上傳至教室主機。留空字幕時自動辨識中文語音。YouTube 請另附字幕。</small><label>本機影片<input type="file" name="file" accept=".mp4,video/mp4" multiple></label>' +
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
      const failed = [];
      const batch = $("#batch");
      for (const [index, file] of files.entries()) {
        const title =
          files.length === 1 && f.title
            ? f.title
            : file
              ? stem(file)
              : "YouTube 教材";
        const subtitle =
          files.length === 1
            ? subtitles[0]
            : subtitles.find((sub) => stem(sub) === stem(file));
        batch.textContent = "匯入中 " + (index + 1) + " / " + files.length;
        let src;
        try {
          const segments = subtitle
            ? parseSubtitles(await subtitle.text())
            : [];
          if (file) {
            if (file.size > 500 * 1024 * 1024) throw Error("每支上限 500 MB");
            const { token } = await api("begin", {
              course: id,
              size: file.size,
            });
            src = "/media/" + token;
            const chunk = 4 * 1024 * 1024;
            for (let offset = 0; offset < file.size; offset += chunk) {
              const res = await fetch("/upload", {
                method: "POST",
                headers: {
                  "content-type": "application/octet-stream",
                  "x-upload": token,
                  "x-course": String(id),
                  "x-offset": String(offset),
                },
                body: file.slice(offset, offset + chunk),
              });
              if (!res.ok) throw Error((await res.json()).error);
              batch.textContent =
                "上傳 " +
                (index + 1) +
                " / " +
                files.length +
                " · " +
                Math.min(
                  100,
                  Math.floor(((offset + chunk) * 100) / file.size),
                ) +
                "%";
            }
          } else {
            const match = f.link.match(
              /(?:youtu\.be\/|youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/))([\w-]{11})/,
            );
            if (!match) throw Error("請輸入有效的 YouTube 連結");
            src = "yt:" + match[1];
          }
          await api("video", { course: id, title, src, segments });
        } catch (error) {
          if (src?.startsWith("/media/"))
            await api("discard", { course: id, token: src.slice(7) }).catch(
              () => {},
            );
          failed.push(title + "：" + error.message);
        }
      }
      await refresh();
      if (!batch.isConnected || !dialog.open) {
        toast(
          "已匯入 " +
            (files.length - failed.length) +
            " 支，失敗 " +
            failed.length +
            " 支",
        );
        return;
      }
      if (failed.length) {
        batch.textContent = "";
        dialog.querySelector("[name=file]").value = "";
        throw Error(
          "成功 " +
            (files.length - failed.length) +
            " 支，請重新選擇失敗項目。" +
            failed.join("、"),
        );
      }
      dialog.close();
      toast("已匯入 " + files.length + " 支影片");
    },
    "匯入",
  );
}
async function act(button) {
  const [action, key, extra, end] = button.dataset.action.split(":");
  const id = Number(key);
  const c = state.courses.find((c) => c.id === id);
  const parent = state.courses.find((c) => c.videos.some((v) => v.id === id));
  const v = parent?.videos.find((v) => v.id === id);
  switch (action) {
    case "invite": {
      const result = await api("invite", { course: id });
      const link = location.origin + "/#class=" + result.token;
      modal(
        "分享已發布課程",
        '<p>用另一台裝置開啟連結，即可用學生身分加入。持有連結的人都能加入這門課，停用後已加入的學生仍可繼續學習。</p><input readonly id="shareLink" value="' +
          esc(link) +
          '">' +
          btn("copy", "複製連結", "send", "primary") +
          btn("cancelInvite:" + id, "停用連結", "x"),
      );
      break;
    }
    case "copy":
      $("#shareLink").select();
      await navigator.clipboard.writeText($("#shareLink").value);
      button.textContent = "已複製";
      break;
    case "cancelInvite":
      await mutate("cancelInvite", { course: id }, "連結已停用");
      break;
    case "retry":
      await mutate("retry", { course: parent.id, video: id }, "已重新排程");
      break;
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
      modal(
        "校對 · " + time(segment.start),
        area("text", "字幕文字", segment.text, 1500),
        (f) =>
          mutate(
            "correct",
            {
              ...f,
              course: parent.id,
              segment: segment.id,
              original: segment.text,
            },
            "字幕已更新，後續提問會使用新內容",
          ),
      );
      break;
    }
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
    case "close":
      dialog.close();
      break;
    case "page":
      page = key;
      render();
      break;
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
      const same = video === v && page === "學習室" && $("video");
      if (course !== parent)
        thread =
          parent.questions.findLast((q) => !q.thread.startsWith("line-"))
            ?.thread || uid();
      course = parent;
      video = v;
      page = "學習室";
      if (!same || action === "play") render(action !== "play");
      playingClip = action === "clip";
      clipEnd = Number(end) || null;
      if (action !== "play") {
        const player = $("video");
        if (player) {
          player.currentTime = Number(extra);
          player.play().catch(() => toast("請按播放鍵"));
        } else await stage(Number(extra), true);
      }
      $("#stage").scrollIntoView({ block: "nearest" });
      break;
    }
    case "suggest":
      $("#ask textarea").value = button.textContent.trim();
      $("#ask").requestSubmit();
      break;
    case "new":
      thread = uid();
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
      dialog.close();
      chat();
      break;
    case "profile":
      modal(
        "切換示範身分",
        "<small>每個瀏覽器都有獨立的示範教室。切換身分可查看同一份資料。</small>" +
          state.members
            .filter((u) => u.enabled)
            .map((u) =>
              btn(
                "switch:" + u.id,
                u.role + " · " + u.name,
                u.id === state.me.id ? "check" : "user-round",
                u.id === state.me.id ? "tint" : "outline",
              ),
            )
            .join("") +
          input("name", "目前顯示名稱", state.me.name),
        (f) => mutate("profile", f),
        "更新名稱",
      );
      break;
    case "switch":
      page = "學習室";
      course = video = thread = null;
      await mutate("switch", { user: id }, "已切換身分");
      break;
    case "notices":
      modal(
        "通知中心",
        btn("read", "全部已讀", "check", "tint") +
          state.notices
            .map((n) =>
              btn(
                "read:" + n.id,
                n.body,
                n.seen ? "check" : "bell",
                n.seen ? "" : "outline",
              ),
            )
            .join(""),
      );
      break;
    case "read":
      await mutate("read", { id: id || null }, "已讀");
      break;
    case "report":
      modal(
        "問題回報",
        state.reports
          .map((r) =>
            card(
              `<small>${esc(r.name)} · ${esc(r.status)}</small><p>${esc(r.body)}</p>${esc(r.reply)}${admin ? btn("reply:" + r.id, "處理", "pencil") : ""}`,
            ),
          )
          .join("") + area("body", "描述問題（請勿填寫私人資訊）", "", 600),
        (f) => mutate("report", f),
        "送出回報",
      );
      break;
    case "reply":
      modal(
        "處理回報",
        select("status", ["處理中", "已解決", "已關閉"]) +
          area("reply", "回覆"),
        (f) => mutate("reply", { ...f, id }),
      );
      break;
    case "notice":
      modal(
        "發布公告",
        area("body", "公告內容"),
        (f) => mutate("notice", f),
        "發布",
      );
      break;
    case "enable":
      await mutate("enable", { user: id });
      break;
    case "course":
      modal(
        c ? "編輯課程" : "新增課程",
        input("title", "課程名稱", c?.title) +
          area("description", "課程說明", c?.description) +
          select("status", ["草稿", "已發布", "已封存"], c?.status),
        (f) => mutate("course", { ...f, course: c?.id }),
      );
      break;
    case "roster":
      modal(
        "修課名單",
        [...state.members, ...c.guests]
          .filter((u) => c.roster.includes(u.id))
          .map(
            (u) =>
              `<div class="row">${esc(u.email || u.name + " · 訪客 " + u.id)}${btn("revoke:" + id + ":" + u.id, "撤銷")}</div>`,
          )
          .join("") +
          area("emails", "學生 Email（可貼上多行示範信箱）", "", 10000),
        (f) => mutate("enroll", { ...f, course: id }),
        "加入名單",
      );
      break;
    case "revoke":
      await mutate("revoke", { course: id, user: Number(extra) });
      break;
    case "faq":
      modal(
        "常見問題快取",
        c.faqs
          .map((f) => card(esc(f.question) + " · 命中 " + f.hits + " 次"))
          .join("") || empty("尚無可重用的回答"),
        () => mutate("clearFAQ", { course: id }),
        "清除快取",
      );
      break;
    case "upload":
      upload(id);
      break;
    case "remove":
      modal(
        "確認刪除",
        `<p>將刪除${extra ? "影片" : "整門課程"}和相關進度，無法復原。</p>`,
        async () => {
          const remove = c.videos.filter(
            (v) => !extra || v.id === Number(extra),
          );
          await mutate(
            "remove",
            { course: id, video: Number(extra) || null },
            "已刪除",
          );
          for (const v of remove)
            if (v.src.startsWith("local:")) await storeVideo(v.src, null);
        },
        "確定刪除",
      );
      break;
    case "script": {
      const choices = v.segments
        .map((s) =>
          btn(
            "draft:" + id + ":" + s.id,
            time(s.start) + " " + s.title,
            "clapperboard",
            "outline",
          ),
        )
        .join("");
      modal("選取片段產生腳本", choices);
      break;
    }
    case "draft":
    case "review": {
      const h = v.shorts.find(
        (h) => h.id === Number(extra) && action === "review",
      );
      const s = v.segments.find((s) => s.id === (h?.segment || Number(extra)));
      const reel = h && shortFeature(v, h, s);
      modal(
        h ? "審核短影音" : "短影音腳本",
        (reel ? `<small>獨立短影音 · ${reel.title}</small>` : `<small>播放原片 ${time(s.start)} – ${time(s.end)}</small>`) +
          area("script", "重點說明", reel && h.script === s.text ? reel.summary : h?.script || s.text, 1500) +
          (h
            ? select("status", ["待審核", "已發布", "退回修改"], h.status)
            : ""),
        (f) =>
          mutate("short", {
            ...f,
            course: parent.id,
            segment: s.id,
            id: h?.id,
          }),
        h ? "更新" : "送審",
      );
      break;
    }
  }
}
function renderTabs() {
  document
    .querySelectorAll(".tabs button")
    .forEach((b) => b.classList.toggle("active", b.textContent.trim() === tab));
  list();
}
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-action]");
  if (button) act(button).catch(showError);
});
async function start() {
  await load();
  const token = location.hash.match(/^#class=([a-f0-9-]{36})$/)?.[1];
  if (token) {
    try {
      const result = await api("join", { token });
      course = { id: result.id };
      video = thread = null;
      page = "學習室";
      await load();
      history.replaceState(null, "", location.pathname);
      toast("已加入 " + course.title);
    } catch (e) {
      toast(e.message);
    }
  }
  render();
}
start().catch((error) => {
  $("main").textContent = "載入失敗，請重新整理。" + error.message;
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
      btn("retry:" + v.id, "重新轉錄", "repeat-2", "outline")
    );
  if (job.state === "completed") return '<small class="ready">轉錄完成</small>';
  const label =
    job.state === "queued"
      ? "等待處理"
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
  if (
    polling ||
    dialog.open ||
    !state ||
    document.hidden ||
    !["課程管理", "學習室", "我的課程"].includes(page)
  )
    return;
  const pending = state.courses
    .flatMap((c) => c.videos)
    .some((v) => ["queued", "processing"].includes(v.job?.state));
  if (!pending) return;
  polling = true;
  try {
    const previous = page;
    const oldVideo = video?.id;
    const oldCount = video?.segments.length;
    await load();
    if (previous !== page || dialog.open) return;
    if (page !== "學習室") render();
    else if (oldVideo === video?.id && oldCount !== video.segments.length) {
      const player = $("video");
      const track = player?.textTracks[0];
      if (track)
        for (const s of video.segments)
          track.addCue(new VTTCue(s.start, s.end, s.text));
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
  const intro = bound
    ? "已綁定 " +
      esc(state.me.name) +
      "。選擇課程後就能提問，也可以輸入「切換課程」。"
    : "這是 LINE 模擬聊天室。綁定示範帳號後，就可以用課程字幕提問。";
  $("main").innerHTML = `<section class="linePhone">
 <div class="lineTitle"><div><strong>FocusFlow 助教</strong><small>LINE 模擬 · ${esc(scope?.title || "課程問答")}</small></div>${bound ? btn("unbind", "解除綁定") : ""}</div>
 <div id="lineMessages" aria-live="polite"><div class="answer"><div>${intro}</div></div>
 ${scope ? bubbles(rows, scope) : btn(bound ? "lineSelect" : "lineCode", bound ? "選擇課程" : "模擬綁定", "messages-square", "bind")}</div>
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
