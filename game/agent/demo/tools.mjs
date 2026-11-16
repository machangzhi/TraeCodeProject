// 第 5 讲 Demo：Function Calling —— 让模型自己决定调用哪个工具
// 场景：站长助理查询文章数据（工具里用假数据，方便直接跑通）
//
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node tools.mjs
//
// 关键流程（每一轮）：
//   请求带 tools 定义 → 模型返回 tool_calls → 你在本地执行 → 追加 role:"tool" 结果 → 再次请求
const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const MAX_ROUNDS = 5;

// ---------- 1. 工具定义：description 决定模型会不会选对 ----------
const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_article_stats",
      description:
        "查询站内文章的统计数据。返回各状态的文章数量。用户问'有多少篇文章''审核进度'时使用。",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            description: "可选，只统计某个状态",
            enum: ["draft", "pending", "approved", "rejected"],
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_articles",
      description:
        "列出文章标题，可按状态过滤。用户想看具体有哪些文章时使用，不要用它查数量。",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            description: "文章状态",
            enum: ["draft", "pending", "approved", "rejected"],
          },
          limit: {
            type: "integer",
            description: "最多返回几条，1 到 10，默认 5",
            minimum: 1,
            maximum: 10,
          },
        },
        required: ["status"],
      },
    },
  },
];

// ---------- 2. 本地实现（真实项目里换成查库 / 调接口） ----------
const MOCK_ARTICLES = [
  { title: "Vue3 响应式原理笔记", status: "approved" },
  { title: "nginx 反代踩坑记录", status: "approved" },
  { title: "前端转 Agent 开发路线", status: "pending" },
  { title: "2048 合并逻辑复盘", status: "draft" },
  { title: "接口鉴权设计", status: "approved" },
  { title: "一次线上事故的复盘", status: "rejected" },
];

const toolImpl = {
  get_article_stats({ status }) {
    const list = status ? MOCK_ARTICLES.filter((a) => a.status === status) : MOCK_ARTICLES;
    const counts = {};
    for (const article of list) counts[article.status] = (counts[article.status] || 0) + 1;
    return { total: list.length, byStatus: counts };
  },

  list_articles({ status, limit = 5 }) {
    const size = Math.min(Math.max(Number(limit) || 5, 1), 10);
    const list = MOCK_ARTICLES.filter((a) => a.status === status);
    return { count: list.length, items: list.slice(0, size).map((a) => a.title) };
  },
};

// ---------- 3. 执行一个 tool_call，任何异常都要变成结果回填给模型 ----------
function runTool(call) {
  const { name, arguments: rawArgs } = call.function;
  console.log(`  → 执行工具 ${name}(${rawArgs})`);

  const impl = toolImpl[name];
  if (!impl) return { error: `未注册的工具：${name}` };

  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return { error: "参数不是合法 JSON，请按 schema 重新调用" };
  }

  try {
    return impl(args);
  } catch (error) {
    return { error: `工具执行失败：${error.message}` };
  }
}

// ---------- 4. 主循环 ----------
async function callModel(messages) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      tools: TOOLS,
      tool_choice: "auto",
      temperature: 0.2,
      max_tokens: 600,
    }),
  });

  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return { message: data.choices[0].message, usage: data.usage };
}

async function chat(messages) {
  let totalTokens = 0;

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    console.log(`\n=== 第 ${round} 轮请求 ===`);
    const { message, usage } = await callModel(messages);
    totalTokens += usage?.total_tokens || 0;

    // 没有工具调用，说明模型认为可以直接回答，循环结束
    if (!message.tool_calls?.length) {
      console.log("[最终回答]", message.content);
      console.log("[累计 token]", totalTokens);
      return message.content;
    }

    // 必须先把 assistant 的 tool_calls 消息入历史，再追加 tool 结果
    messages.push({
      role: "assistant",
      content: message.content || "",
      tool_calls: message.tool_calls,
    });

    // 并行工具调用：这里顺序执行，生产环境可用 Promise.all
    for (const call of message.tool_calls) {
      const result = runTool(call);
      console.log("  ← 结果", JSON.stringify(result));
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }

  throw new Error(`超过 ${MAX_ROUNDS} 轮仍未收敛，主动终止（防止死循环）`);
}

if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

const messages = [
  {
    role: "system",
    content:
      "你是站长助理，负责回答站内文章相关问题。需要数据时调用工具，不要凭空编造数字。" +
      "回答简洁，用中文，必要时分点。",
  },
  { role: "user", content: "现在审核通过了几篇文章？顺便把还没审核的标题列出来。" },
];

await chat(messages);
