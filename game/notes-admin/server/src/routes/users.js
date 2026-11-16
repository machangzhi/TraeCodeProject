const express = require("express");
const bcrypt = require("bcryptjs");
const { pool } = require("../db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

// 用户管理仅管理员可用
router.use(requireAdmin);

router.get("/", async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at,
              COUNT(a.id) AS article_count
       FROM users u
       LEFT JOIN articles a ON a.author_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at ASC`
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        status: row.status,
        articleCount: row.article_count,
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/:id/status", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = String((req.body || {}).status || "");
    if (!["active", "frozen"].includes(status)) {
      return res.status(400).json({ error: "状态取值只能是 active 或 frozen" });
    }
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "用户不存在" });
    }
    if (id === req.user.id) {
      return res.status(400).json({ error: "不能冻结自己的账号" });
    }

    const [rows] = await pool.query("SELECT role FROM users WHERE id = ?", [id]);
    if (!rows.length) {
      return res.status(404).json({ error: "用户不存在" });
    }
    if (rows[0].role === "admin") {
      return res.status(400).json({ error: "不能冻结管理员账号" });
    }

    await pool.query("UPDATE users SET status = ? WHERE id = ?", [status, id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// 重置密码：旧 token 通过 token_version 立即失效
router.put("/:id/password", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const password = String((req.body || {}).password || "");
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(404).json({ error: "用户不存在" });
    }
    if (password.length < 6 || password.length > 64) {
      return res.status(400).json({ error: "密码长度需为 6-64 位" });
    }
    if (id === req.user.id) {
      return res.status(400).json({ error: "不能重置自己的密码" });
    }

    const [rows] = await pool.query("SELECT role FROM users WHERE id = ?", [id]);
    if (!rows.length) {
      return res.status(404).json({ error: "用户不存在" });
    }
    if (rows[0].role === "admin") {
      return res.status(400).json({ error: "不能重置管理员账号的密码" });
    }

    const hash = await bcrypt.hash(password, 10);
    await pool.query(
      "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
      [hash, id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
