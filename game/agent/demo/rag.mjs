// 第 10 讲 Demo：RAG 工程化 —— 切分、召回、引用
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node rag.mjs
//      node rag.mjs "文章被冻结的用户还能发布吗"
//
// 五个环节：
//   1. 采集：读 docs.json（可换成你自己的笔记导出）
//   2. 切分：按段落聚合 + 尾部重叠，每块带元数据
//   3. 索引：本讲用 bigram 相似度代替向量，接口保持一致
//   4. 召回：topK + 分数阈值，防止硬塞无关内容
//   5. 生成：只依据资料、强制引用编号、资料不足要拒答
import fs from "node:fs";

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const CHUNK_SIZE = 160; // 每块目标字数
const CHUNK_OVERLAP = 40; // 相邻块重叠，避免切断上下文
const TOP_K = 3;
const MIN_SCORE = 0.10; // 低于这个分数视为没命中

const rawDocs = JSON.parse(fs.readFileSync(new URL("./docs.json", import.meta.url), "utf8"));

// ---------- 1. 切分 ----------
function chunkDoc(doc) {
  const paragraphs = doc.content.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const pieces = [];
  let current = "";

  for (const para of paragraphs) {
    if (current && current.length + para.length > CHUNK_SIZE) {
      pieces.push(current);
      // 用上一块的尾部做重叠，保证跨段的语义不断裂
      current = current.slice(-CHUNK_OVERLAP);
    }
    current += (current ? "\n" : "") + para;
  }
  if (current.trim()) pieces.push(current);

  return pieces.map((text, index) => ({
    id: `${doc.id}#${index + 1}`, // 引用要能溯源到具体块
    docId: doc.id,
    title: doc.title,
    text: text.trim(),
  }));
}

const chunks = rawDocs.flatMap(chunkDoc);
console.log(`[索引] ${rawDocs.length} 篇文档 → ${chunks.length} 个块`);

// ---------- 2. 检索 ----------
function bigrams(text) {
  const s = text.replace(/[\s，。、；：？！,.]/g, "").toLowerCase();
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

function score(querySet, text) {
  const d = bigrams(text);
  let hit = 0;
  for (const g of querySet) if (d.has(g)) hit += 1;
  // 归一化，避免长块靠长度获得不公平优势
  return hit / Math.sqrt(querySet.size * d.size || 1);
}

function retrieve(query) {
  const q = bigrams(query);
  return chunks
    .map((chunk) => ({ ...chunk, score: score(q, chunk.text) }))
    .filter((chunk) => chunk.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);
}

// ---------- 3. 生成 ----------
async function answer(query, hits) {
  if (!hits.length) {
    return "资料库中没有找到相关内容，我不能凭空回答。建议换个关键词，或补充文档后重试。";
  }

  const context = hits
    .map((hit, index) => `[${index + 1}] 《${hit.title}》(${hit.id})\n${hit.text}`)
    .join("\n\n");

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      max_tokens: 500,
      messages: [
        {
          role: "system",
          content: `你是站内知识助手。规则：
1. 只能使用提供的资料回答，不得编造资料以外的内容。
2. 每个结论后面标注来源编号，如 [1]。
3. 资料不足以回答时，直接说"资料未覆盖"，不要推测。`,
        },
        { role: "user", content: `资料：\n${context}\n\n问题：${query}` },
      ],
    }),
  });

  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices[0].message.content;
}

// ---------- 主流程 ----------
if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

const query = process.argv[2] || "文章被冻结的用户还能发布吗？驳回原因有什么要求？";
const hits = retrieve(query);

console.log("\n[召回结果]");
hits.forEach((hit, index) => {
  console.log(`  [${index + 1}] ${hit.id} 分数=${hit.score.toFixed(3)} ${hit.title}`);
  console.log(`      ${hit.text.slice(0, 60).replace(/\n/g, " ")}...`);
});

const reply = await answer(query, hits);
console.log("\n[回答]\n" + reply);

// 引用溯源：把实际用到的块列出来，方便核对，避免"看起来有引用其实没有"
console.log("\n[本次使用的资料来源]");
hits.forEach((hit) => console.log(`  ${hit.id} ← 《${hit.title}》`));
