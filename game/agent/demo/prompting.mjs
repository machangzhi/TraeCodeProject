// 第 4 讲 Demo：让模型稳定吐出可解析的结构化结果
// 场景：站长助理的"文章分析器" —— 输入正文，输出摘要 + 标签 + 是否需要人工复核
//
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node prompting.mjs
//
// 这份脚本演示四件事：
// 1. system prompt 的分段写法（身份 / 规则 / 输出格式）
// 2. response_format: json_object 强约束
// 3. 解析后的本地校验（字段、枚举、长度）
// 4. 校验失败时把错误反馈给模型，重试一次
const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const ALLOWED_TAGS = ["前端", "后端", "AI", "运维", "游戏", "随笔"];

const SYSTEM_PROMPT = `# 身份
你是"站长助理"的内容分析器，负责把文章正文转成结构化元数据。

# 任务
阅读用户给出的正文，抽取摘要、标签，并判断是否需要人工复核。

# 规则
1. 只依据正文内容，不得编造正文中不存在的信息。
2. summary 必须是一句完整的话，不超过 60 个汉字。
3. tags 返回 2 到 4 个，只能从这个枚举中选择：${ALLOWED_TAGS.join("、")}。
4. 正文信息不足以概括时，confidence 设为 "low"，needReview 设为 true。
5. 只输出 JSON 对象，不要输出解释、前后缀或 markdown 代码块标记。

# 输出格式
{
  "summary": "string，不超过 60 字",
  "tags": ["枚举值"],
  "confidence": "high" | "low",
  "needReview": true | false
}`;

const SAMPLE = `
最近把笔记模块的后台重做了一遍。前端还是 Vue，后端是 Node + MySQL，部署在
一台云服务器上，nginx 反代 /api/。这次主要加了三个东西：文章发布要管理员审批、
管理员可以给用户重置密码、以及注册需要邀请码。审核用四个状态表示，
驳回时必须填原因，重新提交会清掉驳回记录。
`;

// 模型有时仍会用 markdown 包裹 JSON，解析前先去掉围栏
function parseLoose(text) {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function validate(obj) {
  const errors = [];

  if (typeof obj.summary !== "string" || !obj.summary.trim()) {
    errors.push("summary 缺失或不是字符串");
  } else if (obj.summary.trim().length > 60) {
    errors.push("summary 超过 60 个字符");
  }

  if (!Array.isArray(obj.tags) || obj.tags.length === 0) {
    errors.push("tags 必须是非空数组");
  } else if (obj.tags.length < 2 || obj.tags.length > 4) {
    errors.push("tags 数量必须是 2 到 4 个");
  } else if (obj.tags.some((tag) => !ALLOWED_TAGS.includes(tag))) {
    errors.push("tags 含非法枚举值：" + obj.tags.filter((t) => !ALLOWED_TAGS.includes(t)).join(","));
  }

  if (!["high", "low"].includes(obj.confidence)) {
    errors.push('confidence 必须是 "high" 或 "low"');
  }

  if (typeof obj.needReview !== "boolean") {
    errors.push("needReview 必须是布尔值");
  }

  return errors;
}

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
      temperature: 0.2,
      max_tokens: 400,
      response_format: { type: "json_object" },
    }),
  });

  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return { content: data.choices[0].message.content, usage: data.usage };
}

async function analyze(text) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: "正文如下：\n" + text },
  ];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const { content, usage } = await callModel(messages);
    console.log(`\n[第 ${attempt} 次] 原始输出：\n${content}`);
    console.log("[用量]", usage);

    let parsed;
    try {
      parsed = parseLoose(content);
    } catch {
      // 解析失败也是一类错误，同样把反馈交给模型
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: "上面的输出不是合法 JSON。请只输出一个 JSON 对象，不要任何额外文字。",
      });
      continue;
    }

    const errors = validate(parsed);
    if (!errors.length) return parsed;

    console.log("[校验失败]", errors);
    messages.push({ role: "assistant", content });
    messages.push({
      role: "user",
      content: `上面的结果有问题：${errors.join("；")}。请修正后重新输出完整 JSON。`,
    });
  }

  throw new Error("两次尝试仍未返回合法结果，交给人工处理");
}

if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

const result = await analyze(SAMPLE);
console.log("\n[最终结果]", result);
