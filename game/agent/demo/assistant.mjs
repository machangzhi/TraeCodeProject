// 第 13 讲 Demo：站长助理（可运行的完整版）
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node assistant.mjs
//      打开 http://localhost:8788
//
// 已装上的零件：
//   流式输出（第 3 讲）· 结构化 prompt（第 4 讲）· 工具调用（第 5 讲）
//   Agent 循环与预算（第 6 讲）· 上下文窗口（第 7 讲）
//   写操作人工确认（第 8、12 讲）· trace 落盘（第 11 讲）
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const PORT = Number(process.env.PORT || 8788);

const MAX_STEPS = 5; // 一次任务最多几轮工具调用
const WINDOW = 12; // 会话里保留最近多少条消息
const TOKEN_BUDGET = 12000;

// 演示数据；真实项目里换成你的 MySQL 查询
const ARTICLES = [
  { id: 1, title: "nginx 反代踩坑记录", status: "approved", owner: "machangzhi", digest: "记录 proxy_pass 与缓存头问题。" },
  { id: 2, title: "前端转 Agent 开发路线", status: "pending", owner: "xiaomage", digest: "14 讲转型路线。" },
  { id: 3, title: "2048 合并逻辑复盘", status: "draft", owner: "xiaomage", digest: "动画时序与合并判定。" },
];

const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_articles",
      description: "按状态或标题关键词查文章，返回标题、状态与摘要。",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "pending", "approved", "rejected"] },
          keyword: { type: "string" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stats",
      description: "统计各状态文章数量。",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "publish_article",
      description: "发布指定文章。写操作，必须由用户确认后才执行。",
      parameters: {
        type: "object",
        properties: { id: { type: "integer", description: "文章 ID" } },
        required: ["id"],
      },
    },
  },
];

const SYSTEM_PROMPT = `# 身份
你是站长助理，帮助站长了解和管理站内文章。

# 能力
可以查询统计、搜索文章；发布操作只能发起确认请求，不能自行执行。

# 规则
1. 数字与标题必须来自工具结果，不得编造。
2. 用户没明确要求发布时，不要主动发起发布。
3. 发起发布后，告知用户"等待确认"，不要声称已完成。
4. 回答简洁，中文。`;

// ---------- 会话 ----------
const sessions = new Map(); // sessionId -> { messages, usedTokens, pendings }
function getSession(id) {
  if (!sessions.has(id)) sessions.set(id, { messages: [], usedTokens: 0, pendings: new Map() });
  return sessions.get(id);
}

// ---------- trace ----------
function trace(sessionId, entry) {
  fs.appendFileSync(
    new URL("./assistant-trace.jsonl", import.meta.url),
    JSON.stringify({ ts: new Date().toISOString(), sessionId, ...entry }) + "\n"
  );
}

// ---------- 工具执行 ----------
function executeTool(name, args) {
  if (name === "search_articles") {
    let list = ARTICLES;
    if (args.status) list = list.filter((a) => a.status === args.status);
    if (args.keyword) list = list.filter((a) => a.title.includes(args.keyword));
    return { count: list.length, items: list.map((a) => `#${a.id} ${a.title}（${a.status}）`) };
  }
  if (name === "get_stats") {
    const byStatus = {};
    for (const a of ARTICLES) byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    return { total: ARTICLES.length, byStatus };
  }
  if (name === "publish_article") {
    const article = ARTICLES.find((a) => a.id === Number(args.id));
    if (!article) return { error: `文章 ${args.id} 不存在` };
    if (article.status === "approved") return { error: `《${article.title}》已经发布过` };
    return { status: "need_confirm", id: article.id, title: article.title };
  }
  return { error: `未注册工具：${name}` };
}

// ---------- 上游流式调用：边转发边拼工具参数 ----------
async function streamModel(messages, tools, onDelta) {
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(tools.length ? { tools, tool_choice: "auto" } : {}),
      temperature: 0.2,
      max_tokens: 700,
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) throw new Error(`上游 ${res.status}: ${(await res.text()).slice(0, 150)}`);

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

// ---------- 一轮 Agent 处理 ----------
async function runTurn(session, sessionId, userText, emit) {
  session.messages.push({ role: "user", content: userText });
  const window = session.messages.slice(-WINDOW);

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    if (session.usedTokens > TOKEN_BUDGET) {
      emit("error", { message: "本次会话 token 预算已用完，请新开会话。" });
      return;
    }

    const { content, toolCalls, usage } = await streamModel(
      [{ role: "system", content: SYSTEM_PROMPT }, ...window],
      TOOLS,
      (delta) => emit("delta", { text: delta })
    );

    session.usedTokens += usage;
    trace(sessionId, { step, tokens: usage, toolCalls: toolCalls.length });

    if (!toolCalls.length) {
      session.messages.push({ role: "assistant", content });
      emit("done", { tokens: usage });
      return;
    }

    session.messages.push({ role: "assistant", content: content || "", tool_calls: toolCalls });
    window.push({ role: "assistant", content: content || "", tool_calls: toolCalls });

    for (const call of toolCalls) {
      let result;
      try {
        result = executeTool(call.name, JSON.parse(call.arguments || "{}"));
      } catch (error) {
        result = { error: `参数解析失败：${error.message}` };
      }

      emit("tool", { name: call.name, args: call.arguments, result });

      // 写操作：登记待确认，不执行
      if (result.status === "need_confirm") {
        const confirmId = crypto.randomUUID();
        session.pendings.set(confirmId, result);
        session.messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
        emit("confirm", { confirmId, title: result.title, id: result.id });
        return;
      }

      session.messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      window.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }

  emit("error", { message: "达到最大步数，任务已终止。" });
}

// ---------- 页面 ----------
const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>站长助理</title>
<style>
  body{margin:0;font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;background:#0f1116;color:#e6e8ee}
  .wrap{max-width:760px;margin:0 auto;padding:24px}
  h1{font-size:18px;margin:0 0 4px}
  .hint{color:#8b93a7;font-size:12px;margin-bottom:16px}
  #log{height:56vh;overflow:auto;background:#151821;border:1px solid #232838;border-radius:10px;padding:14px;white-space:pre-wrap}
  .msg{margin:8px 0}.user{color:#7cc4ff}.asst{color:#e6e8ee}
  .tool{color:#8b93a7;font-size:12px}
  .confirm{background:#2a2318;border:1px solid #4a3b1e;padding:10px;border-radius:8px;margin:8px 0}
  .confirm button{margin-right:8px;padding:6px 14px;border-radius:6px;border:0;cursor:pointer;background:#3b82f6;color:#fff}
  .confirm button.no{background:#333a4a}
  .bar{display:flex;gap:8px;margin-top:12px}
  #input{flex:1;padding:10px 12px;border-radius:8px;border:1px solid #2a3042;background:#151821;color:#e6e8ee;outline:none}
  #send{padding:10px 18px;border:0;border-radius:8px;background:#3b82f6;color:#fff;cursor:pointer}
  #send:disabled{opacity:.5;cursor:default}
</style></head><body><div class="wrap">
  <h1>站长助理</h1><div class="hint">提问试试：现在各状态文章有多少？把《2048 合并逻辑复盘》发布吧。</div>
  <div id="log"></div>
  <div class="bar"><input id="input" placeholder="输入问题，回车发送" /><button id="send">发送</button></div>
</div>
<script>
const log = document.getElementById("log");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const sessionId = localStorage.getItem("asst_sid") || (() => {
  const id = crypto.randomUUID(); localStorage.setItem("asst_sid", id); return id;
})();
let busy = false;
function add(cls, text){ const el = document.createElement("div"); el.className = "msg " + cls; el.textContent = text; log.appendChild(el); log.scrollTop = log.scrollHeight; return el; }
function setBusy(v){ busy = v; sendBtn.disabled = v; input.disabled = v; }

async function ask(text){
  if (busy || !text.trim()) return;
  setBusy(true); add("user", "我：" + text); input.value = "";
  let cur = null;
  try {
    const res = await fetch("/api/chat", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ sessionId, message: text }) });
    if (!res.ok) throw new Error((await res.json()).error || res.status);
    const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\\n\\n"); buffer = frames.pop();
      for (const frame of frames) {
        const ev = frame.match(/^event: (.+)$/m)?.[1];
        const dataLine = frame.match(/^data: (.+)$/m)?.[1];
        if (!ev || !dataLine) continue;
        const data = JSON.parse(dataLine);
        if (ev === "delta") { if (!cur) cur = add("asst", "助理："); cur.textContent += data.text; }
        else if (ev === "tool") add("tool", "[工具] " + data.name + " → " + JSON.stringify(data.result).slice(0, 120));
        else if (ev === "confirm") showConfirm(data);
        else if (ev === "error") add("tool", "[错误] " + data.message);
      }
      log.scrollTop = log.scrollHeight;
    }
  } catch (e) { add("tool", "[错误] " + e.message); }
  setBusy(false);
}

function showConfirm(data){
  const box = document.createElement("div"); box.className = "confirm";
  box.innerHTML = '<div>准备发布《' + data.title + '》</div>';
  const yes = document.createElement("button"); yes.textContent = "确认发布";
  const no = document.createElement("button"); no.className = "no"; no.textContent = "取消";
  box.appendChild(yes); box.appendChild(no); log.appendChild(box); log.scrollTop = log.scrollHeight;
  const reply = async (approve) => {
    const res = await fetch("/api/confirm", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ sessionId, confirmId: data.confirmId, approve }) });
    const result = await res.json();
    add("tool", approve ? (result.ok ? "[已发布] 《" + data.title + "》" : "[失败] " + result.error) : "[已取消]");
    box.remove();
  };
  yes.onclick = () => reply(true); no.onclick = () => reply(false);
}

sendBtn.onclick = () => ask(input.value);
input.onkeydown = (e) => { if (e.key === "Enter") ask(input.value); };
</script></body></html>`;

// ---------- HTTP ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) reject(new Error("请求过大"));
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        reject(new Error("JSON 格式错误"));
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }

  if (req.method === "POST" && req.url === "/api/chat") {
    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: error.message }));
    }

    const sessionId = String(body.sessionId || "");
    const message = String(body.message || "").trim();
    if (!sessionId || !message) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "sessionId 与 message 必填" }));
    }
    if (message.length > 2000) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "问题过长" }));
    }

    const session = getSession(sessionId);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    // 客户端断开：停止上游，避免继续烧 token
    let closed = false;
    req.on("close", () => { closed = true; });

    try {
      await runTurn(session, sessionId, message, (event, data) => {
        if (!closed) emit(event, data);
      });
    } catch (error) {
      if (!closed) emit("error", { message: error.message });
    }
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/api/confirm") {
    let body;
    try {
      body = await readBody(req);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "JSON 格式错误" }));
    }

    const session = getSession(String(body.sessionId || ""));
    const pending = session.pendings.get(String(body.confirmId || ""));
    res.setHeader("Content-Type", "application/json");

    if (!pending) {
      res.writeHead(404);
      return res.end(JSON.stringify({ error: "确认项不存在或已过期" }));
    }
    session.pendings.delete(body.confirmId);

    if (!body.approve) return res.end(JSON.stringify({ ok: false, cancelled: true }));

    const article = ARTICLES.find((a) => a.id === pending.id);
    if (!article) {
      res.writeHead(404);
      return res.end(JSON.stringify({ error: "文章不存在" }));
    }
    article.status = "approved";
    trace(String(body.sessionId), { event: "confirmed", articleId: article.id });
    return res.end(JSON.stringify({ ok: true, id: article.id }));
  }

  res.writeHead(404);
  res.end("Not Found");
});

if (!API_KEY) {
  console.log("[!] 未设置 DEEPSEEK_API_KEY，页面可打开但对话会失败");
}

server.listen(PORT, () => console.log(`站长助理已启动：http://localhost:${PORT}`));
