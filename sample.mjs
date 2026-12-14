import { answerFrom } from "./conversation.mjs";

// Fictional classmates make the teacher and admin charts readable in a new classroom.
// Each question is [days ago, text, cited segments]. Numbers are positions in the first lesson.
const classmates = [
  {
    name: "示範同學 小宇",
    email: "demo.yu@example.com",
    watch: [78, 66],
    asks: [
      [0, "主鍵和外鍵有什麼差別？", [2, 3]],
      [1, "INNER JOIN 是什麼？", ["資料表連接"]],
    ],
  },
  {
    name: "示範同學 若涵",
    email: "demo.han@example.com",
    watch: [78, 20],
    asks: [
      [1, "主鍵跟外鍵差在哪裡？", [2, 3]],
      [3, "多對多關係要怎麼設計？", [4]],
    ],
  },
  {
    name: "示範同學 承恩",
    email: "demo.en@example.com",
    watch: [41, 0],
    asks: [
      [2, "主鍵可以是空值嗎？", [2]],
      [2, "期中考範圍到哪裡？", []],
    ],
  },
  {
    name: "示範同學 品妤",
    email: "demo.pin@example.com",
    watch: [78, 78],
    asks: [
      [0, "為什麼要做正規化？", [5]],
      [4, "外鍵和主鍵的關係？", [2, 3]],
      [5, "期中考範圍到哪裡？", []],
    ],
  },
  {
    name: "示範同學 冠廷",
    email: "demo.ting@example.com",
    watch: [12, 0],
    asks: [[6, "JOIN 怎麼用？", ["資料表連接"]]],
  },
];

export function seedClassmates({ run, all, qa }, space, course) {
  const rows = qa.segments(course);
  const videos = all(
    "SELECT id,src FROM videos WHERE course=? AND src IN ('/0.mp4','/1.mp4') ORDER BY src",
    course,
  );
  const first = rows
    .filter((s) => s.video === videos[0]?.id)
    .sort((a, b) => a.start - b.start);
  const find = (key) =>
    typeof key === "number" ? first[key] : rows.find((s) => s.title === key);
  const now = Math.floor(Date.now() / 1000);
  for (const person of classmates) {
    const id = run(
      "INSERT INTO users(space,name,email,role,origin,created) VALUES(?,?,?,'學生','sample',?)",
      space,
      person.name,
      person.email,
      now - 10 * 86400,
    );
    run("INSERT INTO enrollments VALUES(?,?)", course, id);
    person.watch.forEach((position, i) => {
      if (position && videos[i])
        run(
          "INSERT INTO progress(student,video,position,done,updated) VALUES(?,?,?,?,?)",
          id,
          videos[i].id,
          position,
          +(position >= 63),
          now - person.asks[0][0] * 86400 - 600,
        );
    });
    for (const [days, question, keys] of person.asks) {
      const hits = keys.map(find);
      if (hits.some((s) => !s)) continue;
      run(
        "INSERT INTO questions(student,course,thread,question,answer,citations,created,state) VALUES(?,?,?,?,?,?,?,?)",
        id,
        course,
        "sample-" + id + "-" + days,
        question,
        hits.length
          ? answerFrom(question, hits)
          : "課程資料不足以回答這個問題。",
        JSON.stringify(hits),
        now - days * 86400 - 300,
        hits.length ? "answered" : "refused",
      );
    }
  }
}
