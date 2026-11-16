const jwt = require("jsonwebtoken");
const { pool } = require("../db");

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      tv: user.token_version || 0,
    },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function readToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  try {
    return jwt.verify(header.slice(7), process.env.JWT_SECRET);
  } catch {
    return null;
  }
}

// 每次鉴权时检查账号状态与 token 版本，冻结/改密后旧 token 立即失效
async function checkActive(req, res, payload) {
  const [rows] = await pool.query(
    "SELECT status, token_version FROM users WHERE id = ?",
    [payload.id]
  );
  if (!rows.length) {
    res.status(401).json({ error: "账号不存在" });
    return false;
  }
  if (rows[0].status === "frozen") {
    res.status(403).json({ error: "账号已被冻结，请联系管理员" });
    return false;
  }
  if ((payload.tv || 0) !== rows[0].token_version) {
    res.status(401).json({ error: "登录状态已失效，请重新登录" });
    return false;
  }
  return true;
}

// 必须登录
async function requireAuth(req, res, next) {
  const payload = readToken(req);
  if (!payload) {
    return res.status(401).json({ error: "请先登录" });
  }
  try {
    if (await checkActive(req, res, payload)) {
      req.user = payload;
      next();
    }
  } catch (err) {
    next(err);
  }
}

// 可选登录：公开接口里用于识别作者本人
function optionalAuth(req, res, next) {
  req.user = readToken(req);
  next();
}

// 仅管理员
async function requireAdmin(req, res, next) {
  const payload = readToken(req);
  if (!payload) {
    return res.status(401).json({ error: "请先登录" });
  }
  if (payload.role !== "admin") {
    return res.status(403).json({ error: "需要管理员权限" });
  }
  try {
    if (await checkActive(req, res, payload)) {
      req.user = payload;
      next();
    }
  } catch (err) {
    next(err);
  }
}

module.exports = { signToken, requireAuth, optionalAuth, requireAdmin };
