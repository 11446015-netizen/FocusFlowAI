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
  const pair = turns.find((t) => t.length > 1) || [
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
    return pair;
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

export function answerFrom(question, hits) {
  if (!hits.length) return "課程資料不足以回答這個問題。請換個關鍵字試試。";
  const example = /例子|舉例|例如|舉個例/.test(question);
  const brief = /重點|簡單|整理|白話|摘要/.test(question);
  return hits
    .map((s, i) => {
      const sentences = s.text.split(/(?<=[。！？])/).filter(Boolean);
      let text = s.text;
      if (example) {
        const start = sentences.findIndex((line) =>
          /例如|舉例|以.+為例|比方/.test(line),
        );
        if (start >= 0) text = sentences.slice(start).join("");
        else if (hits.length === 1)
          text = "這段教材沒有另外列出例子。原文提到「" + s.text + "」";
      } else if (brief) text = sentences[0];
      if (hits.length > 1) text = i + 1 + "．" + s.title + "\n" + text;
      return text;
    })
    .join("\n\n");
}
