const express = require("express");
const { pool } = require("../db");
const { requireAuth, optionalAuth, requireAdmin } = require("../middleware/auth");
const { renderMarkdown } = require("../lib/markdown");

const router = express.Router();

const LIST_FIELDS = `
  a.id, a.title, a.summary, a.tags, a.status, a.review_note, a.views,
  a.created_at, a.updated_at,
  u.id AS author_id, u.username, u.display_name AS author_name`;

function toItem(row, withContent) {
  const item = {
    id: row.id,
    title: row.title,
    summary: row.summary,
    tags: row.tags ? row.tags.split(",").filter(Boolean) : [],
    status: row.status,
    // 兼容旧字段：只有审核通过的文章算已发布
    published: row.status === "approved",
    reviewNote: row.review_note || "",
    views: row.views,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: {
      id: row.author_id,
      username: row.username,
      displayName: row.author_name,
    },
  };
  if (withContent) {
    item.content = row.content;
    item.contentHtml = renderMarkdown(row.content);
  }
  return item;
}

function normalizeTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || "").split(",");
  return list
    .map((t) => String(t).trim())
    .filter(Boolean)
    .slice(0, 6)
    .join(",");
}

function validateBody(body) {
  const title = String(body.title || "").trim();
  const content = String(body.content || "").trim();
  const summary = String(body.summary || "").trim();
  if (title.length < 1 || title.length > 160) {
    return { error: "标题需为 1-160 个字符" };
  }
  if (!content) {
    return { error: "文章内容不能为空" };
  }
  if (summary.length > 300) {
    return { error: "摘要最多 300 个字符" };
  }
  return {
    value: {
      title,
      content,
      summary: summary || content.replace(/[#>*`\-_\[\]()]/g, "").slice(0, 120),
      tags: normalizeTags(body.tags),
      publish: Boolean(body.published),
    },
  };
}

// 管理员直接发布，普通作者提交后进入待审核
function resolveStatus(role, publish) {
  if (!publish) return "draft";
  return role === "admin" ? "approved" : "pending";
}

// 公开文章列表：只有审核通过的文章
router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 10));
    const q = String(req.query.q || "").trim();
    const tag = String(req.query.tag || "").trim();

    const where = ["a.status = 'approved'"];
    const params = [];
    if (q) {
      where.push("(a.title LIKE ? OR a.summary LIKE ? OR a.content LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (tag) {
      where.push("FIND_IN_SET(?, a.tags)");
      params.push(tag);
    }
    const cond = where.join(" AND ");

    const [rows] = await pool.query(
      `SELECT ${LIST_FIELDS} FROM articles a
       JOIN users u ON u.id = a.author_id
       WHERE ${cond}
       ORDER BY a.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    );
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM articles a WHERE ${cond}`,
      params
    );

    res.json({
      items: rows.map((r) => toItem(r, false)),
      total: countRows[0].total,
      page,
      pageSize,
    });
  } catch (err) {
    next(err);
  }
});

// 我的文章列表（全部状态）
router.get("/mine", requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${LIST_FIELDS} FROM articles a
       JOIN users u ON u.id = a.author_id
       WHERE a.author_id = ?
       ORDER BY a.updated_at DESC`,
      [req.user.id]
    );
    res.json({ items: rows.map((r) => toItem(r, false)) });
  } catch (err) {
    next(err);
  }
});

// 全部文章（管理员审核用），待审核优先
router.get("/all", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = String(req.query.status || "").trim();
    const where = [];
    const params = [];
    if (["draft", "pending", "approved", "rejected"].includes(status)) {
      where.push("a.status = ?");
      params.push(status);
    }
    const [rows] = await pool.query(
      `SELECT ${LIST_FIELDS} FROM articles a
       JOIN users u ON u.id = a.author_id
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY FIELD(a.status, 'pending', 'rejected', 'draft', 'approved'), a.updated_at DESC`
    , params);
    res.json({ items: rows.map((r) => toItem(r, false)) });
  } catch (err) {
    next(err);
  }
});

// 文章详情：已通过审核的公开可见，其余仅作者本人与管理员可见
router.get("/:id", optionalAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "文章不存在" });
    }
    const [rows] = await pool.query(
      `SELECT a.*, u.username, u.display_name AS author_name
       FROM articles a JOIN users u ON u.id = a.author_id
       WHERE a.id = ?`,
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: "文章不存在" });
    }
    const row = rows[0];
    const isOwner = req.user && req.user.id === row.author_id;
    const isAdmin = req.user && req.user.role === "admin";
    if (row.status !== "approved" && !isOwner && !isAdmin) {
      return res.status(404).json({ error: "文章不存在" });
    }

    if (row.status === "approved") {
      await pool.query("UPDATE articles SET views = views + 1 WHERE id = ?", [id]);
      row.views += 1;
    }
    res.json({ item: toItem(row, true) });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const parsed = validateBody(req.body || {});
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const v = parsed.value;
    const status = resolveStatus(req.user.role, v.publish);
    const [result] = await pool.query(
      `INSERT INTO articles (author_id, title, summary, content, tags, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user.id, v.title, v.summary, v.content, v.tags, status]
    );
    res.status(201).json({ id: result.insertId, status });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [rows] = await pool.query(
      "SELECT author_id FROM articles WHERE id = ?",
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: "文章不存在" });
    }
    const isOwner = rows[0].author_id === req.user.id;
    if (!isOwner && req.user.role !== "admin") {
      return res.status(403).json({ error: "只能编辑自己的文章" });
    }

    const parsed = validateBody(req.body || {});
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const v = parsed.value;
    // 作者修改后需重新审核，避免先审后改绕过；管理员保存即直接生效
    const status = resolveStatus(req.user.role, v.publish);
    await pool.query(
      `UPDATE articles SET title = ?, summary = ?, content = ?, tags = ?, status = ?,
       review_note = '' WHERE id = ?`,
      [v.title, v.summary, v.content, v.tags, status, id]
    );
    res.json({ ok: true, status });
  } catch (err) {
    next(err);
  }
});

// 审核通过
router.post("/:id/approve", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [result] = await pool.query(
      "UPDATE articles SET status = 'approved', review_note = '' WHERE id = ?",
      [id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "文章不存在" });
    }
    res.json({ ok: true, status: "approved" });
  } catch (err) {
    next(err);
  }
});

// 驳回：必须填写驳回原因，作者会看到
router.post("/:id/reject", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const reason = String((req.body || {}).reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "请填写驳回原因" });
    }
    if (reason.length > 200) {
      return res.status(400).json({ error: "驳回原因最多 200 个字符" });
    }
    const [result] = await pool.query(
      "UPDATE articles SET status = 'rejected', review_note = ? WHERE id = ?",
      [reason, id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: "文章不存在" });
    }
    res.json({ ok: true, status: "rejected", reviewNote: reason });
  } catch (err) {
    next(err);
  }
});

// 删除：作者删自己的，管理员可删任意文章
router.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [rows] = await pool.query(
      "SELECT author_id FROM articles WHERE id = ?",
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: "文章不存在" });
    }
    if (rows[0].author_id !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({ error: "只能删除自己的文章" });
    }
    await pool.query("DELETE FROM articles WHERE id = ?", [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
