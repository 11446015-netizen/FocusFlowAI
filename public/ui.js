import icons from "./icons.js";

export const $ = (s) => document.querySelector(s);
export const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const icon = (n) => icons[n] || "";
export const time = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
export const when = (seconds) => {
  if (!seconds) return "";
  const minutes = Math.floor((Date.now() / 1000 - seconds) / 60);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return minutes + " 分鐘前";
  if (minutes < 1440) return Math.floor(minutes / 60) + " 小時前";
  if (minutes < 10080) return Math.floor(minutes / 1440) + " 天前";
  return new Date(seconds * 1000).toLocaleDateString("zh-TW");
};
export const btn = (action, label = "", symbol = "", cls = "", title = "") =>
  `<button type="button" class="${cls}" data-action="${esc(action)}" title="${esc(title || label)}">${icon(symbol)}${esc(label)}</button>`;
export const empty = (t) => `<p class="empty">${esc(t)}</p>`;
export const input = (
  name,
  label,
  value = "",
  type = "text",
  required = true,
  extra = "",
) =>
  `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${required ? "required" : ""} maxlength="100" ${extra}></label>`;
export const area = (name, label, value = "", max = 500, required = true) =>
  `<label>${label}<textarea name="${name}" ${required ? "required" : ""} maxlength="${max}">${esc(value)}</textarea></label>`;
// Items are plain strings or [value, text] pairs.
export const select = (name, items, value, label = "") => {
  const options = items
    .map((i) => (Array.isArray(i) ? i : [i, i]))
    .map(
      ([v, text]) =>
        `<option value="${esc(v)}" ${String(v) === String(value) ? "selected" : ""}>${esc(text)}</option>`,
    )
    .join("");
  const control = `<select name="${name}" aria-label="${esc(label || name)}">${options}</select>`;
  return label ? `<label>${label}${control}</label>` : control;
};
export const checkbox = (name, label, checked = false, value = "on") =>
  `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? "checked" : ""}><span>${esc(label)}</span></label>`;
export const card = (body, cls = "") =>
  `<article${cls ? ` class="${cls}"` : ""}>${body}</article>`;
export const tile = (label, value, note = "") =>
  card(
    `<small>${esc(label)}</small><h1>${esc(value)}</h1>${note ? `<small>${esc(note)}</small>` : ""}`,
    "tile",
  );
export const badge = (text) => {
  const tone =
    { 已發布: "good", 已核准: "good", 已解決: "good", 完成: "good", 正常: "good", 待審核: "wait", 待處理: "wait", 處理中: "wait", 已生成: "wait", 待生成: "wait", 需留意: "bad", 異常: "bad", 失敗: "bad", 處理失敗: "bad", 已退回: "bad", 嚴重: "bad", 無法使用: "bad" }[
      text
    ] || "";
  return `<span class="badge ${tone}">${esc(text)}</span>`;
};
export const meter = (percent) =>
  `<div class="meter wide" role="img" aria-label="${percent}%"><i style="width:${percent}%"></i></div>`;

// One series of daily counts. Every bar carries its own value for hover and keyboard focus.
export function bars(rows, unit) {
  const top = Math.max(1, ...rows.map((r) => r.n));
  const label = (day) => Number(day.slice(5, 7)) + "/" + Number(day.slice(8));
  const step = rows.length > 8 ? 2 : 1;
  return `<figure class="bars" aria-label="每日${unit}">${rows
    .map((r, i) => {
      const text = `${label(r.day)}　${r.n} ${unit}`;
      return `<div tabindex="0" data-tip="${text}" aria-label="${text}"><i style="height:${(r.n * 100) / top}%"></i><small>${(rows.length - 1 - i) % step ? "" : label(r.day)}</small></div>`;
    })
    .join("")}</figure>`;
}

// randomUUID needs HTTPS or localhost. A phone on the same Wi-Fi may use plain HTTP.
export const uid = () =>
  crypto.randomUUID?.() ||
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");

let timer;
export const toast = (message) => {
  $("#toast").textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").textContent = ""), 3600);
};
export async function api(action, values = {}) {
  let r;
  try {
    r = await fetch("/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...values }),
    });
  } catch {
    throw Error("連線中斷，請確認網路後再試");
  }
  const result = await r.json().catch(() => ({ error: "伺服器沒有回應，請稍後再試" }));
  if (!r.ok) throw Error(result.error);
  return result;
}

const dialog = $("dialog");
export function modal(title, body, submit, label = "儲存", wide = false) {
  if (dialog.open) dialog.close();
  dialog.className = wide === true ? "wide" : wide || "";
  dialog.innerHTML = `<form><div class="row"><h2>${esc(title)}</h2>${btn("close", "", "x", "", "關閉")}</div>${body}${submit ? `<button class="primary">${label}</button>` : ""}</form>`;
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const submitter = e.submitter;
    if (submitter) submitter.disabled = true;
    try {
      const data = new FormData(e.target);
      await submit(Object.fromEntries(data), data);
    } catch (error) {
      showError(error);
    } finally {
      if (submitter) submitter.disabled = false;
    }
  };
  dialog.showModal();
}
// A closed dialog keeps its content, so playback has to be stopped.
dialog.addEventListener("close", () => {
  // The event arrives late, after another dialog may have opened.
  if (dialog.open) return;
  for (const node of dialog.querySelectorAll("video,iframe")) node.remove();
});
dialog.addEventListener("click", (e) => {
  if (e.target !== dialog || !dialog.classList.contains("player")) return;
  const box = dialog.getBoundingClientRect();
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
    dialog.close();
});

// The file input covers the box, so the browser handles both clicks and drops.
export const dropzone = (name, hint, multiple = false) =>
  `<div class="drop">${icon("upload")}<strong>把影片拖到這裡，或點一下選擇檔案</strong><small>${hint}</small><input type="file" name="${name}" aria-label="選擇影片檔" accept=".mp4,.mov,.mkv,.webm,video/*" ${multiple ? "multiple" : "required"}></div>`;
document.addEventListener("change", (e) => {
  const label = e.target.closest?.(".drop")?.querySelector("strong");
  if (!label) return;
  const files = [...e.target.files];
  label.textContent = files.length
    ? files.length > 3
      ? `已選 ${files.length} 支影片`
      : files.map((f) => f.name).join("、")
    : "把影片拖到這裡，或點一下選擇檔案";
});
// Dropping beside the box would otherwise open the file and leave the page.
for (const type of ["dragover", "drop"])
  addEventListener(type, (e) => {
    const inside = e.target.closest?.(".drop");
    if (!inside) e.preventDefault();
    document.querySelector(".drop")?.classList.toggle("over", type === "dragover" && !!inside);
  });
export function showError(error) {
  if (dialog.open) {
    dialog.querySelector(".error")?.remove();
    const form = dialog.querySelector("form");
    form.insertAdjacentHTML(
      "beforeend",
      `<p class="error" role="alert">${esc(error.message)}</p>`,
    );
    form.lastElementChild.scrollIntoView({ block: "nearest" });
  } else toast(error.message);
}

// Phone photos are resized here, so the server stores at most 1 MB per image.
export async function shrink(file, side, square = false) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type))
    throw Error("圖片請使用 JPEG、PNG 或 WebP");
  if (file.size > 10 * 1024 * 1024) throw Error("每張圖片上限 10 MB");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("無法讀取圖片");
  });
  const crop = square ? Math.min(bitmap.width, bitmap.height) : 0;
  const width = crop || bitmap.width;
  const height = crop || bitmap.height;
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas
    .getContext("2d")
    .drawImage(
      bitmap,
      (bitmap.width - width) / 2,
      (bitmap.height - height) / 2,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export async function sendVideo(course, file, progress) {
  if (file.size > 500 * 1024 * 1024) throw Error("每支上限 500 MB");
  const { token } = await api("begin", { course, size: file.size });
  const chunk = 4 * 1024 * 1024;
  try {
    for (let offset = 0; offset < file.size; offset += chunk) {
      const res = await fetch("/upload", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-upload": token,
          "x-course": String(course),
          "x-offset": String(offset),
        },
        body: file.slice(offset, offset + chunk),
      });
      if (!res.ok) throw Error((await res.json()).error);
      progress(Math.min(100, Math.floor(((offset + chunk) * 100) / file.size)));
    }
  } catch (error) {
    await discard(course, "/media/" + token);
    throw error;
  }
  return "/media/" + token;
}
export const discard = (course, src) =>
  api("discard", { course, token: src.slice(7) }).catch(() => {});
