import { answerFrom, followUp, overview, refusal } from "./conversation.mjs";
import { retrieve, candidates } from "./search.mjs";

// Midnight of today in the host's time zone.
const TODAY = "unixepoch('now','localtime','start of day','utc')";
const MONTH = "unixepoch('now','localtime','start of month','utc')";
const SIMILAR = 0.87;
export const normalize = (q) => q.toLowerCase().replace(/[？?。，、！!\s]/g, "");

export function qaService({ one, all, run, check, clean }) {
  let model = null;
  import("./semantic.mjs")
    .then((loaded) => {
      model = loaded;
      console.log("中文語意模型已載入");
    })
    .catch(() => {
      model = false;
      console.warn("模型未載入，使用關鍵字檢索");
    });

  const segments = (course) =>
    all(
      `SELECT s.*,v.title AS lesson FROM course_videos cv JOIN videos v ON v.id=cv.video
       JOIN segments s ON s.video=v.id WHERE cv.course=?`,
      course,
    );
  // The tightest of the daily, monthly and site-wide limits applies. 0 means unlimited.
  function usage(me) {
    const space = one("SELECT daily,monthly,monthly_total FROM spaces WHERE id=?", me.space);
    const mine = (since) =>
      one(`SELECT COUNT(*) n FROM questions WHERE student=? AND created>=${since}`, me.id).n;
    const limits = [
      {
        limit: me.quota ?? space.daily,
        used: mine(TODAY),
        period: "今天",
        message: (n) => `今天的 ${n} 次提問已用完，明天會自動恢復`,
      },
      {
        limit: space.monthly,
        used: mine(MONTH),
        period: "這個月",
        message: (n) => `這個月的 ${n} 次提問已用完，下個月會自動恢復`,
      },
      {
        limit: space.monthly_total,
        used: siteUsage(me.space),
        period: "全站這個月",
        message: () => "全站這個月的提問額度已用完，請聯絡管理員調整",
      },
    ]
      .filter((l) => l.limit)
      .map((l) => ({ ...l, left: Math.max(0, l.limit - l.used) }));
    const tight = limits.sort((a, b) => a.left - b.left)[0];
    return tight
      ? { limit: tight.limit, used: tight.used, left: tight.left, period: tight.period, blocked: tight.left ? "" : tight.message(tight.limit) }
      : { limit: 0, left: null, blocked: "" };
  }
  const siteUsage = (space) =>
    one(
      `SELECT COUNT(*) n FROM questions q JOIN users u ON u.id=q.student WHERE u.space=? AND q.created>=${MONTH}`,
      space,
    ).n;
  // Vectors are resolved before the write transaction. ask() rechecks access and source ids.
  async function prepare(me, body) {
    if (!model || me?.role !== "學生" || typeof body.question !== "string") return;
    const question = body.question.trim().slice(0, 100);
    const allowed = one(
      `SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course
       WHERE e.student=? AND c.id=? AND c.status='已發布'`,
      me.id,
      body.course,
    );
    if (!question || !allowed) return;
    try {
      const shortlist = candidates(segments(body.course), question);
      const saved = all(
        "SELECT question FROM faqs WHERE course=? ORDER BY hits DESC LIMIT 200",
        body.course,
      ).map((f) => f.question);
      return {
        segment: shortlist.length ? await model.rank(shortlist, question) : null,
        faq: saved.length
          ? await model.similar(saved, normalize(question))
          : null,
      };
    } catch {
      return undefined;
    }
  }
  function search(rows, q, key, semantic) {
    const hits = retrieve(rows, q);
    if (hits.length < 2 && semantic?.score >= 0.63) {
      const best = rows.find((s) => s.id === semantic.id);
      if (
        best &&
        (!hits.length ||
          !hits[0].tags.split(" ").some((t) => t && key.includes(t)))
      )
        return [best];
    }
    return hits;
  }
  function ask({ me, course, student, line }, b, semantic) {
    check(course && student);
    const q = clean(b.question, 100);
    const thread = clean(b.thread, 60);
    if (thread.startsWith("line-"))
      check(
        line?.bound && thread === line.thread && course.id === line.course,
        "請重新選擇 LINE 課程",
      );
    const quota = usage(me);
    check(!quota.blocked, quota.blocked);
    const rows = segments(course.id);
    check(rows.length, "這門課還沒有可檢索的字幕，請等候影片處理完成");
    const key = normalize(q);
    check(key, "請輸入問題內容");
    const history = all(
      "SELECT citations FROM questions WHERE course=? AND student=? AND thread=? AND citations!='[]' ORDER BY id DESC LIMIT 5",
      course.id,
      me.id,
      thread,
    );
    const fresh = !one(
      "SELECT 1 FROM questions WHERE student=? AND course=? AND thread=?",
      me.id,
      course.id,
      thread,
    );
    const summary = overview(q, rows, b.video);
    let hits,
      cached = false;
    if (summary) hits = summary.hits;
    else {
      hits = search(rows, q, key, semantic?.segment);
      const faq =
        fresh &&
        (one("SELECT * FROM faqs WHERE course=? AND question=?", course.id, key) ||
          (semantic?.faq?.score >= SIMILAR &&
            one(
              "SELECT * FROM faqs WHERE course=? AND question=?",
              course.id,
              semantic.faq.id,
            )));
      if (faq) {
        const saved = JSON.parse(faq.citations)
          .map((c) => rows.find((s) => s.id === c.id))
          .filter(Boolean);
        // A similar wording may reuse a cached answer only when both point at the same material.
        const agrees =
          faq.question === key ||
          !hits.length ||
          hits.every((h) => saved.some((s) => s.id === h.id));
        if (saved.length && agrees) {
          hits = saved;
          cached = true;
          run(
            "UPDATE faqs SET hits=hits+1 WHERE course=? AND question=?",
            course.id,
            faq.question,
          );
        }
      }
      if (fresh && !cached && hits.length)
        run(
          "INSERT OR IGNORE INTO faqs(course,question,citations) VALUES(?,?,?)",
          course.id,
          key,
          JSON.stringify(hits.map(({ id }) => ({ id }))),
        );
      if (!fresh) hits = followUp(q, hits, rows, history);
    }
    const answer = summary
      ? summary.answer
      : hits.length
        ? answerFrom(q, hits)
        : refusal(rows, b.video);
    const id = run(
      "INSERT INTO questions(student,course,thread,question,answer,citations,state,cached) VALUES(?,?,?,?,?,?,?,?)",
      me.id,
      course.id,
      thread,
      q,
      answer,
      JSON.stringify(hits),
      hits.length ? "answered" : "refused",
      +cached,
    );
    return { ok: true, id, state: hits.length ? "answered" : "refused" };
  }
  return {
    ask,
    prepare,
    usage,
    siteUsage,
    segments,
    status: () =>
      model ? "正常" : model === null ? "載入中" : "關鍵字檢索",
  };
}
