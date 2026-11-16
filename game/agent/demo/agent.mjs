// 第 6 讲 Demo：不用任何框架，手写一个 Agent 循环
// 场景：站长助理，能查数据、检索文章，遇到写操作要求人工确认
//
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node agent.mjs
//     也可以带上目标：node agent.mjs "帮我统计审核情况，并找出关于 nginx 的文章"
//
// 一个 Agent 只需要四样东西：
//   1. 决策（模型）  2. 工具  3. 循环  4. 停止条件与预算
const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const MAX_STEPS = 6; // 最多几轮"思考 + 行动"
const TOKEN_BUDGET = 8000; // 整个任务允许消耗的 token
const MAX_REPEAT = 2; // 同一动作重复几次就判定为死循环

const ARTICLES = [
  { title: "Vue3 响应式原理笔记", status: "approved", tag: "前端" },
  { title: "nginx 反代踩坑记录", status: "approved", tag: "运维" },
  { title: "前端转 Agent 开发路线", status: "pending", tag: "AI" },
  { title: "2048 合并逻辑复盘", status: "draft", tag: "游戏" },
  { title: "接口鉴权设计", status: "approved", tag: "后端" },
];

// ---------- 工具定义 ----------
const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_article_stats",
      description: "统计文章数量，按状态分组。用户问数量、进度时用它，不要用它列标题。",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "pending", "approved", "rejected"] },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_articles",
      description: "按关键词在标题中搜索文章，返回匹配的标题与状态。",
      parameters: {
        type: "object",
        properties: {
          keyword: { type: "string", description: "搜索关键词，例如 nginx" },
        },
        required: ["keyword"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_articles",
      description: "按状态列出文章标题，用户想看某状态下的具体文章时使用。",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "pending", "approved", "rejected"] },
          limit: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: ["status"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "publish_article",
      description: "把草稿发布上线。这是写操作，会改变站点内容，执行前必须让用户确认。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "要发布的文章标题" },
        },
        required: ["title"],
      },
    },
  },
];

const toolImpl = {
  get_article_stats({ status }) {
    const list = status ? ARTICLES.filter((a) => a.status === status) : ARTICLES;
    const byStatus = {};
    for (const a of list) byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    return { total: list.length, byStatus };
  },

  search_articles({ keyword }) {
    const key = String(keyword || "").toLowerCase();
    const hits = ARTICLES.filter((a) => a.title.toLowerCase().includes(key));
    return { count: hits.length, items: hits.map((a) => `${a.title}（${a.status}）`) };
  },

  list_articles({ status, limit = 5 }) {
    const size = Math.min(Math.max(Number(limit) || 5, 1), 10);
    const items = ARTICLES.filter((a) => a.status === status).slice(0, size);
    return { count: items.length, items: items.map((a) => a.title) };
  },

  publish_article({ title }) {
    // 写操作：不真正执行，只返回待确认状态，由前端弹窗给用户决定
    return { status: "need_confirm", action: "publish", title };
  },
};

// ---------- Agent 骨架 ----------
class Agent {
  constructor(systemPrompt) {
    this.messages = [{ role: "system", content: systemPrompt }];
    this.usedTokens = 0;
    this.actions = [];
  }

  async callModel() {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: this.messages,
        tools: TOOLS,
        tool_choice: "auto",
        temperature: 0.2,
        max_tokens: 600,
      }),
    });

    if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    this.usedTokens += data.usage?.total_tokens || 0;
    return data.choices[0].message;
  }

  execute(call) {
    const { name, arguments: rawArgs } = call.function;
    const impl = toolImpl[name];
    if (!impl) return { error: `未注册的工具：${name}` };

    let args;
    try {
      args = JSON.parse(rawArgs || "{}");
    } catch {
      return { error: "参数不是合法 JSON" };
    }

    // 重复动作检测：同一个工具 + 同样的参数反复出现，多半是模型陷入循环
    const signature = `${name}:${JSON.stringify(args)}`;
    const repeated = this.actions.filter((s) => s === signature).length;
    if (repeated >= MAX_REPEAT) {
      throw new Error(`检测到重复动作 ${MAX_REPEAT} 次，终止以防死循环：${signature}`);
    }
    this.actions.push(signature);

    try {
      return impl(args);
    } catch (error) {
      return { error: `工具执行失败：${error.message}` };
    }
  }

  async run(goal) {
    this.messages.push({ role: "user", content: goal });

    for (let step = 1; step <= MAX_STEPS; step += 1) {
      // 停止条件：轮数、token 预算
      if (this.usedTokens > TOKEN_BUDGET) {
        throw new Error(`token 预算超限（${this.usedTokens} > ${TOKEN_BUDGET}），已终止`);
      }

      console.log(`\n--- 第 ${step} 步 ---`);
      const message = await this.callModel();
      console.log("[累计 token]", this.usedTokens);

      // 停止条件：模型不再调工具，说明任务完成
      if (!message.tool_calls?.length) {
        console.log("[完成]", message.content);
        return message.content;
      }

      if (message.content) console.log("[思考]", message.content.trim());
      this.messages.push({
        role: "assistant",
        content: message.content || "",
        tool_calls: message.tool_calls,
      });

      for (const call of message.tool_calls) {
        console.log(`[行动] ${call.function.name}(${call.function.arguments})`);
        const result = this.execute(call);
        console.log("[观察]", JSON.stringify(result));
        this.messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }
    }

    throw new Error(`达到最大步数 ${MAX_STEPS} 仍未完成，终止`);
  }
}

const SYSTEM_PROMPT = `# 身份
你是站长助理，能查询站内文章数据。

# 工作方式
先想清楚需要什么信息，再调用工具；拿到结果后判断是否足够，不够就继续查，够了就直接回答。
每一步只做一件事，不要重复调用同样的工具和参数。

# 规则
1. 数字必须来自工具结果，不得编造。
2. 发布等写操作只能发起请求，不要声称已完成，必须提示用户确认。
3. 用户目标无法完成时，如实说明并给出建议。`;

if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

const goal = process.argv[2] || "现在各状态文章分别有多少？再帮我找找关于 nginx 的文章。";
const agent = new Agent(SYSTEM_PROMPT);

try {
  await agent.run(goal);
} catch (error) {
  console.log("\n[已终止]", error.message);
}
