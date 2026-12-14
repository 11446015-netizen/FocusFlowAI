// node test/upgrade.mjs <舊資料庫複本>：在複本上升級並比對筆數。
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = process.argv[2];
assert.ok(source, "請指定舊資料庫的複本");
const dir = mkdtempSync(join(tmpdir(), "ff-up-"));
const file = join(dir, "up.sqlite");
copyFileSync(source, file);
const tables = ["users", "courses", "enrollments", "videos", "segments", "progress", "questions", "faqs", "notices", "invitations", "line_accounts", "shorts"];
const dump = () => {
  const db = new DatabaseSync(file);
  const result = {
    version: db.prepare("PRAGMA user_version").get().user_version,
    counts: Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n])),
    answers: db.prepare("SELECT id,question,answer,citations FROM questions ORDER BY id").all(),
    space: db.prepare("SELECT s.id,u.name,u.role FROM spaces s JOIN users u ON u.id=s.active ORDER BY touched DESC LIMIT 1").get(),
    check: db.prepare("PRAGMA integrity_check").get().integrity_check,
    foreign: db.prepare("PRAGMA foreign_key_check").all().length,
    assets: result_assets(db),
  };
  db.close();
  return result;
};
const result_assets = (db) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE name='assets'").get()
    ? db.prepare("SELECT COUNT(*) n FROM assets").get().n
    : null;
const before = dump();
async function visit() {
  const server = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: "4392", DB_FILE: file, MEDIA_DIR: join(dir, "media") },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch("http://127.0.0.1:4392/api", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: "ff=" + before.space.id },
          body: '{"action":"state"}',
        });
        return await r.json();
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  } finally {
    server.kill();
    await new Promise((r) => server.once("exit", r));
  }
}
try {
  const state = await visit();
  const after = dump();
  assert.equal(state.me.name, before.space.name, "舊 Cookie 仍是同一個身分");
  assert.equal(after.version, 4);
  assert.deepEqual(after.counts, before.counts);
  assert.deepEqual(after.answers, before.answers);
  assert.equal(after.check, "ok");
  assert.equal(after.foreign, 0);
  if (before.version < 3) {
    assert.equal(after.assets, before.counts.shorts);
    assert.ok(existsSync(file + ".before-v3.sqlite"));
  }
  await visit();
  const again = dump();
  assert.deepEqual(again.counts, after.counts);
  assert.equal(again.assets, after.assets, "重複啟動不會再次轉換");
  console.log("升級通過", before.version, "→", after.version, JSON.stringify(after.counts), "assets", after.assets);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
