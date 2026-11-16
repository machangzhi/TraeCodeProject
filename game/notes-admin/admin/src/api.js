import { getToken } from "./store";

async function request(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* 空响应 */
  }
  if (!res.ok) {
    throw new Error(data.error || `请求失败（${res.status}）`);
  }
  return data;
}

export const api = {
  register: (payload) => request("/auth/register", { method: "POST", body: payload }),
  login: (payload) => request("/auth/login", { method: "POST", body: payload }),
  me: () => request("/auth/me"),
  myArticles: () => request("/articles/mine"),
  allArticles: () => request("/articles/all"),
  getArticle: (id) => request(`/articles/${id}`),
  createArticle: (payload) => request("/articles", { method: "POST", body: payload }),
  updateArticle: (id, payload) => request(`/articles/${id}`, { method: "PUT", body: payload }),
  deleteArticle: (id) => request(`/articles/${id}`, { method: "DELETE" }),
  approveArticle: (id) => request(`/articles/${id}/approve`, { method: "POST" }),
  rejectArticle: (id, reason) =>
    request(`/articles/${id}/reject`, { method: "POST", body: { reason } }),
  listInvites: () => request("/invites"),
  createInvite: (payload) => request("/invites", { method: "POST", body: payload }),
  deleteInvite: (id) => request(`/invites/${id}`, { method: "DELETE" }),
  listUsers: () => request("/users"),
  setUserStatus: (id, status) => request(`/users/${id}/status`, { method: "PUT", body: { status } }),
  resetUserPassword: (id, password) =>
    request(`/users/${id}/password`, { method: "PUT", body: { password } }),
};
