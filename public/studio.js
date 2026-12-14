import { $, api, area, badge, btn, card, checkbox, discard, dropzone, empty, esc, icon, input, modal, select, sendVideo, time, when } from "./ui.js";

const line = (body) => `<div class="line row">${body}</div>`;
const tabs = (current, pending) =>
  `<div class="tabs full">${btn("studioTab:make", "選題與腳本", "lightbulb", current === "make" ? "active" : "")}${btn("studioTab:review", "成品審核" + (pending ? " (" + pending + ")" : ""), "clapperboard", current === "review" ? "active" : "")}</div>`;

// Student feed -----------------------------------------------------------------
export function reel(a) {
  const source = a.video
    ? btn("seek:" + a.video + ":" + a.start, "回到課程 " + time(a.start), "book-open", "tint")
    : "";
  if (!a.src)
    return card(
      `<small>課程片段 · ${esc(a.lesson)}</small><h2>${esc(a.title)}</h2><p>${esc(a.description)}</p>${a.video ? btn("clip:" + a.video + ":" + a.start + ":" + a.end, "播放課程片段", "play", "primary") : ""}`,
    );
  return card(
    `<button type="button" class="poster" data-action="short:${a.id}" aria-label="播放 ${esc(a.title)}"><video muted playsinline preload="metadata" tabindex="-1" ${a.poster ? `poster="${esc(a.poster)}"` : ""} src="${esc(a.src)}#t=0.1"></video><i>${icon("play")}</i></button><div><small>${esc(a.course_title)} · ${when(a.reviewed || a.created)}發布${a.ai_label ? " · 含 AI 生成內容" : ""}</small><h2>${esc(a.title)}</h2><p>${esc(a.description)}</p>${source}</div>`,
    "reel",
  );
}
export function playShort(a) {
  modal(
    a.title,
    `<video data-short="${a.id}" controls autoplay playsinline ${a.poster ? `poster="${esc(a.poster)}"` : ""} src="${esc(a.src)}"></video>${a.video ? btn("seek:" + a.video + ":" + a.start, "回到課程 " + time(a.start), "book-open", "tint") : ""}`,
    null,
    "",
    "player",
  );
}
export function publishAsset(a, done) {
  modal(
    "確認發布",
    `<p>「${esc(a.title)}」會出現在「${esc(a.course_title)}」修課學生的短片牆，並發送通知。發布後仍可下架。</p>`,
    async () => {
      await api("assetReview", { id: a.id, decision: "publish" });
      await done("已發布給修課學生");
    },
    "確認通過並發布",
  );
}
const player = (a) =>
  `<video data-short="${a.id}" aria-label="${esc(a.title)}" controls playsinline preload="metadata" ${a.poster ? `poster="${esc(a.poster)}"` : ""} src="${esc(a.src)}"></video>`;
export const wall = (d) =>
  d.items.map(reel).join("") +
    (d.next ? `<div class="full center" id="more">${btn("wallMore:" + d.next, "載入更多", "clapperboard", "outline")}</div>` : "") ||
  empty("還沒有已發布的短影音");

// Teacher: topics and scripts ----------------------------------------------------
export function studioPage(d, state, course) {
  if (!course) return empty("請先建立課程");
  return `${tabs("make", d.assets.filter((a) => a.status === "待審核").length)}
  <div class="full filters">${select(
    "studioCourse",
    state.courses.map((c) => [c.id, c.title]),
    course.id,
    "課程",
  )}${btn("scriptAuto", "自動選題建立腳本", "sparkles", "primary")}${btn("assetNew", "直接上傳短片", "upload", "outline")}</div>
  ${card(
    `<h2>學生常問的主題</h2><p>系統會依課程字幕寫腳本，影片請自行拍攝或剪輯後上傳。</p>${
      d.topics
        .map((t) =>
          line(
            `<span>${esc(t.title)}<small>${t.people} 人問過 · 共 ${t.times} 次${t.examples[0] ? "<br>" + esc(t.examples[0]) : ""}</small></span>${t.script ? btn("script:" + t.script, "看腳本", "file-text") : btn("topic:" + course.id + ":" + t.key, "建立腳本", "plus", "tint")}`,
          ),
        )
        .join("") || empty("還沒有提問。可在課程管理按「短片腳本」，直接從字幕選片段。")
    }`,
  )}
  ${card(
    `<h2>腳本</h2>${
      d.scripts
        .map((s) =>
          line(
            `<span>${esc(s.topic)}<small>${s.version ? "第 " + s.version + " 版 · " : ""}${when(s.created)}</small></span>${badge(s.status)}${btn("script:" + s.id, "開啟", "file-text", "tint")}`,
          ),
        )
        .join("") || empty("選一個主題，就能依課程字幕產生腳本。")
    }`,
  )}
  ${
    d.gaps.length
      ? card(
          `<h2>教材沒講到的問題</h2><p>這些問題找不到字幕依據，適合補拍教材。</p>${d.gaps.map((g) => line(`<span>${esc(g.question)}</span><small>${g.people} 人 · ${g.times} 次</small>`)).join("")}`,
        )
      : ""
  }`;
}

export function scriptPage(s) {
  const version = s.versions.find((v) => v.version === s.shown) || s.versions[0];
  const current = version === s.versions[0];
  const open = ["待生成", "已生成"].includes(s.status);
  const content = version?.content;
  return `<div class="full crumb">${btn("page:短影音", "短影音")}<span>${esc(s.topic)}</span>${badge(s.status)}</div>
  ${
    content
      ? card(
          `<div class="row"><h2>${esc(content.title)}</h2><small>約 ${content.total} 秒</small></div>
          ${content.scenes
            .map(
              (c, i) =>
                `<div class="line scene"><small>${i + 1}．${esc(c.name)} · ${c.seconds} 秒</small><p class="say">${esc(c.narration)}</p><small>畫面：${esc(c.visual)}</small>${c.source === null ? "" : `<small class="proof">依據 ${c.source + 1}．${esc(s.evidence[c.source].title)} ${time(s.evidence[c.source].start)}</small>`}</div>`,
            )
            .join("")}
          <div class="actions">${btn("scriptCopy", "複製完整腳本", "clipboard-list", "outline")}${open && current ? btn("scriptEdit", "修改口白", "pencil", "outline") + btn("scriptRedo", "重新生成", "repeat-2", "outline") : ""}${s.status === "已生成" && current ? btn("scriptDecide:approve", "核准腳本", "check", "primary") : ""}${s.status === "已核准" ? btn("assetNew:" + s.id, "上傳拍好的短片", "upload", "primary") + btn("scriptDecide:reopen", "重新修改", "pencil") : ""}</div>`,
        )
      : card(
          `<h2>證據已固定</h2><p>腳本只會使用「來源證據」裡的課程字幕，之後校稿或刪除影片都不影響。還沒生成前離開，不會留下紀錄。</p>${btn("scriptFirst", "生成腳本", "sparkles", "primary")}`,
        )
  }
  <div class="column">${card(
    `<h2>來源證據</h2>${s.evidence.map((e, i) => `<div class="line stack"><small>${i + 1}．${esc(e.lesson)} ${time(e.start)} – ${time(e.end)}</small><strong>${esc(e.title)}</strong><p>${esc(e.text)}</p></div>`).join("")}`,
  )}
  ${open ? card(`<h2>畫面比喻</h2><div class="chips">${[...new Set([s.metaphor, ...s.suggestions])].map((m) => btn("metaphor:" + m, m, "", m === s.metaphor ? "tint" : "outline")).join("")}</div>`) : ""}
  ${
    s.versions.length
      ? card(
          `<h2>版本</h2>${s.versions.map((v) => line(`<span>第 ${v.version} 版<small>${esc(v.feedback || "首次生成")}${v.note ? "：" + esc(v.note) : ""} · ${when(v.created)}</small></span>${v === version ? badge("顯示中") : btn("scriptVersion:" + v.version, "查看", "eye")}`)).join("")}${open ? btn("scriptDecide:abandon", "放棄這份腳本", "x") : ""}`,
        )
      : ""
  }
  ${s.assets.length ? card(`<h2>這份腳本的成品</h2>${s.assets.map((a) => line(`<span>${esc(a.title)}<small>${when(a.created)}${a.reasons ? " · " + esc(a.reasons) : ""}</small></span>${badge(a.status)}`)).join("")}${btn("review", "前往審核", "clapperboard", "tint")}`) : ""}</div>`;
}
export const scriptText = (s) => {
  const { content } = s.versions.find((v) => v.version === s.shown) || s.versions[0];
  return (
    `${content.title}\n約 ${content.total} 秒，直式 9:16，畫面比喻：${s.metaphor}\n\n` +
    content.scenes
      .map((c, i) => `${i + 1}. ${c.name}（${c.seconds} 秒）\n口白：${c.narration}\n畫面：${c.visual}`)
      .join("\n\n") +
    "\n\n來源\n" +
    s.evidence.map((e) => `- ${e.lesson} ${time(e.start)} ${e.title}`).join("\n")
  );
};
export function editScript(s, done) {
  const { content, version } = s.versions[0];
  modal(
    "修改口白",
    input("title", "短片標題", content.title) +
      content.scenes
        .map((c, i) => area("line" + i, `${i + 1}．${esc(c.name)}`, c.narration, 600))
        .join("") +
      "<small>儲存後會成為新版本，原版本仍可查看。</small>",
    async (f) => {
      await api("scriptEdit", {
        id: s.id,
        version,
        title: f.title,
        lines: content.scenes.map((_, i) => f["line" + i]),
      });
      await done("已儲存新版本");
    },
    "儲存新版本",
    true,
  );
}
export function redoScript(s, done) {
  modal(
    "重新生成",
    select("feedback", s.feedbackTypes, s.feedbackTypes[0], "想怎麼調整") +
      area("note", "補充說明（選「其他」時必填，會留在版本紀錄）", "", 300, false),
    async (f) => {
      await api("scriptGenerate", { id: s.id, ...f });
      await done("已產生新版本");
    },
    "產生新版本",
  );
}

// Teacher: finished videos --------------------------------------------------------
export function uploadAsset(course, script, done) {
  const version = script?.versions[0].content;
  const segments = course.videos.flatMap((v) =>
    v.segments.map((s) => [s.id, `${v.title} ${time(s.start)} ${s.title}`]),
  );
  modal(
    "上傳短片成品",
    dropzone("file", "MP4、MOV、MKV、WebM<br>500 MB 以內，建議直式 9:16") +
      input("title", "短片標題", version?.title || "") +
      area("description", "影片說明（選填）", "", 500, false) +
      (script ? "" : select("segment", [["", "不連結"], ...segments], "", "對應的課程片段")) +
      checkbox("aiLabel", "影片若含 AI 生成畫面、聲音或數位分身，已在片中加上 AI 標示") +
      checkbox("consent", "影片中出現的人物、聲音與素材都已取得同意") +
      '<small id="assetProgress"></small>',
    async (f) => {
      if (!f.aiLabel || !f.consent) throw Error("請勾選兩項上傳前確認");
      const src = await sendVideo(course.id, f.file, (n) => {
        const node = $("#assetProgress");
        if (node) node.textContent = "上傳 " + n + "%";
      });
      try {
        await api("assetSubmit", {
          course: course.id,
          script: script?.id,
          segment: Number(f.segment) || null,
          src,
          title: f.title,
          description: f.description,
          aiLabel: true,
          consent: true,
        });
      } catch (error) {
        await discard(course.id, src);
        throw error;
      }
      await done("已送審，處理完成後就能預覽");
    },
    "上傳並送審",
  );
}
export function reviewPage(rows) {
  const order = ["待審核", "處理中", "處理失敗", "已發布", "已退回", "已下架"];
  const sorted = [...rows].sort(
    (a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.id - a.id,
  );
  const waiting = rows.filter((a) => a.status === "待審核").length;
  return (
    tabs("review", waiting) +
    (sorted
      .map((a) => {
        const clip = a.src || (a.lesson_src?.startsWith("yt:") ? "" : a.lesson_src);
        const preview =
          clip && !["處理中", "處理失敗"].includes(a.status)
            ? a.src
              ? player(a)
              : `<video controls playsinline preload="metadata" src="${esc(clip)}#t=${a.start},${a.end}"></video>`
            : "";
        const tools = {
          待審核: btn("assetDecide:publish:" + a.id, "通過並發布", "check", "primary") + btn("assetReject:" + a.id, "退回", "x", "outline"),
          已發布: btn("assetDecide:retire:" + a.id, "下架", "x", "outline"),
          已下架: btn("assetDecide:resubmit:" + a.id, "重新送審", "repeat-2", "outline"),
          處理失敗: btn("assetDecide:retry:" + a.id, "重新處理", "repeat-2", "outline"),
        }[a.status] || "";
        return card(
          `${preview}<div><div class="row"><small>${esc(a.course_title)}${a.src ? "" : " · 課程片段"}</small>${badge(a.status)}</div><h2>${esc(a.title)}</h2><p>${esc(a.description)}</p>
          <small>${esc(a.author_name || "")} · ${when(a.created)}${a.confirmed ? " · 已確認 AI 標示與授權" : ""}</small>
          ${a.reasons || a.note ? `<p class="error">${esc([a.reasons, a.note].filter(Boolean).join("。"))}</p>` : ""}
          ${a.reviewer_name ? `<small>審核：${esc(a.reviewer_name)} · ${when(a.reviewed)}</small>` : ""}
          <div class="actions">${tools}${a.script ? btn("script:" + a.script, "腳本", "file-text") : ""}${["已發布", "處理中"].includes(a.status) ? "" : btn("assetRemove:" + a.id, "", "trash-2", "", "刪除短片")}</div></div>`,
          "reel",
        );
      })
      .join("") || empty("還沒有短片。核准腳本後即可上傳成品。"))
  );
}
export function rejectAsset(id, reasons, done) {
  modal(
    "退回短片",
    "<small>可複選，老師會在通知中看到理由。</small>" +
      reasons.map((r) => checkbox("reason", r, false, r)).join("") +
      area("note", "說明（選「其他」時必填）", "", 500, false),
    async (f, data) => {
      await api("assetReview", { id, decision: "reject", reasons: data.getAll("reason"), note: f.note });
      await done("已退回並通知製作老師");
    },
    "確認退回",
  );
}
