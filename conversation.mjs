// Resolve references only against currently accessible source segments.
export function followUp(question, hits, rows, history) {
  const turns = history
    .map((turn) =>
      JSON.parse(turn.citations)
        .map((c) => rows.find((s) => s.id === c.id))
        .filter(Boolean),
    )
    .filter((turn) => turn.length);
  if (!turns.length) return hits;
  const latest = turns[0];
  const pair = turns.find((t) => t.length === 2) || [
    ...new Map(
      turns
        .slice(0, 2)
        .reverse()
        .flat()
        .map((s) => [s.id, s]),
    ).values(),
  ];
  if (/前者|第一個|第一項/.test(question)) return pair.slice(0, 1);
  if (/後者|第二個|第二項/.test(question) && pair.length > 1)
    return pair.slice(1, 2);
  if (
    /兩者|這兩個|它們|有什麼差別|比較一下/.test(question) &&
    pair.length > 1 &&
    !hits.length
  )
    return pair.slice(0, 2);
  if (
    /^(那|所以|請|可以|能不能|能|可不可以|它|這個|再|幫我|用|一個|給我|更|說|簡單|白話|幫忙|我想要|的|嗎|呢|一下|來|個|有|什麼|請問|說明|舉例|舉|例子|例如|重點|整理|解釋|為什麼|[？?，。\s])+$/.test(
      question,
    )
  )
    return latest;
  if (
    hits.length === 1 &&
    /跟它|和它|跟剛剛|跟前面/.test(question) &&
    hits[0].id !== latest[0].id
  )
    return [latest[0], hits[0]];
  return hits;
}

const sentences = (text) => text.split(/(?<=[。！？])/).filter((s) => s.trim());
const clock = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");

// 「整理這堂課」 covers a whole lesson or course instead of one matching segment.
export function overview(question, rows, video) {
  if (!/整理|重點|摘要|總結|大綱|講了什麼|教了什麼|在講什麼/.test(question)) return null;
  const whole = /(整|這)門課|全部|所有(影片|堂)|課程(重點|大綱|摘要|內容)/.test(question);
  if (!whole && !/(這|本|整)(堂|支|部|個影片)|影片|這堂課/.test(question))
    return null;
  const scope = whole ? rows : rows.filter((s) => s.video === video);
  if (!scope.length) return null;
  const ordered = [...scope].sort(
    (a, b) => a.video - b.video || a.start - b.start,
  );
  // Sample evenly so a long lecture is represented from start to end.
  const limit = whole ? 8 : 6;
  const hits =
    ordered.length <= limit
      ? ordered
      : Array.from(
          { length: limit },
          (_, i) => ordered[Math.floor((i * ordered.length) / limit)],
        );
  const lines = [];
  let lesson;
  for (const s of hits) {
    if (whole && s.lesson !== lesson) {
      lesson = s.lesson;
      lines.push(`【${lesson}】`);
    }
    lines.push(`${clock(s.start)}　${sentences(s.text)[0]}`);
  }
  const partial = ordered.length > hits.length;
  return {
    hits,
    answer:
      (whole ? "這門課的重點" : `「${hits[0].lesson}」的重點`) +
      (partial ? `（從 ${ordered.length} 段字幕中取 ${hits.length} 段）` : "") +
      "\n\n" +
      lines.join("\n"),
  };
}

export function refusal(rows, video) {
  const topics = [
    ...new Set(
      [...rows]
        .sort((a, b) => (b.video === video) - (a.video === video) || a.id - b.id)
        .filter((s) => !s.text.startsWith(s.title))
        .map((s) => s.title),
    ),
  ].slice(0, 4);
  return (
    "課程資料不足以回答這個問題。" +
    (topics.length
      ? "這門課有講到" + topics.map((t) => `「${t}」`).join("") + "，可以換個問法試試。"
      : "請換個關鍵字試試。")
  );
}

export function answerFrom(question, hits) {
  const example = /例子|舉例|例如|舉個例/.test(question);
  const brief = /重點|簡單|整理|白話|摘要/.test(question);
  const compare =
    hits.length === 2 && /差別|差異|不同|比較|區別|差在|還是|vs/i.test(question);
  const parts = hits.map((s, i) => {
    const lines = sentences(s.text);
    let text = s.text;
    if (example) {
      const start = lines.findIndex((line) =>
        /例如|舉例|以.+為例|比方/.test(line),
      );
      if (start >= 0) text = lines.slice(start).join("");
      else if (hits.length === 1)
        text = "這段教材沒有另外列出例子。原文提到「" + s.text + "」";
    } else if (brief) text = lines[0];
    if (hits.length > 1) text = i + 1 + "．" + s.title + "\n" + text;
    return text;
  });
  if (compare)
    return (
      `兩段教材分開說明，先看「${hits[0].title}」，再對照「${hits[1].title}」。\n\n` +
      parts.join("\n\n")
    );
  return parts.join("\n\n");
}
