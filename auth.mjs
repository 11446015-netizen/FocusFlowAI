import { randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

export const DEMO_PASSWORD = "focus1234";
const WINDOW = 15 * 60;
const MAX_FAILURES = 5;
const now = () => Math.floor(Date.now() / 1000);

export function hashPassword(password) {
  const salt = randomBytes(16);
  return salt.toString("hex") + ":" + scryptSync(password, salt, 32).toString("hex");
}
function matches(password, stored) {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(
    scryptSync(password, Buffer.from(salt, "hex"), 32),
    Buffer.from(hash, "hex"),
  );
}
const unused = hashPassword(randomBytes(12).toString("hex"));

const formats = [
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/png", (b) => b.toString("latin1", 0, 8) === "\x89PNG\r\n\x1a\n"],
  [
    "image/webp",
    (b) =>
      b.toString("latin1", 0, 4) === "RIFF" &&
      b.toString("latin1", 8, 12) === "WEBP",
  ],
];
// The file signature decides the type, never the name or the header sent by the browser.
export function readImage(value, check) {
  check(typeof value === "string" && value.length < 1_400_000, "圖片上限 1 MB");
  const data = Buffer.from(value, "base64");
  const type = formats.find(([, test]) => test(data))?.[0];
  check(type, "圖片請使用 JPEG、PNG 或 WebP");
  check(data.length <= 1048576, "圖片上限 1 MB");
  return { type, data };
}

export function accounts({ one, all, run, check, clean }) {
  const email = (value) => {
    const text = clean(value, 120).toLowerCase();
    check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text), "請確認電子信箱格式");
    return text;
  };
  const password = (value) => {
    check(
      typeof value === "string" && value.length >= 8 && value.length <= 100,
      "密碼至少 8 個字元",
    );
    return value;
  };
  // Demo addresses repeat in every classroom, so they only resolve inside the current one.
  const candidates = (home, address) =>
    all(
      `SELECT * FROM users WHERE email=? AND password IS NOT NULL AND (space=? OR origin IN ('register','roster'))
       ORDER BY space=? DESC,id LIMIT 5`,
      address,
      home,
      home,
    );
  const registered = (address) =>
    one(
      "SELECT * FROM users WHERE email=? AND origin='register' ORDER BY id LIMIT 1",
      address,
    );
  const failures = (key) =>
    one(
      "SELECT COUNT(*) n,MAX(created) last FROM login_failures WHERE account=? AND created>?",
      key,
      now() - WINDOW,
    );
  // Failures return an error value instead of throwing, so the attempt itself is committed.
  function verify(home, address, secret) {
    const found = candidates(home, address);
    const keys = found.length
      ? found.map((u) => "user:" + u.id)
      : [home + ":" + address];
    const worst = keys
      .map(failures)
      .sort((a, b) => b.n - a.n)[0];
    if (worst.n >= MAX_FAILURES)
      return {
        error: `登入失敗次數過多，請 ${Math.max(1, Math.ceil((worst.last + WINDOW - now()) / 60))} 分鐘後再試`,
      };
    const user = found.find((u) => matches(secret, u.password));
    if (!found.length) matches(secret, unused);
    if (user) {
      run("DELETE FROM login_failures WHERE account=?", "user:" + user.id);
      return { user };
    }
    for (const key of keys)
      run("INSERT INTO login_failures(account) VALUES(?)", key);
    const left = MAX_FAILURES - worst.n - 1;
    return {
      error: left
        ? `信箱或密碼不正確，還可以嘗試 ${left} 次`
        : "登入失敗次數過多，帳號鎖定 15 分鐘",
    };
  }
  return {
    email,
    password,
    registered,
    register(home, b) {
      const address = email(b.email);
      const secret = password(b.password);
      check(secret === b.confirm, "兩次輸入的密碼不同");
      const local = one(
        "SELECT * FROM users WHERE space=? AND email=?",
        home,
        address,
      );
      check(
        !registered(address) && (!local || !local.password),
        "這個信箱已經註冊，請直接登入",
      );
      // A roster entry without a password becomes the real account and keeps its courses.
      if (local) {
        check(local.enabled, "帳號已停用，請聯絡管理員");
        run(
          "UPDATE users SET name=?,password=?,created=?,origin='register' WHERE id=?",
          clean(b.name, 30),
          hashPassword(secret),
          now(),
          local.id,
        );
        return local.id;
      }
      return run(
        "INSERT INTO users(space,name,email,role,password,created,origin) VALUES(?,?,?,'學生',?,?,'register')",
        home,
        clean(b.name, 30),
        address,
        hashPassword(secret),
        now(),
      );
    },
    login(home, b) {
      const address = email(b.email);
      check(typeof b.password === "string" && b.password, "請輸入密碼");
      const { user, error } = verify(home, address, b.password.slice(0, 100));
      if (error) return { error };
      if (b.admin && user.role !== "管理員")
        return { error: "此入口僅供管理員使用" };
      if (!b.admin && user.role === "管理員")
        return { error: "管理員請改用管理員入口" };
      if (!b.admin && b.role !== user.role)
        return { error: "所選身分與帳號不符，請改選正確身分" };
      if (!user.enabled) return { error: "帳號已停用，請聯絡管理員" };
      return { id: user.id };
    },
    // The simulated mailbox opens only in the browser that owns the account's classroom.
    requestReset(home, b) {
      const address = email(b.email);
      const sent = { ok: true, message: "若信箱已註冊，驗證碼會寄到信箱，10 分鐘內有效。" };
      const user = candidates(home, address)[0];
      if (!user) return sent;
      const previous = one("SELECT created FROM resets WHERE user=?", user.id);
      if (previous && now() - previous.created < 60)
        return { error: "請等候一分鐘再重新寄送" };
      const code = String(randomInt(100000, 1000000));
      run(
        "INSERT OR REPLACE INTO resets(user,code,created,tries) VALUES(?,?,?,0)",
        user.id,
        code,
        now(),
      );
      return user.space === home ? { ...sent, mail: { to: address, code } } : sent;
    },
    confirmReset(home, b) {
      const address = email(b.email);
      const secret = password(b.password);
      check(secret === b.confirm, "兩次輸入的密碼不同");
      const user = candidates(home, address)[0];
      const row = user && one("SELECT * FROM resets WHERE user=?", user.id);
      if (!row || now() - row.created > 600 || row.tries >= 5)
        return { error: "驗證碼已失效，請重新寄送" };
      if (row.code !== String(b.code).trim()) {
        run("UPDATE resets SET tries=tries+1 WHERE user=?", user.id);
        return { error: "驗證碼不正確，請再確認" };
      }
      run("DELETE FROM resets WHERE user=?", user.id);
      run("DELETE FROM login_failures WHERE account=?", "user:" + user.id);
      run(
        "UPDATE users SET password=? WHERE id=?",
        hashPassword(secret),
        user.id,
      );
      // Other devices must sign in again after a reset.
      run("UPDATE sessions SET user=NULL WHERE user=?", user.id);
      return { ok: true };
    },
    updateProfile(me, token, b) {
      const user = one("SELECT * FROM users WHERE id=?", me.id);
      const name = clean(b.name, 30);
      const fixed = ["demo", "sample"].includes(user.origin);
      const address = fixed ? user.email : email(b.email);
      const changed = address !== user.email || !!b.password;
      if (changed) {
        check(!fixed, "示範帳號的信箱與密碼固定，請註冊新帳號試用");
        if (user.password) {
          const key = "user:" + user.id;
          if (failures(key).n >= MAX_FAILURES)
            return { error: "密碼錯誤次數過多，請 15 分鐘後再試" };
          if (!matches(String(b.current || "").slice(0, 100), user.password)) {
            run("INSERT INTO login_failures(account) VALUES(?)", key);
            return { error: "目前密碼不正確" };
          }
        }
        if (address !== user.email)
          check(
            !registered(address) &&
              !one(
                "SELECT 1 FROM users WHERE space=? AND email=?",
                user.space,
                address,
              ),
            "這個信箱已經使用",
          );
        if (b.password) {
          check(password(b.password) === b.confirm, "兩次輸入的新密碼不同");
          run(
            "UPDATE users SET password=? WHERE id=?",
            hashPassword(b.password),
            user.id,
          );
          run(
            "UPDATE sessions SET user=NULL WHERE user=? AND token!=?",
            user.id,
            token,
          );
        }
      }
      run("UPDATE users SET name=?,email=? WHERE id=?", name, address, user.id);
      if (b.avatar === null)
        run("UPDATE users SET avatar=NULL,avatar_type=NULL WHERE id=?", user.id);
      else if (b.avatar) {
        const { type, data } = readImage(b.avatar, check);
        run(
          "UPDATE users SET avatar=?,avatar_type=? WHERE id=?",
          data,
          type,
          user.id,
        );
      }
      return { ok: true };
    },
  };
}
