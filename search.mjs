// Character bigrams keep Chinese terms searchable without a dictionary.
function terms(text) {
  const result = [];
  for (const [word] of text
    .toLowerCase()
    .matchAll(/[a-z0-9]+|[\p{Script=Han}]+/gu)) {
    if (/^[a-z0-9]/.test(word)) result.push(word);
    else
      for (let i = 1; i < word.length; i++)
        result.push(word.slice(i - 1, i + 1));
  }
  return new Set(
    result.filter(
      (t) =>
        ![
          "什麼",
          "麼是",
          "是什",
          "如何",
          "請問",
          "可以",
          "怎麼",
          "為什",
          "為何",
          "不同",
          "差別",
          "哪些",
          "這個",
          "一個",
          "一下",
          "意思",
          "解釋",
          "介紹",
          "怎樣",
          "舉例",
        ].includes(t),
    ),
  );
}

function scoreSegments(rows, question) {
  const query = terms(question);
  const documents = rows.map((row) => ({
    row,
    words: terms([row.title, row.tags, row.text].join(" ")),
    keywords: terms(row.title + " " + row.tags),
  }));
  const weights = new Map();
  for (const term of query) {
    const frequency = documents.filter((d) => d.words.has(term)).length;
    weights.set(term, 1 + Math.log((documents.length + 1) / (frequency + 1)));
  }
  const matches = documents
    .map(({ row, words, keywords }) => {
      let score = 0;
      const hits = [];
      for (const [term, weight] of weights) {
        if (!words.has(term)) continue;
        if (keywords.has(term)) hits.push(term);
        score += weight * (keywords.has(term) ? 3 : 1);
      }
      return { row, score, hits };
    })
    .filter(
      (m) => m.score > 0 && (m.hits.length || m.score >= 4 || query.size === 1),
    )
    .sort((a, b) => b.score - a.score);
  return matches;
}

export function candidates(rows, question) {
  if (rows.length <= 80) return rows;
  return scoreSegments(rows, question)
    .slice(0, 32)
    .map((match) => match.row);
}

export function retrieve(rows, question) {
  const matches = scoreSegments(rows, question);
  const first = matches[0];
  if (!first) return [];
  const second = matches.find(
    (m) =>
      m.score >= first.score * 0.35 &&
      m.hits.some((t) => !first.hits.includes(t)),
  );
  return (second ? [first, second] : [first])
    .map((m) => m.row)
    .sort((a, b) => a.video - b.video || a.start - b.start);
}
