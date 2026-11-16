const express = require("express");
const bcrypt = require("bcryptjs");
const { pool } = require("../db");
const { signToken, requireAuth } = require("../middleware/auth");

const router = express.Router();

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

router.post("/register", async (req, res, next) => {
  try {
    const { username, password, displayName, inviteCode } = req.body || {};
    const name = String(username || "").trim();
    const display = String(displayName || "").trim() || name;
    const invite = String(inviteCode || "").trim().toUpperCase();

    if (!USERNAME_RE.test(name)) {
      return res.status(400).json({ error: "用户名需为 3-20 位字母、数字或下划线" });
    }
    if (typeof password !== "string" || password.length < 6 || password.length > 64) {
      return res.status(400).json({ error: "密码长度需为 6-64 位" });
    }
    if (display.length > 20) {
      return res.status(400).json({ error: "昵称最多 20 个字符" });
    }

    const [existing] = await pool.query("SELECT id FROM users WHERE username = ?", [name]);
    if (existing.length) {
      return res.status(409).json({ error: "该用户名已被注册" });
    }

    // 第一个注册的用户作为管理员，无需邀请码；之后注册必须持有有效邀请码
    const [rows] = await pool.query("SELECT COUNT(*) AS total FROM users");
    const isFirstUser = rows[0].total === 0;
    const role = isFirstUser ? "admin" : "author";

    if (!isFirstUser) {
      if (!invite) {
        return res.status(400).json({ error: "请输入邀请码" });
      }
      const [codes] = await pool.query(
        "SELECT id, used_count, max_uses FROM invite_codes WHERE code = ?",
        [invite]
      );
      if (!codes.length) {
        return res.status(403).json({ error: "邀请码无效" });
      }
      // 原子扣减，防止并发下超额使用
      const [used] = await pool.query(
        "UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ? AND used_count < max_uses",
        [codes[0].id]
      );
      if (!used.affectedRows) {
        return res.status(403).json({ error: "邀请码已被用完" });
      }
    }

    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      "INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)",
      [name, hash, display, role]
    );

    const user = {
      id: result.insertId,
      username: name,
      display_name: display,
      role,
      token_version: 0,
      created_at: new Date(),
    };
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const name = String(username || "").trim();
    if (!name || !password) {
      return res.status(400).json({ error: "请输入用户名和密码" });
    }

    const [rows] = await pool.query("SELECT * FROM users WHERE username = ?", [name]);
    if (!rows.length) {
      return res.status(401).json({ error: "用户名或密码不正确" });
    }
    const row = rows[0];
    const ok = await bcrypt.compare(String(password), row.password_hash);
    if (!ok) {
      return res.status(401).json({ error: "用户名或密码不正确" });
    }
    if (row.status === "frozen") {
      return res.status(403).json({ error: "账号已被冻结，请联系管理员" });
    }

    res.json({ token: signToken(row), user: publicUser(row) });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [req.user.id]);
    if (!rows.length) {
      return res.status(401).json({ error: "账号不存在" });
    }
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
