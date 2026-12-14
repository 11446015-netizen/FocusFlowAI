import { badge, bars, btn, card, empty, esc, icon, meter, select, tile, time, when } from "./ui.js";

const line = (body) => `<div class="line row">${body}</div>`;

export function studentHome(d, me, demo) {
  const resume = d.resume.filter((v) => !v.done)[0] || d.next || d.resume[0];
  return `${
    resume
      ? card(
          `<small>${esc(resume.course)}</small><h2>${esc(resume.title)}</h2>${meter(resume.percent)}
           <div class="row"><small>${resume.percent ? `看到 ${time(resume.position)} · ${resume.percent}%` : "還沒開始"}</small>${btn("play:" + resume.id, resume.percent && !resume.done ? "繼續看" : resume.done ? "再看一次" : "開始看", "play", "primary")}</div>`,
          "full resume",
        )
      : card(
          `<h2>${esc(me.name)}，歡迎！</h2>${demo ? `<p>你還沒有課程，可以先加入示範課程「${esc(demo)}」試用。</p>${btn("joinDemo", "加入示範課程", "plus", "primary")}` : ""}<p>老師把你加入課程後，課程會出現在這裡。請向老師要課程分享連結，或告知你的註冊信箱。</p>`,
          "full",
        )
  }
  <div class="tiles">${tile("本週提問", d.week)}${tile("平均學習進度", d.average + "%")}${tile("累計提問", d.total)}${tile("有找到答案", d.hitRate === null ? "—" : d.hitRate + "%", "其餘為教材沒講到的問題")}</div>
  ${card(
    `<h2>課程進度</h2>${
      d.progress
        .map(
          (c) =>
            `<div class="line stack"><div class="row"><strong>${esc(c.title)}</strong><small>完成 ${c.done} / ${c.total} 堂</small></div>${meter(c.percent)}</div>`,
        )
        .join("") || empty("目前沒有已發布的課程")
    }${btn("page:我的課程", "查看全部", "library", "tint")}`,
  )}
  ${card(
    `<h2>最近觀看</h2>${
      d.resume
        .map((v) =>
          line(
            `<span>${esc(v.title)}<small>${when(v.updated)} · ${v.percent}%</small></span>${btn("play:" + v.id, "", "circle-play", "tint", "播放 " + v.title)}`,
          ),
        )
        .join("") || empty("看過的影片會列在這裡")
    }`,
  )}
  ${card(
    `<h2>最近提問</h2>${
      d.recent
        .map((q) =>
          line(
            `<span>${esc(q.question)}<small>${esc(q.title)} · ${when(q.created)}</small></span>${btn("recall:" + q.course + ":" + q.thread, "", "message-circle", "tint", "回到這段對話")}`,
          ),
        )
        .join("") || empty("在學習室向助教提問，紀錄會留在這裡")
    }${btn("page:LINE", "前往 LINE 提問", "messages-square", "tint")}`,
  )}
  ${card(`<h2>近 7 天提問</h2>${bars(d.daily, "則提問")}<small>${d.quota.limit ? `${d.quota.period}還可以問 ${d.quota.left} 次` : "提問次數不限"}</small>`)}`;
}

const hotTopics = (topics) =>
  topics
    .map((t) =>
      line(
        `<span>${esc(t.title)}<small>${t.people} 人問過 · 共 ${t.times} 次${t.examples[0] ? " · " + esc(t.examples[0]) : ""}</small></span>${
          t.script
            ? btn("script:" + t.script, "看腳本", "file-text")
            : btn("topic:" + t.course + ":" + t.key, "建立腳本", "plus", "tint")
        }`,
      ),
    )
    .join("") || empty("學生開始提問後，相近的問題會合併成主題");

export function teacherHome(d, state) {
  return `<div class="tiles">${tile("授課課程", d.courses)}${tile("影片", d.videos, d.segments + " 段字幕可檢索")}${tile("修課學生", d.students)}${tile("學生提問", d.questions)}</div>
  ${d.pending ? card(`<div class="row"><span>有 ${d.pending} 支短片等待審核</span>${btn("review", "前往審核", "clapperboard", "primary")}</div>`, "full") : ""}
  ${card(`<h2>近 14 天提問</h2>${bars(d.daily, "則提問")}`)}
  ${card(`<h2>學生常問</h2>${hotTopics(d.hot)}`)}
  ${card(
    `<div class="row"><h2>最近上傳</h2>${btn("page:課程管理", "課程管理", "library")}</div>${
      d.recent
        .map((v) =>
          line(
            `<span>${esc(v.title)}<small>${esc(v.course)} · ${v.segments} 段字幕</small></span>${badge(jobName(v))}`,
          ),
        )
        .join("") || empty("還沒有影片")
    }`,
  )}
  ${card(
    `<h2>最常被引用的影片</h2>${
      d.cited
        .map((v) => line(`<span>${esc(v.title)}</span><strong>${v.n} 次</strong>`))
        .join("") || empty("學生提問後會出現引用排行")
    }`,
  )}${sampleButton(state)}`;
}
// Classrooms created before the upgrade have no sample classmates.
const sampleButton = (state) =>
  state.sample && state.courses.length
    ? card(
        `<div class="row"><small>這間教室還沒有示範同學，可載入 5 位虛構同學的進度與提問，方便展示圖表。</small>${btn("sample", "載入示範資料", "users", "outline")}</div>`,
        "full",
      )
    : "";
export const jobName = (v) =>
  v.state === "failed"
    ? "失敗"
    : ["queued", "waiting", "processing"].includes(v.state)
      ? "處理中"
      : "完成";

const eventRow = (e) =>
  line(
    `<span>${esc(e.type)}${e.label ? " · " + esc(e.label) : ""}<small>${esc(e.name || "已刪除的使用者")}</small></span><small>${when(e.created)}</small>`,
  );
export function adminHome(d, state) {
  const people = d.roles.reduce((n, r) => n + r.n, 0);
  return `<div class="tiles">${tile("使用者", people, d.roles.map((r) => r.role + " " + r.n).join(" · "))}${tile("影片", d.videos, d.segments + " 段字幕可檢索")}${tile("累計提問", d.questions)}${tile("待處理回報", d.open)}</div>
  ${card(
    `<h2>服務狀態</h2>${d.services
      .map((s) =>
        line(`<span>${esc(s.name)}<small>${esc(s.detail)}</small></span>${badge(s.state)}`),
      )
      .join("")}`,
  )}
  ${card(
    `<h2>使用者分布</h2>${d.roles
      .map(
        (r) =>
          `<div class="line stack"><div class="row"><span>${r.role}</span><strong>${r.n}</strong></div>${meter(people ? Math.round((r.n * 100) / people) : 0)}</div>`,
      )
      .join(
        "",
      )}<small>學生 LINE 綁定率 ${d.bound}%（模擬）</small>${btn("page:使用者", "管理使用者", "users", "tint")}`,
  )}
  ${card(`<h2>近 14 天提問</h2>${bars(d.daily, "則提問")}<h2>本月使用</h2><div class="pairs">${d.month.map(([k, n]) => `<div><small>${k}</small><strong>${n}</strong></div>`).join("")}</div>`)}
  ${card(`<h2>近期事件</h2><div id="events">${d.events.map(eventRow).join("") || empty("尚無事件")}</div>${d.events.length === 12 ? btn("events:" + d.events.at(-1).id, "載入更多", "history", "outline") : ""}`)}${sampleButton(state)}`;
}
export const eventRows = (rows) => rows.map(eventRow).join("");

export function statistics(d, state, course) {
  const pick = select(
    "statCourse",
    state.courses.map((c) => [c.id, c.title]),
    course?.id,
    "課程",
  );
  return `<div class="full filters">${pick}</div>
  ${card(
    `<h2>學生學習進度</h2><div class="table learners"><table><thead><tr><th>學生</th><th>進度</th><th>完成</th><th>提問</th><th>最近活動</th><th></th></tr></thead><tbody>${d.learners
      .map(
        (u, i) =>
          `<tr><td>${esc(u.name)}<small>${esc(u.email)}</small></td><td>${meter(u.percent)}<small>${u.percent}%</small></td><td>${u.done} / ${u.total}</td><td>${u.asked}</td><td>${when(u.last) || "尚未開始"}</td><td>${btn("learner:" + i, "查看", "chevron-right")}</td></tr>`,
      )
      .join("")}</tbody></table>${d.learners.length ? "" : empty("名單裡還沒有學生")}</div>`,
    "full",
  )}
  ${card(`<h2>學生常問</h2>${hotTopics(d.studio.topics.slice(0, 8).map((t) => ({ ...t, course: course.id })))}`)}
  ${card(
    `<h2>教材沒講到的問題</h2>${
      d.studio.gaps
        .map((g) => line(`<span>${esc(g.question)}</span><small>${g.people} 人 · ${g.times} 次</small>`))
        .join("") || empty("目前沒有答不出來的問題")
    }`,
  )}`;
}
export function learnerDetail(u) {
  return `<p>${esc(u.email)}</p><h2>各堂進度</h2>${
    u.videos
      .map(
        (v) =>
          `<div class="stack"><div class="row"><span>${esc(v.title)}</span><small>${v.done ? "已完成" : v.percent + "%"}</small></div>${meter(v.percent)}</div>`,
      )
      .join("") || empty("課程還沒有影片")
  }<h2>最近提問</h2>${
    u.questions
      .map(
        (q) =>
          `<div class="row"><span>${esc(q.question)}</span><small>${q.state === "refused" ? "教材沒講到" : when(q.created)}</small></div>`,
      )
      .join("") || empty("還沒有提問")
  }`;
}
