require("dotenv").config();

const express = require("express");
const { pool } = require("./db");
const authRoutes = require("./routes/auth");
const articleRoutes = require("./routes/articles");
const inviteRoutes = require("./routes/invites");
const userRoutes = require("./routes/users");
const assistantRoutes = require("./routes/assistant");

const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/articles", articleRoutes);
app.use("/api/invites", inviteRoutes);
app.use("/api/users", userRoutes);
app.use("/api/assistant", assistantRoutes);

app.use((req, res) => {
  res.status(404).json({ error: "接口不存在" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "服务器内部错误" });
});

const port = Number(process.env.PORT || 3000);

async function start() {
  try {
    await pool.query("SELECT 1");
    console.log("[db] connected");
  } catch (err) {
    console.error("[db] connection failed:", err.message);
    process.exit(1);
  }
  app.listen(port, "127.0.0.1", () => {
    console.log(`[server] listening on 127.0.0.1:${port}`);
  });
}

start();
