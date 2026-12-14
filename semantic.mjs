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
async function closest(question, items) {
  const query = await embed(question);
  let score = -1,
    id;
  for (const [key, text] of items) {
    const vector = await embed(text);
    const similarity = query.reduce((total, x, i) => total + x * vector[i], 0);
    if (similarity > score) {
      score = similarity;
      id = key;
    }
  }
  return { score, id };
}
export const rank = (rows, question) =>
  closest(
    question,
    rows.map((row) => [row.id, row.title + "。" + row.text]),
  );
export const similar = (questions, question) =>
  closest(
    question,
    questions.map((q) => [q, q]),
  );
