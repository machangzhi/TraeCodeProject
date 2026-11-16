<template>
  <section>
    <div class="page-head">
      <div>
        <h1 class="title">用户管理</h1>
        <p class="sub">冻结后该用户无法登录、发布或编辑文章；重置密码会让其旧登录立即失效</p>
      </div>
      <RouterLink class="ghost" to="/articles">返回文章</RouterLink>
    </div>

    <p v-if="error" class="alert">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="!items.length" class="empty">还没有用户</div>

    <ul v-else class="list">
      <li v-for="item in items" :key="item.id" class="row">
        <div class="row-main">
          <div class="row-title">
            <span class="name">{{ item.displayName }}</span>
            <span class="username">@{{ item.username }}</span>
            <span class="badge role" :class="item.role">
              {{ item.role === "admin" ? "管理员" : "作者" }}
            </span>
            <span class="badge" :class="item.status === 'active' ? 'live' : 'frozen'">
              {{ item.status === "active" ? "正常" : "已冻结" }}
            </span>
          </div>
          <div class="row-meta">
            <span>{{ item.articleCount }} 篇文章</span>
            <span>注册于 {{ formatDate(item.createdAt) }}</span>
          </div>
        </div>
        <div class="row-actions">
          <template v-if="item.role !== 'admin' && item.id !== store.user.id">
            <button class="link" type="button" @click="openReset(item)">重置密码</button>
            <button
              class="link"
              :class="{ danger: item.status === 'active' }"
              type="button"
              :disabled="toggling === item.id"
              @click="toggle(item)"
            >
              {{ item.status === "active" ? "冻结" : "解冻" }}
            </button>
          </template>
          <span v-else class="link disabled">—</span>
        </div>
      </li>
    </ul>

    <div v-if="resetTarget" class="modal-mask" @click.self="closeReset">
      <div class="modal">
        <h2 class="modal-title">重置密码</h2>
        <p class="modal-sub">
          为「{{ resetTarget.displayName }}」设置新密码，其当前登录会立即失效
        </p>
        <div class="field modal-field">
          <label for="newPassword">新密码</label>
          <input
            id="newPassword"
            v-model="newPassword"
            type="password"
            placeholder="6-64 位"
            @keyup.enter="submitReset"
          />
        </div>
        <div class="modal-actions">
          <button class="ghost" type="button" @click="closeReset">取消</button>
          <button class="btn" type="button" :disabled="resetting" @click="submitReset">
            {{ resetting ? "重置中…" : "确认重置" }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { api } from "../api";
import { store } from "../store";

const items = ref([]);
const loading = ref(true);
const error = ref("");
const notice = ref("");
const toggling = ref(null);
const resetTarget = ref(null);
const newPassword = ref("");
const resetting = ref(false);

function flash(message) {
  notice.value = message;
  setTimeout(() => {
    if (notice.value === message) notice.value = "";
  }, 3000);
}

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const data = await api.listUsers();
    items.value = data.items;
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function toggle(item) {
  const next = item.status === "active" ? "frozen" : "active";
  const action = next === "frozen" ? "冻结" : "解冻";
  if (!window.confirm(`确定${action}用户「${item.displayName}」？`)) return;

  toggling.value = item.id;
  error.value = "";
  try {
    await api.setUserStatus(item.id, next);
    item.status = next;
    flash(`已${action}「${item.displayName}」`);
  } catch (err) {
    error.value = err.message;
  } finally {
    toggling.value = null;
  }
}

function openReset(item) {
  error.value = "";
  notice.value = "";
  resetTarget.value = item;
  newPassword.value = "";
}

function closeReset() {
  resetTarget.value = null;
  newPassword.value = "";
}

async function submitReset() {
  if (newPassword.value.length < 6) {
    error.value = "密码至少 6 位";
    return;
  }
  resetting.value = true;
  error.value = "";
  try {
    await api.resetUserPassword(resetTarget.value.id, newPassword.value);
    flash(`已重置「${resetTarget.value.displayName}」的密码`);
    closeReset();
  } catch (err) {
    error.value = err.message;
  } finally {
    resetting.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.title {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 1px;
}

.sub {
  margin-top: 4px;
  font-size: 13px;
  color: var(--muted);
}

.list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}

.row-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.row-title {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.name {
  font-size: 15px;
  font-weight: 500;
}

.username {
  font-size: 12px;
  color: var(--muted);
}

.badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--muted);
}

.badge.role.admin {
  border-color: #e0a458;
  background: rgba(224, 164, 88, 0.14);
  color: #e0a458;
}

.badge.live {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.badge.frozen {
  border-color: #ff8b93;
  background: rgba(255, 139, 147, 0.12);
  color: #ff8b93;
}

.row-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--muted);
  flex-wrap: wrap;
}

.row-actions {
  flex: none;
  font-size: 13px;
}

.link {
  color: var(--muted);
  background: none;
  border: none;
  padding: 0;
  font-size: 13px;
}

.link:hover:not(.disabled) {
  color: var(--accent);
}

.link.danger:hover {
  color: #ff8b93;
}

.link.disabled {
  cursor: default;
  opacity: 0.4;
}

.notice {
  margin-bottom: 14px;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13px;
  background: var(--accent-soft);
  border: 1px solid rgba(123, 216, 143, 0.5);
  color: var(--accent);
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(10, 11, 20, 0.66);
  backdrop-filter: blur(6px);
}

.modal {
  width: min(100%, 380px);
  padding: 22px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: #22243a;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
}

.modal-title {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 1px;
}

.modal-sub {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
}

.modal-field {
  margin: 16px 0 4px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
}

@media (max-width: 600px) {
  .row {
    flex-direction: column;
    align-items: stretch;
  }

  .row-actions {
    display: flex;
    justify-content: flex-end;
  }
}
</style>
