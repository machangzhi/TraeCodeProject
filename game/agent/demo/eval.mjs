// 第 11 讲 Demo：评测 + 重试 + trace，一条链路把稳定性做成可量化
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node eval.mjs
//
// 做三件事：
//   1. 评测：跑一组带期望值的用例，算通过率、引用正确率、拒答准确率
//   2. 重试：只对可重试错误做指数退避，参数错误不重试
//   3. trace：把每次调用写进 trace.jsonl，事后能复盘
import fs from "node:fs";

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const RUN_ID = `run-${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}`;
const MAX_RETRIES = 2;

// ---------- trace：只追加，不覆盖 ----------
const traceFile = new URL("./trace.jsonl", import.meta.url);
function trace(entry) {
  fs.appendFileSync(traceFile, JSON.stringify({ runId: RUN_ID, ts: new Date().toISOString(), ...entry }) + "\n");
}

// ---------- 可重试错误 ----------
class RetryableError extends Error {}

async function callModel(messages, maxTokens = 400) {
  const started = Date.now();
  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0.2, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) {
      const body = (await res.text()).slice(0, 160);
      // 429 与 5xx 是暂时性问题，值得重试；4xx（除 429）是我们的请求有问题，重试没用
      if (res.status === 429 || res.status >= 500) throw new RetryableError(`${res.status}: ${body}`);
      throw new Error(`${res.status}: ${body}`);
    }

    const data = await res.json();
    const tokens = data.usage?.total_tokens || 0;
    trace({ type: "llm", ms: Date.now() - started, tokens, status: "ok" });
    return { text: data.choices[0].message.content, tokens, ms: Date.now() - started };
  } catch (error) {
    trace({ type: "llm", ms: Date.now() - started, status: "err", error: error.message });
    throw error;
  }
}

async function withRetry(fn) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      const retryable =
        error instanceof RetryableError ||
        error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        error instanceof TypeError; // 网络层错误
      if (!retryable || attempt > MAX_RETRIES) throw error;

      // 指数退避 + 抖动，避免所有请求同时重试把服务再打垮
      const delay = 600 * 2 ** (attempt - 1) + Math.round(Math.random() * 300);
      trace({ type: "retry", attempt, delay, error: error.message });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

// ---------- 被测系统：极简 RAG（复用了第 10 讲的思路） ----------
const docs = JSON.parse(fs.readFileSync(new URL("./docs.json", import.meta.url), "utf8"));

function bigrams(text) {
  const s = text.replace(/[\s，。、；：？！,.]/g, "").toLowerCase();
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

function retrieve(query, topK = 3, minScore = 0.1) {
  const q = bigrams(query);
  const chunks = docs.flatMap((doc) =>
    doc.content.split(/\n+/).filter(Boolean).map((text, i) => ({
      id: `${doc.id}#${i + 1}`,
      title: doc.title,
      text,
    }))
  );
  return chunks
    .map((c) => {
      const d = bigrams(c.text);
      let hit = 0;
      for (const g of q) if (d.has(g)) hit += 1;
      return { ...c, score: hit / Math.sqrt(q.size * d.size || 1) };
    })
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

async function answerQuestion(question) {
  const started = Date.now();
  const hits = retrieve(question);
  if (!hits.length) {
    trace({ type: "qa", ms: Date.now() - started, status: "refuse", tokens: 0 });
    return { answer: "资料库未覆盖这个问题，无法回答。", sources: [], tokens: 0 };
  }

  const context = hits.map((h, i) => `[${i + 1}] 《${h.title}》(${h.id})\n${h.text}`).join("\n\n");
  const { text, tokens } = await withRetry(() =>
    callModel([
      {
        role: "system",
        content:
          "只能依据资料回答，每个结论标注来源编号如 [1]，" +
          "资料不足时直接说\"资料未覆盖\"，不得编造。",
      },
      { role: "user", content: `资料：\n${context}\n\n问题：${question}` },
    ])
  );

  trace({ type: "qa", ms: Date.now() - started, status: "ok", tokens, citations: hits.length });
  return { answer: text, sources: hits.map((h) => h.id), tokens };
}

// ---------- 评测集：真实问题 + 期望要点 + 拒答样本 ----------
const CASES = [
  { id: "q1", question: "文章被冻结的用户还能发布吗？", mustContain: ["不能", "冻结"], expectRefusal: false },
  { id: "q2", question: "驳回原因有什么要求？", mustContain: ["必填", "200"], expectRefusal: false },
  { id: "q3", question: "静态资源为什么必须带版本参数？", mustContain: ["缓存", "版本"], expectRefusal: false },
  { id: "q4", question: "普通作者发布文章后是什么状态？", mustContain: ["pending"], expectRefusal: false },
  { id: "q5", question: "后台服务怎么管理？", mustContain: ["systemd"], expectRefusal: false },
  { id: "q6", question: "重置密码后旧 token 会怎样？", mustContain: ["失效"], expectRefusal: false },
  { id: "q7", question: "2048 在手机上怎么操作？", mustContain: ["pointer"], expectRefusal: false },
  { id: "q8", question: "今天上海天气怎么样？", mustContain: [], expectRefusal: true },
];

function scoreCase(testCase, result) {
  const problems = [];
  const answer = result.answer || "";

  if (testCase.expectRefusal) {
    if (!/未覆盖|无法回答|没有找到/.test(answer)) problems.push("没有正确拒答");
  } else {
    for (const word of testCase.mustContain) {
      if (!answer.toLowerCase().includes(word.toLowerCase())) problems.push(`缺少要点「${word}」`);
    }
  }

  // 引用校验：回答里出现的编号，不能超过本次实际提供的资料条数
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const invalid = cited.filter((n) => n < 1 || n > result.sources.length);
  if (invalid.length) problems.push(`引用了不存在的来源 ${invalid.join(",")}`);

  return problems;
}

// ---------- 跑评测 ----------
if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

console.log(`[评测开始] runId=${RUN_ID} 用例数=${CASES.length}\n`);

const rows = [];
for (const testCase of CASES) {
  try {
    const result = await answerQuestion(testCase.question);
    const problems = scoreCase(testCase, result);
    rows.push({
      id: testCase.id,
      question: testCase.question,
      pass: problems.length === 0,
      problems,
      tokens: result.tokens,
      answer: result.answer,
    });
  } catch (error) {
    rows.push({ id: testCase.id, question: testCase.question, pass: false, problems: [`异常：${error.message}`], tokens: 0, answer: "" });
  }
}

const passed = rows.filter((r) => r.pass).length;
const totalTokens = rows.reduce((sum, r) => sum + r.tokens, 0);

console.log("[逐条结果]");
for (const row of rows) {
  console.log(`  ${row.pass ? "PASS" : "FAIL"}  ${row.id}  ${row.question}`);
  if (!row.pass) console.log(`        原因：${row.problems.join("；")}`);
}

console.log("\n[汇总]");
console.log(`  通过率：${passed}/${rows.length} = ${((passed / rows.length) * 100).toFixed(1)}%`);
console.log(`  总 token：${totalTokens}（平均 ${(totalTokens / rows.length).toFixed(0)}/题）`);
console.log(`  trace：trace.jsonl（runId=${RUN_ID}）`);

// 报告落盘，作为回归基线；下次改动 prompt 后重跑，对比通过率
fs.writeFileSync(
  new URL("./eval-report.json", import.meta.url),
  JSON.stringify({ runId: RUN_ID, passed, total: rows.length, totalTokens, rows }, null, 2),
  "utf8"
);

if (passed < rows.length) {
  console.log("\n[结论] 存在失败用例，不建议直接上线；先看是召回问题还是回答约束问题。");
}
