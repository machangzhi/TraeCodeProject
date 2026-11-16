// 站长助理：流式对话 + 只读工具 + 发布确认
const express = require("express");
const crypto = require("crypto");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const WINDOW = 10;            // 会话内保留最近多少条消息
const MAX_STEPS = 4;          // 单轮最多几次工具调用
const TOKEN_BUDGET = 10000;   // 单会话 token 上限
const SESSION_TTL = 30 * 60 * 1000;
const CONFIRM_TTL = 5 * 60 * 1000;

const sessions = new Map(); // sessionId -> { messages, usedTokens, pendings, expiresAt }

function getSession(id) {
  const now = Date.now();
  let session = sessions.get(id);
  if (!session || session.expiresAt < now) {
    session = { messages: [], usedTokens: 0, pendings: new Map(), expiresAt: now + SESSION_TTL };
    sessions.set(id, session);
  }
  session.expiresAt = now + SESSION_TTL;
  return session;
}

// 定期清理过期会话，避免内存无限增长
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expiresAt < now) sessions.delete(id);
  }
}, 5 * 60 * 1000).unref();

// ---------- 工具定义 ----------
// 描述按角色区分：作者看到的是"提交审核"，管理员看到的是"直接发布"
function buildTools(user) {
  const isAdmin = user.role === "admin";
  return [
  {
    type: "function",
    function: {
      name: "search_articles",
      description: "按状态或标题关键词查询文章，返回 id、标题、状态。只能看到本人有权查看的文章。",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "pending", "approved", "rejected"] },
          keyword: { type: "string", description: "标题关键词" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stats",
      description: "统计各状态的文章数量。",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "publish_article",
      description: isAdmin
        ? "审核通过并发布指定文章，发布后在前台可见。写操作，必须由用户确认后才执行。"
        : "把指定的草稿文章提交审核（不是直接上线，管理员审核通过后才发布）。写操作，必须由用户确认后才执行。",
      parameters: {
        type: "object",
        properties: { id: { type: "integer", description: "文章 id" } },
        required: ["id"],
      },
    },
  },
  ];
}

function scopeSql(user) {
  // 管理员看全站，普通作者只看自己的
  return user.role === "admin" ? { cond: "", params: [] } : { cond: " AND a.author_id = ?", params: [user.id] };
}

async function executeTool(name, args, user) {
  if (name === "search_articles") {
    const scope = scopeSql(user);
    const where = ["1=1" + scope.cond];
    const params = [...scope.params];

    if (args.status) {
      where.push("a.status = ?");
      params.push(args.status);
    }
    // 模型常把书名号、引号一起带上，先归一化再匹配
    const keyword = String(args.keyword || "").replace(/[《》「」『』"'“”]/g, "").trim();
    if (keyword) {
      where.push("a.title LIKE ?");
      params.push(`%${keyword.slice(0, 40)}%`);
    }

    const [rows] = await pool.query(
      `SELECT a.id, a.title, a.status FROM articles a
       WHERE ${where.join(" AND ")}
       ORDER BY a.updated_at DESC LIMIT 20`,
      params
    );
    return {
      count: rows.length,
      items: rows.map((r) => ({ id: r.id, title: r.title, status: r.status })),
      truncated: rows.length === 20,
    };
  }

  if (name === "get_stats") {
    const scope = scopeSql(user);
    const [rows] = await pool.query(
      `SELECT a.status, COUNT(*) AS n FROM articles a WHERE 1=1${scope.cond} GROUP BY a.status`,
      scope.params
    );
    const byStatus = {};
    let total = 0;
    for (const row of rows) {
      byStatus[row.status] = row.n;
      total += row.n;
    }
    return { total, byStatus };
  }

  if (name === "publish_article") {
    const id = Number(args.id);
    if (!Number.isInteger(id) || id <= 0) return { error: "文章 id 不合法" };

    const [rows] = await pool.query("SELECT id, title, status, author_id FROM articles WHERE id = ?", [id]);
    if (!rows.length) return { error: `文章 ${id} 不存在` };

    const article = rows[0];
    if (user.role !== "admin" && article.author_id !== user.id) {
      return { error: "无权操作他人的文章" };
    }
    if (article.status === "approved") return { error: `《${article.title}》已经是发布状态` };
    if (article.status === "pending") return { error: `《${article.title}》已在审核中` };

    const action = user.role === "admin" ? "approve" : "submit";
    return { status: "need_confirm", id: article.id, title: article.title, action };
  }

  return { error: `未注册工具：${name}` };
}

// ---------- 上游流式调用 ----------
async function streamModel(messages, tools, onDelta, signal) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(tools.length ? { tools, tool_choice: "auto" } : {}),
      temperature: 0.2,
      max_tokens: 600,
      stream: true,
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(`模型接口 ${res.status}: ${(await res.text()).slice(0, 120)}`);
  }

  let buffer = "";
  let content = "";
  let usage = 0;
  const calls = [];
  const decoder = new TextDecoder();

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";

    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;

      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      usage += json.usage?.total_tokens || 0;
      const delta = json.choices?.[0]?.delta;
      if (!delta) continue;

      if (delta.content) {
        content += delta.content;
        onDelta(delta.content);
      }
      for (const tc of delta.tool_calls || []) {
        const index = tc.index ?? 0;
        calls[index] ||= { id: "", name: "", arguments: "" };
        if (tc.id) calls[index].id = tc.id;
        if (tc.function?.name) calls[index].name += tc.function.name;
        if (tc.function?.arguments) calls[index].arguments += tc.function.arguments;
      }
    }
  }

  return { content, toolCalls: calls.filter(Boolean), usage };
}

function systemPrompt(user) {
  return `# 身份
你是"${user.username}"的站长助理，帮助其查看与管理站内文章。

# 权限
当前角色：${user.role}。${user.role === "admin" ? "可查看与操作全站文章，确认后直接发布。" : "只能查看与操作自己的文章；发布动作对你而言是提交审核，需管理员审核后才会正式发布。"}

# 规则
1. 所有数字与标题必须来自工具结果，不得编造。
2. 用户明确要求发布或提交审核时，直接调用 publish_article，不要用文字反问"要不要确认"；确认动作由界面弹窗完成。
3. 用户只是询问、没有要求操作时，不要主动调用发布工具。
4. 调用过发布工具后，只说"已在界面弹出确认，请点击确认"，不得声称已完成。
5. 没有权限或工具报错时，如实说明，不要尝试绕过。
6. 中文回答，简洁，不超过三句话。`;
}

function snippet(value, max = 200) {
  const text = JSON.stringify(value);
  return text.length > max ? text.slice(0, max) + "…" : text;
}

// 截取最近若干条时，起点必须是 user 消息：
// 否则会留下没有配对 tool_calls 的 tool 消息，上游直接返回 400
function recentWindow(messages) {
  const slice = messages.slice(-WINDOW);
  const firstUser = slice.findIndex((m) => m.role === "user");
  return firstUser > 0 ? slice.slice(firstUser) : slice;
}

// ---------- SSE 对话 ----------
router.post("/chat", requireAuth, async (req, res) => {
  if (!API_KEY) {
    return res.status(503).json({ error: "服务端未配置 DEEPSEEK_API_KEY" });
  }

  const sessionId = String(req.body.sessionId || "").trim();
  const message = String(req.body.message || "").trim();
  if (!sessionId || sessionId.length > 64) {
    return res.status(400).json({ error: "sessionId 不合法" });
  }
  if (!message || message.length > 500) {
    return res.status(400).json({ error: "问题需为 1-500 个字符" });
  }

  const session = getSession(sessionId);
  if (session.usedTokens > TOKEN_BUDGET) {
    return res.status(429).json({ error: "本次会话 token 预算已用完，请刷新页面新开会话" });
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const controller = new AbortController();
  req.on("close", () => controller.abort());

  session.messages.push({ role: "user", content: message });
  const conversation = recentWindow(session.messages);

  // 追加消息时同时写入会话历史与本次上下文，避免两者不一致
  const commit = (msg) => {
    session.messages.push(msg);
    conversation.push(msg);
  };

  try {
    const systemMessage = { role: "system", content: systemPrompt(req.user) };

    for (let step = 1; step <= MAX_STEPS; step += 1) {
      const { content, toolCalls, usage } = await streamModel(
        [systemMessage, ...conversation],
        buildTools(req.user),
        (delta) => emit("delta", { text: delta }),
        controller.signal
      );

      session.usedTokens += usage;

      if (!toolCalls.length) {
        commit({ role: "assistant", content });
        emit("done", { tokens: session.usedTokens });
        res.end();
        return;
      }

      commit({
        role: "assistant",
        content: content || "",
        tool_calls: toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.arguments || "{}" },
        })),
      });

      for (const call of toolCalls) {
        let result;
        try {
          result = await executeTool(call.name, JSON.parse(call.arguments || "{}"), req.user);
        } catch (error) {
          result = { error: `执行失败：${error.message}` };
        }

        emit("tool", { name: call.name, summary: snippet(result) });

        if (result.status === "need_confirm") {
          const confirmId = crypto.randomUUID();
          session.pendings.set(confirmId, {
            id: result.id,
            title: result.title,
            action: result.action,
            userId: req.user.id,
            expiresAt: Date.now() + CONFIRM_TTL,
          });
          commit({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
          emit("confirm", { confirmId, id: result.id, title: result.title, action: result.action });
          res.end();
          return;
        }

        commit({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }

    emit("error", { message: "达到最大步数，任务已终止" });
  } catch (error) {
    if (!controller.signal.aborted) {
      emit("error", { message: error.message });
    }
  }
  res.end();
});

// ---------- 写操作确认 ----------
router.post("/confirm", requireAuth, async (req, res) => {
  const session = sessions.get(String(req.body.sessionId || ""));
  const confirmId = String(req.body.confirmId || "");
  const pending = session?.pendings.get(confirmId);

  if (!pending || pending.expiresAt < Date.now()) {
    return res.status(404).json({ error: "确认项不存在或已过期" });
  }
  session.pendings.delete(confirmId);

  if (pending.userId !== req.user.id) {
    return res.status(403).json({ error: "无权确认该操作" });
  }
  if (!req.body.approve) {
    return res.json({ ok: false, cancelled: true });
  }

  const nextStatus = pending.action === "approve" ? "approved" : "pending";
  const [result] = await pool.query(
    "UPDATE articles SET status = ?, review_note = '' WHERE id = ? AND status IN ('draft','rejected')",
    [nextStatus, pending.id]
  );

  if (!result.affectedRows) {
    return res.status(409).json({ error: "文章状态已变化，请重新查询" });
  }

  res.json({ ok: true, id: pending.id, status: nextStatus });
});

module.exports = router;
