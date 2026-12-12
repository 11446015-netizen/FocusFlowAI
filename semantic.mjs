import { pipeline } from "@huggingface/transformers";
const encoder = await pipeline(
  "feature-extraction",
  "Xenova/bge-small-zh-v1.5",
  { dtype: "q8", session_options: { intraOpNumThreads: 2 } },
);
const cache = new Map();
async function embed(text) {
  if (cache.has(text)) return cache.get(text);
  const { data } = await encoder(text.slice(0, 400), {
    pooling: "cls",
    normalize: true,
  });
  if (cache.size >= 1200) cache.delete(cache.keys().next().value);
  cache.set(text, data);
  return data;
}
export async function rank(rows, question) {
  const query = await embed(question);
  let score = -1,
    id;
  for (const row of rows) {
    const vector = await embed(row.title + "。" + row.text);
    const similarity = query.reduce((total, x, i) => total + x * vector[i], 0);
    if (similarity > score) {
      score = similarity;
      id = row.id;
    }
  }
  return { score, id };
}
