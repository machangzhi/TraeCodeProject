// 第 8 讲 Demo：Plan & Execute —— 先规划，再逐步执行
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node planner.mjs
//      node planner.mjs "整理待审核文章，写一份审核清单"
//
// 两个阶段：
//   1. 规划：模型把目标拆成 JSON 步骤（含风险标记）
//   2. 执行：逐步跑，每步一个小 Agent 循环；高风险步骤停下来等人工确认
import readline from "node:readline/promises";

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const MAX_STEPS_PER_TASK = 3; // 单个步骤内部最多几轮工具调用
const MAX_TOTAL_STEPS = 6; // 整个计划最多几步

const ARTICLES = [
  { title: "Vue3 响应式原理笔记", status: "approved", tag: "前端", digest: "讲 ref/reactive 与依赖收集。" },
  { title: "nginx 反代踩坑记录", status: "approved", tag: "运维", digest: "记录 proxy_pass 与缓存头的坑。" },
  { title: "前端转 Agent 开发路线", status: "pending", tag: "AI", digest: "14 讲转型路线与产出物。" },
  { title: "2048 合并逻辑复盘", status: "draft", tag: "游戏", digest: "动画时序与合并判定。" },
  { title: "接口鉴权设计", status: "approved", tag: "后端", digest: "JWT 与 token_version 失效机制。" },
];

const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_articles",
      description: "按状态或关键词查询文章，返回标题、状态与摘要。",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "pending", "approved", "rejected"] },
          keyword: { type: "string", description: "标题关键词，可省略" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_article_detail",
      description: "按标题获取文章摘要正文，用于阅读具体内容。",
      parameters: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "publish_article",
      description: "发布指定文章。写操作，执行前需要人工确认。",
      parameters: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
      },
    },
  },
];

const toolImpl = {
  search_articles({ status, keyword }) {
    let list = ARTICLES;
    if (status) list = list.filter((a) => a.status === status);
    if (keyword) list = list.filter((a) => a.title.includes(keyword));
    return {
      count: list.length,
      items: list.slice(0, 8).map((a) => `${a.title}（${a.status}）：${a.digest}`),
    };
  },
  get_article_detail({ title }) {
    const hit = ARTICLES.find((a) => a.title === title);
    return hit ? { title: hit.title, status: hit.status, digest: hit.digest } : { error: "未找到该文章" };
  },
  publish_article({ title }) {
    return { status: "need_confirm", action: "publish", title };
  },
};

async function callModel(messages, { tools = true, json = false } = {}) {
  const body = {
    model: MODEL,
    messages,
    temperature: 0.2,
    max_tokens: 800,
  };
  if (tools) {
    body.tools = TOOLS;
    body.tool_choice = "auto";
  }
  if (json) body.response_format = { type: "json_object" };

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices[0].message;
}

// ---------- 阶段一：规划 ----------
async function makePlan(goal) {
  const message = await callModel(
    [
      {
        role: "system",
        content: `你是任务规划器。把用户目标拆成 2 到 ${MAX_TOTAL_STEPS} 个可独立执行的步骤。

只输出 JSON：
{"steps":[{"id":1,"goal":"这一步要做什么","risk":"low"}]}

规则：
1. 每个步骤只做一件事，动词开头，写清楚要产出什么。
2. 依赖前一步结果时，在 goal 里写明"基于上一步结果"。
3. 涉及发布、删除、修改线上内容的步骤，risk 填 "high"。
4. 不要写"分析""思考"这种没有产出的步骤。`,
      },
      { role: "user", content: "目标：" + goal },
    ],
    { tools: false, json: true }
  );

  const plan = JSON.parse(message.content);
  if (!Array.isArray(plan.steps) || !plan.steps.length) throw new Error("规划器没有给出有效步骤");
  return plan.steps.slice(0, MAX_TOTAL_STEPS).map((step, index) => ({
    id: index + 1,
    goal: String(step.goal || ""),
    risk: step.risk === "high" ? "high" : "low",
  }));
}

// ---------- 阶段二：执行单个步骤（内部是一个小 Agent 循环） ----------
async function runStep(step, priorResults) {
  const messages = [
    {
      role: "system",
      content:
        "你在执行一个多步计划中的单步任务。只完成当前这一步，不要越界做其他步骤。\n" +
        "需要数据时调用工具；拿到足够信息就给出简洁结论。\n" +
        (priorResults.length
          ? "已完成步骤的结果：\n" + priorResults.map((r, i) => `${i + 1}. ${r}`).join("\n")
          : ""),
    },
    { role: "user", content: `当前步骤：${step.goal}` },
  ];

  for (let round = 1; round <= MAX_STEPS_PER_TASK; round += 1) {
    const message = await callModel(messages);
    if (!message.tool_calls?.length) return message.content || "（无输出）";

    messages.push({
      role: "assistant",
      content: message.content || "",
      tool_calls: message.tool_calls,
    });

    for (const call of message.tool_calls) {
      const { name, arguments: rawArgs } = call.function;
      let result;
      try {
        const args = JSON.parse(rawArgs || "{}");
        const impl = toolImpl[name];
        result = impl ? impl(args) : { error: `未注册工具：${name}` };
      } catch (error) {
        result = { error: `工具失败：${error.message}` };
      }
      console.log(`  [工具] ${name} ${rawArgs} → ${JSON.stringify(result).slice(0, 120)}`);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }

  return "（该步骤达到工具调用上限，未给出结论）";
}

// ---------- 主流程 ----------
async function main(goal) {
  console.log("=== 阶段一：规划 ===");
  const steps = await makePlan(goal);
  steps.forEach((s) => console.log(`  ${s.id}. [${s.risk}] ${s.goal}`));

  // 风险检查：有 high 步骤就要求确认，避免模型自主执行危险操作
  const risky = steps.filter((s) => s.risk === "high");
  if (risky.length) {
    console.log(`\n[需要确认] 计划包含 ${risky.length} 个高风险步骤：`);
    risky.forEach((s) => console.log(`  - ${s.goal}`));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question("继续执行？(y/N) ");
    rl.close();
    if (answer.trim().toLowerCase() !== "y") {
      console.log("已取消执行，计划保留。");
      return;
    }
  }

  console.log("\n=== 阶段二：执行 ===");
  const results = [];
  for (const step of steps) {
    console.log(`\n--- 步骤 ${step.id}/${steps.length}: ${step.goal} ---`);
    const output = await runStep(step, results);
    results.push(`步骤${step.id}（${step.goal}）结果：${output}`);
    console.log("[结论]", output); // 每步结果都传给后续步骤，这是多步任务的关键
  }

  console.log("\n=== 阶段三：汇总 ===");
  const summary = await callModel(
    [
      { role: "system", content: "把多步执行结果汇总成一段给用户看的结论，中文，不超过 6 句。" },
      {
        role: "user",
        content: `原始目标：${goal}\n\n${results.join("\n")}\n\n请汇总，并明确列出需要人工处理的事项。`,
      },
    ],
    { tools: false }
  );
  console.log(summary.content);
}

if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

const goal = process.argv[2] || "看一下待审核的文章，整理给审核人的检查清单，不要直接发布。";
main(goal).catch((error) => console.log("[已终止]", error.message));
