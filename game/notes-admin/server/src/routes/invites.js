const express = require("express");
const crypto = require("crypto");
const { pool } = require("../db");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

// 本路由下的所有接口都需要管理员权限
router.use(requireAdmin);

function generateCode() {
  // 8 位大写字母+数字，去掉易混淆字符
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function toItem(row) {
  return {
    id: row.id,
    code: row.code,
    note: row.note,
    maxUses: row.max_uses,
    usedCount: row.used_count,
    remaining: Math.max(0, row.max_uses - row.used_count),
    createdAt: row.created_at,
  };
}

router.get("/", async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      "SELECT * FROM invite_codes ORDER BY created_at DESC"
    );
    res.json({ items: rows.map(toItem) });
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const note = String((req.body || {}).note || "").trim().slice(0, 64);
    let maxUses = Number((req.body || {}).maxUses) || 1;
    maxUses = Math.min(100, Math.max(1, Math.floor(maxUses)));

    // 极小概率撞码时重试
    let code = "";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      code = generateCode();
      try {
        const [result] = await pool.query(
          "INSERT INTO invite_codes (code, note, max_uses, created_by) VALUES (?, ?, ?, ?)",
          [code, note, maxUses, req.user.id]
        );
        return res.status(201).json({ id: result.insertId, code });
      } catch (err) {
        if (err.code !== "ER_DUP_ENTRY") throw err;
      }
    }
    res.status(500).json({ error: "生成邀请码失败，请重试" });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await pool.query("DELETE FROM invite_codes WHERE id = ?", [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
