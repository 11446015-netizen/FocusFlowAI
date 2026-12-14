const DAY = "date(created,'unixepoch','localtime')";
const list = (ids) => ids.map(() => "?").join(",") || "NULL";

export function statsService({ one, all, run, check, qa, media, studio }) {
  // Days without activity still appear as zero.
  function daily(days, sql, args) {
    const counts = new Map(all(sql, ...args).map((r) => [r.day, r.n]));
    return all(
      `WITH RECURSIVE d(i) AS (SELECT ${days - 1} UNION ALL SELECT i-1 FROM d WHERE i>0)
       SELECT date('now','localtime','-'||i||' days') day FROM d`,
    ).map(({ day }) => ({ day, n: counts.get(day) || 0 }));
  }
  const since = (days) =>
    `unixepoch('now','localtime','start of day','-${days - 1} days','utc')`;
  const lessons = (course) =>
    all(
      `SELECT v.id,v.title,COALESCE(v.duration,(SELECT MAX(end) FROM segments WHERE video=v.id)) length
       FROM course_videos cv JOIN videos v ON v.id=cv.video WHERE cv.course=? ORDER BY cv.mounted,v.id`,
      course,
    );
  function watched(user, videos) {
    return videos.map((v) => {
      const p = one(
        "SELECT position,done,updated FROM progress WHERE student=? AND video=?",
        user,
        v.id,
      );
      const percent = p?.done
        ? 100
        : v.length
          ? Math.min(99, Math.round(((p?.position || 0) * 100) / v.length))
          : 0;
      return { ...v, percent, done: p?.done || 0, position: p?.position || 0, updated: p?.updated };
    });
  }
  const average = (rows) =>
    rows.length ? Math.round(rows.reduce((n, r) => n + r.percent, 0) / rows.length) : 0;

  function studentHome({ me, courses }) {
    const progress = courses.map((c) => {
      const videos = watched(me.id, lessons(c.id));
      return {
        id: c.id,
        title: c.title,
        total: videos.length,
        done: videos.filter((v) => v.done).length,
        percent: average(videos),
        videos,
      };
    });
    const seen = new Set();
    const resume = progress
      .flatMap((c) => c.videos.map((v) => ({ ...v, course: c.title })))
      .filter((v) => v.updated && !seen.has(v.id) && seen.add(v.id))
      .sort((a, b) => b.updated - a.updated)
      .slice(0, 4);
    const next = progress
      .flatMap((c) => c.videos.map((v) => ({ ...v, course: c.title })))
      .find((v) => !v.done && !v.updated);
    const ids = courses.map((c) => c.id);
    const total = one(
      "SELECT COUNT(*) n,COALESCE(SUM(state='answered'),0) ok FROM questions WHERE student=?",
      me.id,
    );
    return {
      progress: progress.map(({ videos, ...c }) => c),
      resume,
      next,
      total: total.n,
      hitRate: total.n ? Math.round((total.ok * 100) / total.n) : null,
      average: average(progress.flatMap((c) => c.videos)),
      week: one(`SELECT COUNT(*) n FROM questions WHERE student=? AND created>=${since(7)}`, me.id).n,
      daily: daily(7, `SELECT ${DAY} day,COUNT(*) n FROM questions WHERE student=? AND created>=${since(7)} GROUP BY 1`, [me.id]),
      recent: all(
        `SELECT q.id,q.question,q.state,q.thread,q.course,q.created,c.title FROM questions q JOIN courses c ON c.id=q.course
         WHERE q.student=? AND q.course IN (${list(ids)}) ORDER BY q.id DESC LIMIT 5`,
        me.id,
        ...ids,
      ),
      shorts: one(
        `SELECT COUNT(*) n FROM assets WHERE status='已發布' AND course IN (${list(ids)})`,
        ...ids,
      ).n,
      quota: qa.usage(me),
    };
  }
  function teacherHome({ courses }) {
    const ids = courses.map((c) => c.id);
    const within = `IN (${list(ids)})`;
    const count = (sql) => one(sql, ...ids).n;
    const cited = new Map();
    for (const { citations } of all(
      `SELECT citations FROM questions WHERE course ${within} AND state='answered' ORDER BY id DESC LIMIT 3000`,
      ...ids,
    ))
      for (const id of new Set(JSON.parse(citations).map((c) => c.video)))
        cited.set(id, (cited.get(id) || 0) + 1);
    return {
      courses: ids.length,
      videos: count(`SELECT COUNT(DISTINCT video) n FROM course_videos WHERE course ${within}`),
      segments: count(`SELECT COUNT(*) n FROM segments WHERE video IN (SELECT video FROM course_videos WHERE course ${within})`),
      students: count(`SELECT COUNT(DISTINCT student) n FROM enrollments WHERE course ${within}`),
      questions: count(`SELECT COUNT(*) n FROM questions WHERE course ${within}`),
      pending: count(`SELECT COUNT(*) n FROM assets WHERE status='待審核' AND course ${within}`),
      daily: daily(14, `SELECT ${DAY} day,COUNT(*) n FROM questions WHERE course ${within} AND created>=${since(14)} GROUP BY 1`, ids),
      recent: all(
        `SELECT v.id,v.title,c.title course,j.state,j.percent,(SELECT COUNT(*) FROM segments WHERE video=v.id) segments
         FROM videos v JOIN courses c ON c.id=v.course LEFT JOIN jobs j ON j.video=v.id WHERE v.course ${within} ORDER BY v.id DESC LIMIT 5`,
        ...ids,
      ),
      cited: [...cited]
        .sort((a, b) => b[1] - a[1])
        .map(([id, n]) => ({ ...one("SELECT id,title FROM videos WHERE id=?", id), n }))
        .filter((v) => v.id)
        .slice(0, 5),
      hot: courses
        .flatMap((c) => studio.topics(c.id).map((t) => ({ ...t, course: c.id, courseTitle: c.title })))
        .sort((a, b) => b.people - a.people || b.times - a.times)
        .slice(0, 6),
    };
  }
  function adminHome({ me, space, courses, members }) {
    const ids = courses.map((c) => c.id);
    const within = `IN (${list(ids)})`;
    const month = "unixepoch('now','localtime','start of month','utc')";
    const students = members.filter((u) => u.role === "學生");
    const monthly = (type) =>
      one(`SELECT COUNT(*) n FROM events WHERE space=? AND type=? AND created>=${month}`, space, type).n;
    const queue = one(
      `SELECT COALESCE(SUM(state='failed'),0) failed,COALESCE(SUM(state IN ('queued','waiting','processing')),0) active
       FROM jobs j JOIN videos v ON v.id=j.video WHERE v.course ${within}`,
      ...ids,
    );
    const storage = media.usage();
    return {
      roles: ["學生", "教師", "管理員"].map((role) => ({
        role,
        n: members.filter((u) => u.role === role).length,
      })),
      videos: one(`SELECT COUNT(*) n FROM videos WHERE course ${within}`, ...ids).n,
      segments: one(`SELECT COUNT(*) n FROM segments WHERE video IN (SELECT id FROM videos WHERE course ${within})`, ...ids).n,
      questions: one(`SELECT COUNT(*) n FROM questions WHERE course ${within}`, ...ids).n,
      open: one("SELECT COUNT(*) n FROM feedback f JOIN users u ON u.id=f.author WHERE u.space=? AND f.status IN ('待處理','處理中')", space).n,
      bound: students.length
        ? Math.round(
            (one("SELECT COUNT(*) n FROM line_accounts l JOIN users u ON u.id=l.student WHERE u.space=? AND bound=1", space).n * 100) /
              students.length,
          )
        : 0,
      month: [
        ["登入", monthly("登入")],
        ["開啟影片", monthly("開啟影片")],
        ["提問", one(`SELECT COUNT(*) n FROM questions WHERE course ${within} AND created>=${month}`, ...ids).n],
        ["觀看短片", monthly("觀看短片")],
      ],
      daily: daily(14, `SELECT ${DAY} day,COUNT(*) n FROM questions WHERE course ${within} AND created>=${since(14)} GROUP BY 1`, ids),
      services: [
        { name: "SQLite 資料庫", state: one("PRAGMA quick_check(1)").quick_check === "ok" ? "正常" : "異常", detail: "完整性檢查" },
        { name: "問答語意檢索", state: qa.status(), detail: "BGE 中文模型，本機執行" },
        { name: "影片與語音處理", state: queue.failed ? "需留意" : "正常", detail: `處理中 ${queue.active}，失敗 ${queue.failed}` },
        { name: "影片儲存空間", state: storage.used > storage.limit * 0.9 ? "需留意" : "正常", detail: `${Math.round(storage.used / 1048576)} / ${Math.round(storage.limit / 1048576)} MB` },
        { name: "LINE 與寄信", state: "模擬", detail: "示範環境不連外部服務" },
      ],
      events: events(space, null),
    };
  }
  function events(space, before) {
    return all(
      `SELECT e.id,e.type,e.label,e.created,u.name,u.role FROM events e LEFT JOIN users u ON u.id=e.user
       WHERE e.space=? AND (? IS NULL OR e.id<?) ORDER BY e.id DESC LIMIT 12`,
      space,
      before,
      before,
    );
  }
  const actions = {
    dashboard(ctx) {
      if (ctx.student) return studentHome(ctx);
      return ctx.admin ? adminHome(ctx) : teacherHome(ctx);
    },
    events(ctx, b) {
      check(ctx.admin);
      return events(ctx.space, b.before || null);
    },
    // Per student progress for one course.
    learners(ctx) {
      ctx.manage();
      const videos = lessons(ctx.course.id);
      return all(
        "SELECT u.id,u.name,u.email,u.origin,u.space FROM users u JOIN enrollments e ON e.student=u.id WHERE e.course=? ORDER BY u.id",
        ctx.course.id,
      ).map((u) => {
        const rows = watched(u.id, videos);
        const asked = one(
          "SELECT COUNT(*) n,MAX(created) last FROM questions WHERE student=? AND course=?",
          u.id,
          ctx.course.id,
        );
        return {
          id: u.id,
          name: u.name,
          email: u.space === ctx.space ? u.email : "訪客帳號",
          percent: average(rows),
          done: rows.filter((v) => v.done).length,
          total: rows.length,
          asked: asked.n,
          last: Math.max(asked.last || 0, ...rows.map((v) => v.updated || 0)) || null,
          videos: rows.map(({ id, title, percent, done }) => ({ id, title, percent, done })),
          questions: all(
            "SELECT question,state,created FROM questions WHERE student=? AND course=? ORDER BY id DESC LIMIT 5",
            u.id,
            ctx.course.id,
          ),
        };
      });
    },
  };
  function log(user, type, label = "", course = null) {
    run(
      "INSERT INTO events(space,user,course,type,label) VALUES(?,?,?,?,?)",
      user.space,
      user.id,
      course,
      type,
      String(label).slice(0, 120),
    );
  }
  return { actions, log };
}
