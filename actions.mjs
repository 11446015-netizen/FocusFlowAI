import { randomUUID, randomInt } from "node:crypto";
import { hashPassword, readImage } from "./auth.mjs";
import { seedClassmates } from "./sample.mjs";
import { courseQR } from "./qr.mjs";

const CATEGORIES = [
  "登入／帳號",
  "課程或影片",
  "AI 問答",
  "LINE Bot",
  "教學短片",
  "畫面操作",
  "其他",
];
const SEVERITIES = ["輕微", "一般", "嚴重", "無法使用"];
const ROLES = ["學生", "教師", "管理員"];
const REPORT_STATES = ["待處理", "處理中", "已解決", "已關閉"];
export const PROFILE =
  "SELECT id,space,name,email,role,enabled,quota,origin,created,avatar_type IS NOT NULL AS pictured FROM users";

export function classroom(services) {
  const { one, all, run, check, clean, addVideo, media, auth, qa, studio, stats } =
    services;

  // Passwordless switching is limited to demo identities of the browser's own classroom.
  const identities = (home) =>
    all(
      `SELECT id,name,role FROM users WHERE space=? AND enabled=1
       AND (origin='demo' OR (origin='roster' AND password IS NULL))
       ORDER BY origin='demo' DESC,id LIMIT 12`,
      home,
    );
  function enter(session, id) {
    run("UPDATE sessions SET user=? WHERE token=?", id, session.token);
    const user = one(PROFILE + " WHERE id=?", id);
    stats.log(user, "登入", user.role);
    return { ok: true, role: user.role };
  }
  const entrance = {
    login(session, b) {
      const result = auth.login(session.home, b);
      return result.error ? result : enter(session, result.id);
    },
    register: (session, b) => enter(session, auth.register(session.home, b)),
    requestReset: (session, b) => auth.requestReset(session.home, b),
    confirmReset: (session, b) => auth.confirmReset(session.home, b),
    switch(session, b) {
      check(identities(session.home).some((u) => u.id === b.user));
      return enter(session, b.user);
    },
    logout(session) {
      run("UPDATE sessions SET user=NULL WHERE token=?", session.token);
      return { ok: true };
    },
  };

  function inbox(me, before = null) {
    const notices = all(
      "SELECT * FROM notices WHERE recipient=? AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT 11",
      me.id,
      before,
      before,
    );
    return {
      notices: notices.slice(0, 10),
      more: notices.length > 10,
      unread: one(
        "SELECT COUNT(*) n FROM notices WHERE recipient=? AND seen=0",
        me.id,
      ).n,
    };
  }
  const reports = (condition, value) =>
    all(
      `SELECT f.*,u.name,u.role FROM feedback f JOIN users u ON f.author=u.id WHERE ${condition} ORDER BY f.id DESC`,
      value,
    ).map((f) => ({
      ...f,
      files: all("SELECT id FROM feedback_files WHERE feedback=?", f.id).map(
        (r) => r.id,
      ),
      log: all(
        "SELECT * FROM feedback_log WHERE feedback=? ORDER BY id DESC",
        f.id,
      ),
    }));

  function describe(c, me, student) {
    if (student)
      c.questions = all(
        "SELECT * FROM questions WHERE course=? AND student=? ORDER BY id",
        c.id,
        me.id,
      );
    else {
      c.roster = one(
        "SELECT COUNT(*) n FROM enrollments WHERE course=?",
        c.id,
      ).n;
      c.faqs = all(
        "SELECT question,hits FROM faqs WHERE course=? ORDER BY hits DESC",
        c.id,
      );
    }
    c.videos = all(
      `SELECT v.id,v.title,v.src,v.duration,v.created,v.course AS source,cv.mounted,p.position,p.done,p.saved
       FROM course_videos cv JOIN videos v ON v.id=cv.video
       LEFT JOIN progress p ON p.video=v.id AND p.student=? WHERE cv.course=? ORDER BY cv.mounted,v.id`,
      me.id,
      c.id,
    );
    for (const v of c.videos) {
      v.job = one("SELECT state,percent,error FROM jobs WHERE video=?", v.id);
      v.segments = all(
        "SELECT id,title,text,start,end FROM segments WHERE video=? ORDER BY start",
        v.id,
      );
      if (student) continue;
      v.completed = one(
        `SELECT COUNT(*) n FROM progress p JOIN enrollments e ON e.student=p.student
         WHERE video=? AND e.course=? AND done=1`,
        v.id,
        c.id,
      ).n;
      v.mounts = one("SELECT COUNT(*) n FROM mounts WHERE video=?", v.id).n;
    }
    return c;
  }

  const shared = (token) =>
    one(
      "SELECT c.id,c.title FROM invitations i JOIN courses c ON c.id=i.course WHERE token=? AND status='已發布'",
      String(token),
    );

  // Someone who registers without a shared link can still open the built-in course of this classroom.
  const demoCourse = (me, courses) =>
    me.origin === "register" && me.role === "學生" && !courses.length
      ? one(
          `SELECT c.id,c.title FROM courses c JOIN users u ON u.id=c.owner
           WHERE u.space=? AND u.origin='demo' AND c.status='已發布'
           AND EXISTS(SELECT 1 FROM videos WHERE course=c.id AND src='/0.mp4') ORDER BY c.id LIMIT 1`,
          me.space,
        )
      : undefined;

  return function handle(session, me, b, semantic) {
    if (Object.hasOwn(entrance, b.action)) return entrance[b.action](session, b);
    if (b.action === "state" && !me)
      return {
        guest: true,
        identities: identities(session.home),
        invited: b.invite ? shared(b.invite)?.title : undefined,
      };
    check(me, "請先登入");

    const space = me.space;
    const admin = me.role === "管理員";
    const student = me.role === "學生";
    const members = admin
      ? all(PROFILE + " WHERE space=? ORDER BY id", space)
      : [];
    const member = members.find((u) => u.id === b.user);
    const visible = student
      ? "JOIN enrollments e ON e.course=c.id WHERE e.student=? AND c.status='已發布'"
      : admin
        ? "WHERE u.space=?"
        : "WHERE c.owner=?";
    const courses = all(
      `SELECT c.*,u.name teacher FROM courses c JOIN users u ON u.id=c.owner ${visible} ORDER BY c.id`,
      admin ? space : me.id,
    );
    const course = courses.find((c) => c.id === b.course);
    const notify = (id, body, link = "", urgent = 0, announcement = null) =>
      run(
        "INSERT INTO notices(recipient,body,link,urgent,announcement,created) VALUES(?,?,?,?,?,unixepoch())",
        id,
        body,
        link,
        urgent,
        announcement,
      );
    const roster = (id) =>
      all("SELECT student FROM enrollments WHERE course=?", id).map(
        (r) => r.student,
      );
    const broadcast = (id, text, link) => {
      if (one("SELECT 1 FROM courses WHERE id=? AND status='已發布'", id))
        roster(id).forEach((uid) => notify(uid, text, link));
    };
    const manage = () => check(course && !student);
    const line = one("SELECT * FROM line_accounts WHERE student=?", me.id);
    const ownVideo = () =>
      check(
        one("SELECT 1 FROM videos WHERE id=? AND course=?", b.video, course.id),
        "這支影片是掛載教材，請到原課程操作",
      );
    const ctx = {
      me,
      space,
      admin,
      student,
      members,
      courses,
      course,
      notify,
      broadcast,
      manage,
      line,
    };

    switch (b.action) {
      case "state":
        return {
          me: { ...me, space: undefined, fixed: ["demo", "sample"].includes(me.origin) },
          identities: identities(session.home),
          members: members.map((u) => ({
            ...u,
            space: undefined,
            courses: one(
              u.role === "教師"
                ? "SELECT COUNT(*) n FROM courses WHERE owner=?"
                : "SELECT COUNT(*) n FROM enrollments WHERE student=?",
              u.id,
            ).n,
            asked: one(
              "SELECT COUNT(*) n FROM questions WHERE student=?",
              u.id,
            ).n,
          })),
          limits: {
            ...one("SELECT daily,monthly,monthly_total AS total FROM spaces WHERE id=?", space),
            used: admin ? qa.siteUsage(space) : undefined,
          },
          line: line?.bound ? { course: line.course, thread: line.thread } : null,
          quota: student ? qa.usage(me) : null,
          courses: courses.map((c) => describe(c, me, student)),
          demo: demoCourse(me, courses)?.title,
          ...inbox(me),
          reports: admin
            ? reports("u.space=?", space)
            : reports("f.author=?", me.id),
          announcements: admin
            ? all(
                `SELECT a.id,a.title,a.body,a.urgent,a.sent,a.created,(SELECT COUNT(*) FROM notices WHERE announcement=a.id AND seen=1) seen
                 FROM announcements a WHERE space=? ORDER BY id DESC`,
                space,
              )
            : [],
          sample:
            !student &&
            !one("SELECT 1 FROM users WHERE space=? AND origin='sample'", space),
          options: {
            categories: CATEGORIES,
            severities: SEVERITIES,
            reasons: studio.REASONS,
            reportStates: REPORT_STATES,
          },
        };
      case "notices":
        return inbox(me, b.before);
      case "read":
        run(
          "UPDATE notices SET seen=1 WHERE recipient=? AND (? IS NULL OR id=?)",
          me.id,
          b.id ?? null,
          b.id ?? null,
        );
        break;
      case "profile":
        return auth.updateProfile(me, session.token, b);

      // Courses and rosters
      case "course": {
        check(!student && ["已發布", "草稿", "已封存"].includes(b.status));
        const values = [
          clean(b.title),
          String(b.description || "").slice(0, 500),
          b.status,
        ];
        const teacher =
          admin &&
          members.find(
            (u) =>
              u.id === Number(b.teacher) && u.role === "教師" && u.enabled,
          );
        check(!admin || teacher, "請指定啟用中的授課教師");
        if (!b.course)
          return {
            id: run(
              "INSERT INTO courses(title,description,status,owner,created) VALUES(?,?,?,?,unixepoch())",
              ...values,
              teacher?.id || me.id,
            ),
          };
        manage();
        if (b.status !== "已發布")
          run("DELETE FROM invitations WHERE course=?", course.id);
        run(
          "UPDATE courses SET title=?,description=?,status=?,owner=? WHERE id=?",
          ...values,
          teacher?.id || course.owner,
          course.id,
        );
        if (course.status !== b.status)
          for (const uid of roster(course.id))
            notify(uid, "課程更新：" + values[0] + " · " + b.status);
        if (teacher && teacher.id !== course.owner)
          notify(
            teacher.id,
            "你已成為授課教師：" + values[0],
            "page:課程管理",
          );
        break;
      }
      case "removeCourse":
        manage();
        // Material that another course still uses moves there instead of disappearing.
        for (const { video, target } of all(
          `SELECT v.id video,MIN(m.course) target FROM videos v JOIN mounts m ON m.video=v.id
           WHERE v.course=? GROUP BY v.id`,
          course.id,
        )) {
          run("DELETE FROM mounts WHERE video=? AND course=?", video, target);
          run("UPDATE videos SET course=? WHERE id=?", target, video);
        }
        stats.log(me, "刪除課程", course.title);
        run("DELETE FROM courses WHERE id=?", course.id);
        break;
      case "enroll": {
        manage();
        check(
          Array.isArray(b.rows) && b.rows.length && b.rows.length <= 200,
          "每次可加入 1 至 200 人",
        );
        const result = { created: 0, joined: 0, skipped: [] };
        const seen = new Set();
        const enrolled = new Set(roster(course.id));
        for (const [index, row] of b.rows.entries()) {
          const email = String(row?.email || "").trim().toLowerCase();
          const number = String(row?.number || "").trim();
          const known =
            one(PROFILE + " WHERE space=? AND email=?", space, email) ||
            auth.registered(email);
          const reason =
            !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120
              ? "信箱格式不正確"
              : seen.has(email)
                ? "名單內重複"
                : known && known.role !== "學生"
                  ? "這個帳號不是學生"
                  : known && !known.enabled
                    ? "帳號已停用"
                    : known && enrolled.has(known.id)
                      ? "已在名單中"
                      : !known && number && number.length < 8
                        ? "學號至少 8 碼才能當初始密碼"
                        : "";
          seen.add(email);
          if (reason) {
            result.skipped.push({
              line: Number(row?.line) || index + 1,
              email: email.slice(0, 120),
              reason,
            });
            continue;
          }
          const uid =
            known?.id ||
            run(
              "INSERT INTO users(space,name,email,role,password,origin,created) VALUES(?,?,?,'學生',?,'roster',unixepoch())",
              space,
              String(row.name || "").trim().slice(0, 30) ||
                email.split("@")[0].slice(0, 30),
              email,
              number ? hashPassword(number.slice(0, 100)) : null,
            );
          result[known ? "joined" : "created"]++;
          run("INSERT INTO enrollments VALUES(?,?)", course.id, uid);
          notify(uid, "已加入課程：" + course.title, "page:我的課程");
        }
        return result;
      }
      case "revoke":
        manage();
        run("DELETE FROM invitations WHERE course=?", course.id);
        run(
          "DELETE FROM enrollments WHERE course=? AND student=?",
          course.id,
          b.user,
        );
        break;
      case "invite": {
        manage();
        check(course.status === "已發布", "請先發布課程");
        run(
          "INSERT OR IGNORE INTO invitations VALUES(?,?)",
          course.id,
          randomUUID(),
        );
        const { token } = one(
          "SELECT token FROM invitations WHERE course=?",
          course.id,
        );
        const link = clean(b.origin, 200) + "/#class=" + token;
        return { token, link, qr: courseQR(link) };
      }
      case "cancelInvite":
        manage();
        run("DELETE FROM invitations WHERE course=?", course.id);
        break;
      case "join": {
        check(student, "請先切換為學生再加入");
        const share = shared(b.token);
        check(share, "課程尚未發布或連結已失效");
        run("INSERT OR IGNORE INTO enrollments VALUES(?,?)", share.id, me.id);
        return { id: share.id };
      }
      case "joinDemo": {
        const demo = demoCourse(me, courses);
        check(demo, "目前沒有可加入的示範課程");
        run("INSERT INTO enrollments VALUES(?,?)", demo.id, me.id);
        return { id: demo.id };
      }

      // Videos
      case "begin":
        manage();
        return media.begin(course.id, b.size);
      case "part":
        manage();
        media.append(course.id, b.token, b.offset, b.bytes);
        break;
      case "discard":
        manage();
        run(
          "DELETE FROM uploads WHERE course=? AND token=?",
          course.id,
          b.token,
        );
        break;
      case "batch": {
        manage();
        check(
          Array.isArray(b.titles) && b.titles.length && b.titles.length <= 10,
          "一次最多 10 支影片",
        );
        const batch = run(
          "INSERT INTO batches(course,actor) VALUES(?,?)",
          course.id,
          me.id,
        );
        return {
          items: b.titles.map((title) =>
            run(
              "INSERT INTO batch_items(batch,title) VALUES(?,?)",
              batch,
              clean(title),
            ),
          ),
        };
      }
      case "batchFail":
        manage();
        run(
          `UPDATE batch_items SET state='失敗',error=? WHERE id=? AND state='上傳中'
           AND batch IN (SELECT id FROM batches WHERE course=?)`,
          String(b.error || "上傳失敗").slice(0, 200),
          b.item,
          course.id,
        );
        break;
      case "batches":
        check(!student);
        return courses
          .flatMap((c) =>
            all(
              "SELECT * FROM batches WHERE course=? ORDER BY id DESC LIMIT 10",
              c.id,
            ).map((batch) => ({ ...batch, title: c.title })),
          )
          .sort((x, y) => y.id - x.id)
          .slice(0, 10)
          .map((batch) => ({
            ...batch,
            items: all(
              `SELECT i.*,j.state job,j.percent,j.error job_error FROM batch_items i
               LEFT JOIN jobs j ON j.video=i.video WHERE batch=? ORDER BY i.id`,
              batch.id,
            ),
          }));
      case "video": {
        manage();
        check(
          typeof b.src === "string" &&
            /^(?:\/media\/[\da-f-]{36}|yt:[\w-]{11})$/.test(b.src),
          "影片來源無效",
        );
        const uploaded = b.src.startsWith("/media/");
        if (uploaded) media.finish(course.id, b.src);
        const id = addVideo(course.id, b.title, b.src, b.segments);
        if (uploaded) run("INSERT INTO jobs(video,state) VALUES(?,'queued')", id);
        else broadcast(course.id, "新增影片：" + b.title, "play:" + id);
        if (b.item)
          run(
            `UPDATE batch_items SET state='已上傳',video=? WHERE id=?
             AND batch IN (SELECT id FROM batches WHERE course=?)`,
            id,
            b.item,
            course.id,
          );
        return { id };
      }
      case "videoEdit":
        manage();
        ownVideo();
        run("UPDATE videos SET title=? WHERE id=?", clean(b.title), b.video);
        break;
      case "removeVideo":
        manage();
        ownVideo();
        run("DELETE FROM videos WHERE id=?", b.video);
        break;
      case "mount": {
        manage();
        const video = one("SELECT * FROM videos WHERE id=?", b.video);
        check(
          video && courses.some((c) => c.id === video.course),
          "找不到可掛載的影片",
        );
        check(
          !one(
            `SELECT 1 FROM course_videos cv JOIN videos v ON v.id=cv.video
             WHERE cv.course=? AND (v.id=? OR v.src=?)`,
            course.id,
            video.id,
            video.src,
          ),
          "課程已有此影片",
        );
        run("INSERT INTO mounts VALUES(?,?)", course.id, video.id);
        broadcast(course.id, "新增影片：" + video.title, "play:" + video.id);
        break;
      }
      case "unmount":
        manage();
        run(
          "DELETE FROM mounts WHERE course=? AND video=?",
          course.id,
          b.video,
        );
        break;
      case "retry":
        manage();
        ownVideo();
        check(
          one("SELECT 1 FROM jobs WHERE video=? AND state='failed'", b.video),
          "只可重試失敗的影片",
        );
        run(
          "UPDATE jobs SET state='queued',percent=0,error='' WHERE video=?",
          b.video,
        );
        break;
      case "correct": {
        manage();
        ownVideo();
        const s = one(
          "SELECT * FROM segments WHERE id=? AND video=?",
          b.segment,
          b.video,
        );
        check(s && s.text === b.original, "字幕已變更，請重新整理");
        const text = clean(b.text, 1500);
        run(
          "UPDATE segments SET text=?,title=? WHERE id=?",
          text,
          s.text.startsWith(s.title) ? text.slice(0, 24) : s.title,
          s.id,
        );
        run(
          "DELETE FROM faqs WHERE course IN (SELECT course FROM course_videos WHERE video=?)",
          s.video,
        );
        break;
      }
      case "clearFAQ":
        manage();
        run("DELETE FROM faqs WHERE course=?", course.id);
        break;

      // Learning
      case "open":
      case "progress": {
        const video =
          student &&
          course &&
          one(
            `SELECT v.* FROM course_videos cv JOIN videos v ON v.id=cv.video
             WHERE cv.video=? AND cv.course=?`,
            b.video,
            course.id,
          );
        check(video);
        if (b.action === "open") {
          stats.log(me, "開啟影片", video.title, course.id);
          break;
        }
        check(Number.isFinite(b.position) && b.position >= 0);
        if (!video.duration && Number.isFinite(b.duration) && b.duration > 0)
          run("UPDATE videos SET duration=? WHERE id=?", b.duration, video.id);
        run(
          `INSERT INTO progress(student,video,position,done,saved,updated) VALUES(?,?,?,?,?,unixepoch())
           ON CONFLICT(student,video) DO UPDATE SET position=excluded.position,done=max(done,excluded.done),
           saved=excluded.saved,updated=excluded.updated`,
          me.id,
          video.id,
          b.position,
          +!!b.done,
          +!!b.saved,
        );
        break;
      }
      case "viewShort": {
        const asset = one(
          "SELECT title,course FROM assets WHERE id=? AND status='已發布'",
          b.id,
        );
        check(asset && courses.some((c) => c.id === asset.course));
        stats.log(me, "觀看短片", asset.title, asset.course);
        break;
      }
      case "ask":
        return qa.ask(ctx, b, semantic);

      // Simulated LINE
      case "lineCode": {
        check(student && !line?.bound);
        const code = String(randomInt(100000, 1000000));
        run(
          "INSERT OR REPLACE INTO line_accounts(student,code,expires) VALUES(?,?,unixepoch()+600)",
          me.id,
          code,
        );
        return { code };
      }
      case "bind":
        check(
          student &&
            line?.code &&
            line.code === b.code &&
            line.expires > Date.now() / 1000,
          "綁定碼錯誤或逾時，請重新取得",
        );
        run(
          "UPDATE line_accounts SET bound=1,code=NULL WHERE student=?",
          me.id,
        );
        break;
      case "unbind":
        run("DELETE FROM line_accounts WHERE student=?", me.id);
        break;
      case "lineCourse":
        check(student && line?.bound && course);
        check(
          one("SELECT 1 FROM course_videos WHERE course=?", course.id),
          "此課程還沒有影片",
        );
        run(
          "UPDATE line_accounts SET course=?,thread=? WHERE student=?",
          course.id,
          "line-" + randomUUID(),
          me.id,
        );
        break;

      // Administration
      case "userSave": {
        check(admin && member && ROLES.includes(b.role));
        check(
          member.id !== me.id || (b.role === me.role && b.enabled),
          "無法停用自己或變更自己的身分",
        );
        const quota = b.quota === "" || b.quota == null ? null : Number(b.quota);
        check(
          quota === null ||
            (Number.isInteger(quota) && quota >= 0 && quota <= 500),
          "提問上限請填 0 至 500，0 代表不限",
        );
        if (member.role !== b.role) {
          check(
            !one("SELECT 1 FROM courses WHERE owner=?", member.id),
            "這位教師還有授課課程，請先改派授課教師",
          );
          check(
            !one("SELECT 1 FROM enrollments WHERE student=?", member.id),
            "這位學生還在修課名單中，請先撤銷修課",
          );
          run("DELETE FROM line_accounts WHERE student=?", member.id);
        }
        run(
          "UPDATE users SET name=?,role=?,enabled=?,quota=? WHERE id=?",
          clean(b.name, 30),
          b.role,
          +!!b.enabled,
          quota,
          member.id,
        );
        stats.log(me, "更新使用者", member.name);
        break;
      }
      case "userCreate": {
        check(admin && ROLES.includes(b.role));
        const email = auth.email(b.email);
        check(
          !one("SELECT 1 FROM users WHERE space=? AND email=?", space, email) &&
            !auth.registered(email),
          "這個信箱已經使用",
        );
        run(
          "INSERT INTO users(space,name,email,role,password,origin,created) VALUES(?,?,?,?,?,'register',unixepoch())",
          space,
          clean(b.name, 30),
          email,
          b.role,
          hashPassword(auth.password(b.password)),
        );
        break;
      }
      case "siteQuota": {
        const within = (n, most) => Number.isInteger(n) && n >= 0 && n <= most;
        const [daily, monthly, total] = [b.daily, b.monthly, b.total].map(Number);
        check(admin && within(daily, 500), "每日上限請填 0 至 500，0 代表不限");
        check(within(monthly, 10000), "每月上限請填 0 至 10000，0 代表不限");
        check(within(total, 100000), "全站每月上限請填 0 至 100000，0 代表不限");
        run(
          "UPDATE spaces SET daily=?,monthly=?,monthly_total=? WHERE id=?",
          daily,
          monthly,
          total,
          space,
        );
        break;
      }
      case "announce": {
        check(admin);
        const title = clean(b.title, 60);
        const body = clean(b.body, 500);
        const targets = members.filter((u) => u.enabled && u.role === "學生");
        const id = run(
          "INSERT INTO announcements(space,title,body,urgent,sent) VALUES(?,?,?,?,?)",
          space,
          title,
          body,
          +!!b.urgent,
          targets.length,
        );
        for (const u of targets)
          notify(u.id, title + "\n" + body, "", +!!b.urgent, id);
        return { sent: targets.length };
      }
      case "announceRemove":
        check(admin);
        run("DELETE FROM announcements WHERE id=? AND space=?", b.id, space);
        break;
      case "sample":
        manage();
        check(
          !one("SELECT 1 FROM users WHERE space=? AND origin='sample'", space),
          "示範同學已經存在",
        );
        seedClassmates(services, space, course.id);
        break;

      // Feedback
      case "report": {
        check(
          CATEGORIES.includes(b.category) && SEVERITIES.includes(b.severity),
        );
        const images = Array.isArray(b.images) ? b.images : [];
        check(images.length <= 3, "截圖最多 3 張");
        const id = run(
          "INSERT INTO feedback(author,body,category,severity,created) VALUES(?,?,?,?,unixepoch())",
          me.id,
          clean(b.body, 600),
          b.category,
          b.severity,
        );
        for (const image of images) {
          const { type, data } = readImage(image, check);
          run(
            "INSERT INTO feedback_files(feedback,type,data) VALUES(?,?,?)",
            id,
            type,
            data,
          );
        }
        for (const u of all(
          "SELECT id FROM users WHERE space=? AND role='管理員' AND enabled=1",
          space,
        ))
          notify(
            u.id,
            `新的問題回報（${b.severity}）：${b.category}`,
            "page:回報",
          );
        break;
      }
      case "reply": {
        const item = one(
          "SELECT f.* FROM feedback f JOIN users u ON u.id=f.author WHERE f.id=? AND u.space=?",
          b.id,
          space,
        );
        check(admin && item && REPORT_STATES.includes(b.status));
        const note = String(b.reply || "").trim().slice(0, 500);
        check(note || b.status !== item.status, "請更新狀態或填寫說明");
        run(
          "UPDATE feedback SET status=?,reply=? WHERE id=?",
          b.status,
          note || item.reply,
          item.id,
        );
        run(
          "INSERT INTO feedback_log(feedback,actor,status,note) VALUES(?,?,?,?)",
          item.id,
          me.name,
          b.status,
          note,
        );
        notify(
          item.author,
          `回報更新：${b.status}${note ? "。" + note : ""}`,
          "report",
        );
        break;
      }
      default: {
        const module = [stats.actions, studio.actions].find((m) =>
          Object.hasOwn(m, b.action),
        );
        check(module);
        return module[b.action](ctx, b) ?? { ok: true };
      }
    }
    return { ok: true };
  };
}
