// 前端：发请求 → 读取流 → 逐帧解析 SSE → 追加到气泡
const chat = document.getElementById("chat");
const usageEl = document.getElementById("usage");
const form = document.getElementById("composer");
const input = document.getElementById("input");
const sendBtn = document.getElementById("sendBtn");
const stopBtn = document.getElementById("stopBtn");

// 历史消息是前端自己维护的，每次请求整段发过去（第 2 讲说过：模型无状态）
const history = [{ role: "assistant", content: "你好，我是这个 Demo 的助手。发一句话试试，我会一个字一个字地回。" }];

let controller = null;

function addBubble(role, text) {
  const row = document.createElement("div");
  row.className = "msg " + role;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  row.appendChild(bubble);
  chat.appendChild(row);
  chat.scrollTop = chat.scrollHeight;
  return bubble;
}

function setStreaming(on) {
  sendBtn.disabled = on;
  stopBtn.hidden = !on;
  input.disabled = false;
}

function showError(message) {
  const bubble = addBubble("error", message);
  bubble.classList.remove("cursor");
}

async function send(text) {
  const content = text.trim();
  if (!content || controller) return;

  history.push({ role: "user", content });
  addBubble("user", content);

  const bubble = addBubble("assistant", "");
  bubble.classList.add("cursor");

  controller = new AbortController();
  setStreaming(true);
  usageEl.textContent = "用量：生成中…";

  let answer = "";
  let usage = null;

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history }),
      signal: controller.signal,
    });

    if (!res.ok || !res.body) throw new Error("请求失败：HTTP " + res.status);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // 按空行分帧；网络分片会切断事件，所以只处理完整帧，剩余留到下一轮
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        if (frame.startsWith("event: error")) {
          const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
          const payload = dataLine ? JSON.parse(dataLine.slice(5).trim()) : {};
          throw new Error(payload.message || "流式返回出错");
        }

        const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
        if (!dataLine) continue;

        const payload = dataLine.slice(5).trim();
        if (payload === "[DONE]") continue;

        const json = JSON.parse(payload);
        if (json.delta) {
          answer += json.delta;
          bubble.textContent = answer; // 逐字渲染：每次只改文本，不重建节点
          chat.scrollTop = chat.scrollHeight;
        }
        if (json.usage) usage = json.usage;
      }
    }

    history.push({ role: "assistant", content: answer });
    usageEl.textContent = usage
      ? `用量：输入 ${usage.prompt_tokens} · 输出 ${usage.completion_tokens} · 合计 ${usage.total_tokens}`
      : "用量：未返回";
  } catch (error) {
    if (error.name === "AbortError") {
      // 用户主动停止：保留已生成的部分，也存进历史
      if (answer) {
        history.push({ role: "assistant", content: answer });
        usageEl.textContent = "已停止 · 保留了已生成内容";
      } else {
        bubble.parentElement.remove();
        usageEl.textContent = "已停止";
      }
    } else {
      showError("出错了：" + error.message);
      usageEl.textContent = "用量：—";
    }
  } finally {
    bubble.classList.remove("cursor");
    controller = null;
    setStreaming(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value;
  input.value = "";
  input.style.height = "auto";
  send(text);
});

stopBtn.addEventListener("click", () => {
  controller?.abort();
});

// Enter 发送，Shift+Enter 换行；输入框随内容自动增高
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 140) + "px";
});
