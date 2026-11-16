// 第 3 讲 Demo：Node 原生 http 实现的流式聊天后端
// 运行：$env:DEEPSEEK_API_KEY="你的key"; node server.mjs  然后打开 http://localhost:8787
//
// 这个文件只做三件事：
// 1. 托管 public/ 下的静态页面
// 2. 接收前端 POST /api/chat，转成上游模型的请求（stream: true）
// 3. 把上游的增量内容转成 SSE 推回前端
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

const PORT = Number(process.env.PORT || 8787);
const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || "{}");
}

async function handleChat(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: "请求体不是合法 JSON" });
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return sendJson(res, 400, { error: "messages 不能为空" });

  // SSE 必需的响应头：不缓存、不缓冲，否则前端会收到"一次性吐出"的结果
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  // 前端点"停止"或关页面时，连接断开，这里同步取消上游请求，避免白花钱
  const controller = new AbortController();
  req.on("close", () => controller.abort());

  try {
    const upstream = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature: 0.3,
        max_tokens: 800,
        stream: true,
        stream_options: { include_usage: true }, // 流式默认不返回 usage，要显式打开
      }),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      res.write(
        `event: error\ndata: ${JSON.stringify({
          message: `上游返回 ${upstream.status}：${text.slice(0, 200)}`,
        })}\n\n`
      );
      return res.end();
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let usage = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // SSE 以空行分隔事件，网络分片可能把事件切成两半，所以必须按缓冲区分帧
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
        if (!dataLine) continue;

        const payload = dataLine.slice(5).trim();
        if (payload === "[DONE]") continue;

        try {
          const json = JSON.parse(payload);
          const delta = json.choices?.[0]?.delta?.content;
          if (json.usage) usage = json.usage;
          // 只把真正需要的内容转给前端，前端不用理解上游的完整结构
          if (delta) res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        } catch {
          // 单个坏帧跳过，不影响整条流
        }
      }
    }

    if (usage) res.write(`data: ${JSON.stringify({ usage })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (error) {
    if (controller.signal.aborted) return res.end();
    res.write(`event: error\ndata: ${JSON.stringify({ message: String(error) })}\n\n`);
    res.end();
  }
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(req.url.split("?")[0]);
  const relative = urlPath === "/" ? "index.html" : urlPath.replace(/^\//, "");
  const filePath = path.resolve(PUBLIC_DIR, relative);

  // 防目录穿越：解析后的路径必须仍在 public 内
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/chat") return handleChat(req, res);
  if (req.method === "GET") return serveStatic(req, res);
  res.writeHead(405);
  res.end("Method Not Allowed");
});

server.listen(PORT, () => {
  console.log(`[+] Demo 已启动：http://localhost:${PORT}`);
  if (!API_KEY) console.log("[!] 未检测到 DEEPSEEK_API_KEY，发送消息会报错");
});
