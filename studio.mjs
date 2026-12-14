const sentences = (text) => text.split(/(?<=[。！？])/).filter((s) => s.trim());
const clock = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");

const metaphors = [
  [/主鍵|primary/i, ["身分證字號", "學生證上的學號", "置物櫃號碼牌"]],
  [/外鍵|foreign/i, ["借書證上寫的學號", "包裹上的收件編號", "兩張表之間拉一條線"]],
  [/多對多|中介/, ["社團點名表", "便利貼牆上的連線", "選課單"]],
  [/正規化|異常/, ["通訊錄只改一處", "把雜物分裝到標籤盒", "同一句話抄三份"]],
  [/join|連接/i, ["兩份名單對照", "拼圖接合", "兩疊卡片配對"]],
  [/group|分組|統計|彙總/i, ["依班級分堆數人頭", "分類投幣筒", "點名後加總"]],
  [/select|查詢|where|篩選/i, ["從卡片盒抽出符合的卡", "用濾網留下想要的", "圖書館索引櫃"]],
];
const suggest = (text) => {
  const found = metaphors.filter(([test]) => test.test(text)).flatMap(([, m]) => m);
  return [...new Set([...found, "白板手繪", "桌上實物對照"])].slice(0, 4);
};

export const FEEDBACK = ["太長了", "先舉例再說明", "開場換一種", "口白逐字照教材", "其他"];
const REASONS = ["內容不正確", "聲音問題", "畫面品質問題", "字幕問題", "內容不完整", "其他"];

// Every narration line quotes or frames the frozen evidence. Nothing is added from outside.
export function compose(script, previous, feedback) {
  const evidence = JSON.parse(script.evidence);
  const { question } = evidence[0];
  const settings = {
    short: false,
    exampleFirst: false,
    opening: 0,
    literal: false,
    ...previous?.settings,
  };
  if (feedback === "太長了") settings.short = true;
  if (feedback === "先舉例再說明") settings.exampleFirst = true;
  if (feedback === "開場換一種") settings.opening = (settings.opening + 1) % 3;
  if (feedback === "口白逐字照教材") {
    settings.literal = true;
    settings.short = false;
  }
  const names = evidence.map((s) => `「${s.title}」`).join("和");
  const openings = [
    question ? `有同學問：「${question}」我們用課堂內容來回答。` : `今天用一支短片說清楚${names}。`,
    `先別急著背定義，想一想${names}在資料表裡負責什麼？`,
    `三十秒，帶你看懂${names}。`,
  ];
  const scenes = [
    {
      name: "開場",
      visual: "直式畫面，大字打出問題，老師或手繪角色入鏡",
      narration: openings[settings.opening],
      source: null,
    },
  ];
  for (const [index, s] of evidence.entries()) {
    const lines = sentences(s.text);
    const isExample = (line) => /例如|舉例|以.+為例|比方/.test(line);
    const explain = lines.filter((line) => !isExample(line));
    const example = lines.filter(isExample);
    const blocks = settings.literal
      ? [["說明", s.text]]
      : [
          ["說明", (settings.short ? explain.slice(0, 1) : explain).join("")],
          ["舉例", (settings.short && index ? [] : example).join("")],
        ];
    if (settings.exampleFirst) blocks.reverse();
    for (const [kind, narration] of blocks)
      if (narration)
        scenes.push({
          name: kind + "：" + s.title,
          visual:
            kind === "舉例"
              ? "秀出例子裡的資料表，逐列標示重點欄位"
              : `用「${script.metaphor || "白板手繪"}」呈現${s.title}`,
          narration,
          source: index,
        });
  }
  scenes.push({
    name: "收尾",
    visual: "顯示課程名稱與時間戳，引導回到正課",
    narration: `想聽完整講解，回到「${evidence[0].lesson}」${clock(evidence[0].start)}。`,
    source: null,
  });
  return finish({ title: previous?.title || question || `看懂${names}`, scenes, settings });
}
function finish(content) {
  for (const scene of content.scenes)
    scene.seconds = Math.max(3, Math.round(scene.narration.length / 4.5));
  content.total = content.scenes.reduce((n, s) => n + s.seconds, 0);
  return content;
}

export function studioService({ one, all, run, check, clean, media, qa }) {
  // Questions that were answered from the same segments count as one topic.
  function topics(course) {
    const live = new Map(qa.segments(course).map((s) => [s.id, s]));
    const groups = new Map();
    for (const row of all(
      "SELECT student,question,citations FROM questions WHERE course=? AND state='answered' ORDER BY id DESC LIMIT 2000",
      course,
    )) {
      const ids = [...new Set(JSON.parse(row.citations).map((c) => c.id))];
      if (!ids.length || ids.length > 2 || ids.some((id) => !live.has(id))) continue;
      const key = ids.sort((a, b) => a - b).join("-");
      if (!groups.has(key))
        groups.set(key, {
          key,
          title: ids.map((id) => live.get(id).title).join(" × "),
          people: new Set(),
          times: 0,
          examples: [],
        });
      const group = groups.get(key);
      group.people.add(row.student);
      group.times++;
      // Follow-ups such as 「能舉例嗎」 make poor titles.
      if (row.question.length >= 6 && !/前者|後者|^(那|它|可以|能)/.test(row.question) &&
        !group.examples.includes(row.question))
        group.examples.push(row.question);
    }
    const used = new Map(
      all(
        "SELECT id,source_key FROM scripts WHERE course=? AND status NOT IN ('待生成','已放棄')",
        course,
      ).map((s) => [s.source_key, s.id]),
    );
    return [...groups.values()]
      .map((g) => ({
        ...g,
        people: g.people.size,
        examples: g.examples.slice(0, 3),
        script: used.get(g.key) || null,
      }))
      .sort((a, b) => b.people - a.people || b.times - a.times);
  }
  function own(ctx, id) {
    const script = one("SELECT * FROM scripts WHERE id=?", id);
    check(
      script && !ctx.student && ctx.courses.some((c) => c.id === script.course),
      "找不到腳本，或你沒有這門課的權限",
    );
    return script;
  }
  function ownAsset(ctx, id) {
    const asset = one("SELECT * FROM assets WHERE id=?", id);
    check(
      asset && !ctx.student && ctx.courses.some((c) => c.id === asset.course),
      "找不到短片，或你沒有這門課的權限",
    );
    return asset;
  }
  const latest = (id) =>
    one(
      "SELECT * FROM script_versions WHERE script=? ORDER BY version DESC LIMIT 1",
      id,
    );
  function addVersion(script, content, feedback = "", note = "") {
    const version = (latest(script.id)?.version || 0) + 1;
    check(version <= 30, "這份腳本的版本已達上限，請另開主題");
    run(
      "INSERT INTO script_versions(script,version,content,feedback,note) VALUES(?,?,?,?,?)",
      script.id,
      version,
      JSON.stringify(content),
      feedback,
      note,
    );
    run("UPDATE scripts SET status='已生成' WHERE id=?", script.id);
    return { ok: true, id: script.id, version };
  }
  const editable = (script) =>
    check(
      ["待生成", "已生成"].includes(script.status),
      "這份腳本已" + script.status.slice(1) + "，無法再修改",
    );

  const actions = {
    studio(ctx) {
      ctx.manage();
      return {
        topics: topics(ctx.course.id),
        // Questions the material could not answer show the teacher where content is missing.
        gaps: all(
          "SELECT question,COUNT(*) times,COUNT(DISTINCT student) people FROM questions WHERE course=? AND state='refused' GROUP BY question ORDER BY times DESC,MAX(id) DESC LIMIT 5",
          ctx.course.id,
        ),
        scripts: all(
          `SELECT s.id,s.topic,s.status,s.created,(SELECT MAX(version) FROM script_versions WHERE script=s.id) version
           FROM scripts s WHERE course=? AND s.status IN ('已生成','已核准') ORDER BY s.id DESC`,
          ctx.course.id,
        ),
        assets: all("SELECT * FROM assets WHERE course=? ORDER BY id DESC", ctx.course.id),
      };
    },
    script(ctx, b) {
      const script = own(ctx, b.id);
      const evidence = JSON.parse(script.evidence);
      return {
        ...script,
        evidence,
        suggestions: suggest(evidence.map((s) => s.title + s.tags + s.text).join(" ")),
        versions: all(
          "SELECT * FROM script_versions WHERE script=? ORDER BY version DESC",
          script.id,
        ).map((v) => ({ ...v, content: JSON.parse(v.content) })),
        assets: all("SELECT * FROM assets WHERE script=? ORDER BY id DESC", script.id),
        feedbackTypes: FEEDBACK,
      };
    },
    scriptCreate(ctx, b) {
      ctx.manage();
      const pool = topics(ctx.course.id);
      let ids, question;
      if (Array.isArray(b.segments)) ids = b.segments.slice(0, 2);
      else {
        const topic = b.topic
          ? pool.find((t) => t.key === b.topic)
          : pool.find((t) => !t.script);
        check(topic, b.topic ? "主題已變動，請重新整理" : "目前沒有新的候選主題，可以改從逐字稿選片段");
        ids = topic.key.split("-").map(Number);
        question = topic.examples.at(-1);
      }
      const rows = qa.segments(ctx.course.id);
      const evidence = ids
        .map((id) => rows.find((s) => s.id === id))
        .filter(Boolean)
        .map((s) => ({ ...s, question }));
      check(evidence.length && evidence.length === ids.length, "找不到可引用的字幕片段");
      const key = evidence.map((s) => s.id).sort((a, b) => a - b).join("-");
      check(
        !one(
          "SELECT 1 FROM scripts WHERE course=? AND source_key=? AND status NOT IN ('待生成','已放棄')",
          ctx.course.id,
          key,
        ),
        "這個主題已經有腳本",
      );
      // Opening a topic without generating leaves nothing behind.
      run("DELETE FROM scripts WHERE course=? AND source_key=? AND status='待生成'", ctx.course.id, key);
      const id = run(
        "INSERT INTO scripts(course,author,topic,source_key,evidence,metaphor) VALUES(?,?,?,?,?,?)",
        ctx.course.id,
        ctx.me.id,
        evidence.map((s) => s.title).join(" × "),
        key,
        JSON.stringify(evidence),
        suggest(evidence.map((s) => s.title + s.tags + s.text).join(" "))[0],
      );
      return { id };
    },
    scriptGenerate(ctx, b) {
      const script = own(ctx, b.id);
      editable(script);
      const previous = latest(script.id);
      const feedback = b.feedback || "";
      check(!feedback || FEEDBACK.includes(feedback));
      check(!previous || feedback, "請選擇要調整的方向");
      const note = String(b.note || "").trim().slice(0, 300);
      check(feedback !== "其他" || note, "請說明想修改的地方");
      const content = compose(
        script,
        previous && JSON.parse(previous.content),
        feedback,
      );
      return addVersion(script, content, feedback, note);
    },
    scriptEdit(ctx, b) {
      const script = own(ctx, b.id);
      editable(script);
      const base = latest(script.id);
      check(base && base.version === b.version, "腳本已有新版本，請重新整理");
      const content = JSON.parse(base.content);
      check(Array.isArray(b.lines) && b.lines.length === content.scenes.length);
      content.title = clean(b.title, 60);
      content.scenes.forEach((s, i) => (s.narration = clean(b.lines[i], 600)));
      return addVersion(script, finish(content), "人工修改");
    },
    scriptMetaphor(ctx, b) {
      const script = own(ctx, b.id);
      editable(script);
      const metaphor = clean(b.metaphor, 40);
      run("UPDATE scripts SET metaphor=? WHERE id=?", metaphor, script.id);
      const base = latest(script.id);
      if (base) {
        const content = JSON.parse(base.content);
        for (const s of content.scenes)
          if (s.name.startsWith("說明："))
            s.visual = `用「${metaphor}」呈現${s.name.slice(3)}`;
        run(
          "UPDATE script_versions SET content=? WHERE script=? AND version=?",
          JSON.stringify(content),
          script.id,
          base.version,
        );
      }
    },
    scriptStatus(ctx, b) {
      const script = own(ctx, b.id);
      const next = { approve: "已核准", abandon: "已放棄", reopen: "已生成" }[b.decision];
      const from = { approve: ["已生成"], abandon: ["待生成", "已生成"], reopen: ["已核准"] }[b.decision];
      check(next && from.includes(script.status), "腳本狀態已變更，請重新整理");
      run("UPDATE scripts SET status=? WHERE id=?", next, script.id);
    },
    assetSubmit(ctx, b) {
      ctx.manage();
      const script = b.script ? own(ctx, b.script) : null;
      check(
        !script || (script.course === ctx.course.id && script.status === "已核准"),
        "請先核准腳本再上傳成品",
      );
      check(b.aiLabel === true && b.consent === true, "請勾選兩項上傳前確認");
      check(/^\/media\/[\da-f-]{36}$/.test(b.src), "影片來源無效");
      media.finish(ctx.course.id, b.src);
      let segment = script ? JSON.parse(script.evidence)[0].id : Number(b.segment) || null;
      if (segment && !qa.segments(ctx.course.id).some((s) => s.id === segment)) {
        check(script, "找不到對應的課程片段");
        segment = null;
      }
      const id = run(
        `INSERT INTO assets(course,script,segment,author,src,title,description,ai_label,consent,confirmed,status)
         VALUES(?,?,?,?,?,?,?,1,1,unixepoch(),'處理中')`,
        ctx.course.id,
        script?.id ?? null,
        segment,
        ctx.me.id,
        b.src,
        clean(b.title, 80),
        String(b.description || "").slice(0, 500),
      );
      return { id };
    },
    reviews(ctx) {
      check(!ctx.student);
      const ids = ctx.courses.map((c) => c.id);
      if (!ids.length) return [];
      return all(
        `SELECT a.*,c.title AS course_title,u.name AS author_name,r.name AS reviewer_name,
         s.title AS segment_title,s.start,s.end,s.video,v.src AS lesson_src,v.title AS lesson
         FROM assets a JOIN courses c ON c.id=a.course
         LEFT JOIN users u ON u.id=a.author LEFT JOIN users r ON r.id=a.reviewer
         LEFT JOIN segments s ON s.id=a.segment LEFT JOIN videos v ON v.id=s.video
         WHERE a.course IN (${ids.map(() => "?")}) ORDER BY a.id DESC`,
        ...ids,
      );
    },
    assetReview(ctx, b) {
      const asset = ownAsset(ctx, b.id);
      const allowed = {
        publish: ["待審核"],
        reject: ["待審核"],
        retire: ["已發布"],
        resubmit: ["已下架"],
        retry: ["處理失敗"],
      }[b.decision];
      check(allowed, "請選擇審核結果");
      check(
        allowed.includes(asset.status),
        `這支短片目前是「${asset.status}」，可能已由其他人處理，請重新載入`,
      );
      let reasons = [],
        note = "";
      if (b.decision === "reject") {
        reasons = REASONS.filter((r) => b.reasons?.includes(r));
        note = String(b.note || "").trim().slice(0, 500);
        check(reasons.length, "請至少選一個退回理由");
        check(!reasons.includes("其他") || note, "選「其他」時請填寫說明");
      }
      const status = { publish: "已發布", reject: "已退回", retire: "已下架", resubmit: "待審核", retry: "處理中" }[b.decision];
      run(
        "UPDATE assets SET status=?,reasons=?,note=?,reviewer=?,reviewed=unixepoch() WHERE id=?",
        status,
        reasons.join("、"),
        note,
        ctx.me.id,
        asset.id,
      );
      if (status === "已發布")
        ctx.broadcast(asset.course, "新短影音：" + asset.title, "page:短影音");
      if (status === "已退回" && asset.author)
        ctx.notify(
          asset.author,
          `短片「${asset.title}」被退回：${reasons.join("、")}${note ? "。" + note : ""}`,
          asset.script ? "script:" + asset.script : "review",
        );
      return { ok: true, status };
    },
    assetRemove(ctx, b) {
      const asset = ownAsset(ctx, b.id);
      check(asset.status !== "已發布", "請先下架再刪除");
      run("DELETE FROM assets WHERE id=?", asset.id);
    },
    // The feed is newest first. `before` is the last id already shown.
    wall(ctx, b) {
      const ids = ctx.courses
        .map((c) => c.id)
        .filter((id) => !b.course || id === b.course);
      if (!ids.length) return { items: [], next: null };
      const size = 6;
      const items = all(
        `SELECT a.id,a.title,a.description,a.src,a.poster,a.created,a.reviewed,a.ai_label,a.course,
         c.title AS course_title,s.start,s.end,s.video,v.title AS lesson
         FROM assets a JOIN courses c ON c.id=a.course LEFT JOIN segments s ON s.id=a.segment
         LEFT JOIN videos v ON v.id=s.video
         WHERE a.status='已發布' AND a.course IN (${ids.map(() => "?")}) AND (? IS NULL OR a.id<?)
         ORDER BY a.id DESC LIMIT ?`,
        ...ids,
        b.before ?? null,
        b.before ?? null,
        size + 1,
      );
      return {
        items: items.slice(0, size),
        next: items.length > size ? items[size - 1].id : null,
      };
    },
  };
  return { actions, topics, REASONS };
}
