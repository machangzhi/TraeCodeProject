// 第 7 讲 Demo：三层记忆的最小实现
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node memory.mjs
// 输入 "记住 我偏好用 TypeScript" 会写入长期记忆，下次启动仍然存在（memory.json）
//
// 三层记忆：
//   工作记忆：最近 N 条消息（滑动窗口）
//   摘要记忆：把滑出窗口的旧内容压缩成一段摘要
//   长期记忆：用户偏好等事实，持久化到文件，每次请求注入 system
// 另附一个极简检索：char-bigram 相似度，替代向量检索，够用来理解流程
import fs from "node:fs";
import readline from "node:readline";

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const WINDOW_SIZE = 6; // 工作记忆保留的消息条数
const MEMORY_FILE = new URL("./memory.json", import.meta.url);

// ---------- 长期记忆：读写文件 ----------
function loadFacts() {
  try {
    return JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8"));
  } catch {
    return [];
  }
}

function saveFacts(facts) {
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(facts, null, 2), "utf8");
}

// ---------- 极简检索：用二元字片段算相似度 ----------
function bigrams(text) {
  const s = text.replace(/\s+/g, "").toLowerCase();
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

function retrieve(query, docs, topK = 2) {
  const q = bigrams(query);
  return docs
    .map((doc) => {
      const d = bigrams(doc.text);
      let hit = 0;
      for (const g of q) if (d.has(g)) hit += 1;
      return { ...doc, score: hit };
    })
    .filter((doc) => doc.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

const DOCS = [
  { id: "rule-publish", text: "文章发布规则：普通作者提交后为待审核，管理员发布直接通过；驳回必须填写原因。" },
  { id: "deploy", text: "站点部署：nginx 反向代理 /api/ 到 127.0.0.1:3000，静态文件在 /var/www，服务用 systemd 管理。" },
  { id: "game-2048", text: "2048 游戏：滑动合并相同数字，最高分存在 localStorage，遮罩层用 hidden 属性控制。" },
  { id: "auth", text: "鉴权方案：JWT 放在请求头，用户被冻结或重置密码时 token_version 变化，旧 token 立即失效。" },
];

// ---------- 模型调用 ----------
async function callModel(messages) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.3, max_tokens: 500 }),
  });
  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices[0].message.content;
}

// ---------- 记忆状态 ----------
const window = []; // 工作记忆
let summary = ""; // 摘要记忆
const facts = loadFacts(); // 长期记忆

async function compress() {
  // 窗口超限：把最早的两条压进摘要，然后丢弃
  if (window.length <= WINDOW_SIZE) return;

  const old = window.splice(0, 2);
  const transcript = old.map((m) => `${m.role}: ${m.content}`).join("\n");
  const next = await callModel([
    {
      role: "system",
      content:
        "你是对话摘要器。把内容压缩成一段不超过 80 字的事实摘要，" +
        "只保留目标、约束、结论和未完成事项，丢弃寒暄与过程细节。只输出摘要本身。",
    },
    {
      role: "user",
      content: `已有摘要：${summary || "（空）"}\n新增对话：\n${transcript}\n\n请合并成新的摘要。`,
    },
  ]);
  summary = next.trim();
  console.log(`\n[摘要已更新] ${summary}`);
}

// ---------- 一轮对话 ----------
async function chatOnce(userText) {
  // 用户显式要求记忆：写入长期记忆（真实项目里让模型抽取结构化事实）
  if (userText.startsWith("记住")) {
    const fact = userText.replace(/^记住[，,：:\s]*/, "").trim();
    if (fact) {
      facts.push(fact);
      saveFacts(facts);
      console.log(`[已写入长期记忆] ${fact}`);
    }
    return;
  }

  const hits = retrieve(userText, DOCS);
  if (hits.length) console.log(`[检索命中] ${hits.map((h) => h.id).join(", ")}`);

  const system =
    "你是站长助理，回答简洁、用中文。\n" +
    (facts.length ? `已知用户信息：\n- ${facts.join("\n- ")}\n` : "") +
    (summary ? `此前对话摘要：${summary}\n` : "") +
    (hits.length ? `相关资料：\n${hits.map((h) => `[${h.id}] ${h.text}`).join("\n")}\n` : "");

  window.push({ role: "user", content: userText });
  const answer = await callModel([{ role: "system", content: system }, ...window]);
  window.push({ role: "assistant", content: answer });

  await compress();
  console.log(`\n助理：${answer}\n`);
}

// ---------- 交互 ----------
if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

console.log("站长助理（三层记忆 Demo）。输入 exit 退出，输入「记住 xxx」写入长期记忆。\n");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.on("line", async (line) => {
  const text = line.trim();
  if (!text) return rl.prompt();
  if (text === "exit") return rl.close();

  try {
    await chatOnce(text);
  } catch (error) {
    console.log("[出错]", error.message);
  }
  rl.prompt();
});

rl.prompt();
