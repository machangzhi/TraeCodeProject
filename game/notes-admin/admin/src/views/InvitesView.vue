<template>
  <section>
    <div class="page-head">
      <div>
        <h1 class="title">邀请码</h1>
        <p class="sub">新用户注册必须填写有效邀请码，每个码可设置可用次数</p>
      </div>
      <RouterLink class="ghost" to="/articles">返回文章</RouterLink>
    </div>

    <p v-if="error" class="alert">{{ error }}</p>

    <div class="panel create-panel">
      <div class="row-fields">
        <div class="field grow">
          <label for="note">备注</label>
          <input id="note" v-model.trim="form.note" type="text" maxlength="64" placeholder="例如：给张三用" />
        </div>
        <div class="field uses-field">
          <label for="maxUses">可用次数</label>
          <input id="maxUses" v-model.number="form.maxUses" type="text" inputmode="numeric" placeholder="1" />
        </div>
        <button class="btn create-btn" type="button" :disabled="creating" @click="create">
          {{ creating ? "生成中…" : "生成邀请码" }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="!items.length" class="empty">还没有邀请码，点击上方按钮生成</div>

    <ul v-else class="list">
      <li v-for="item in items" :key="item.id" class="row">
        <div class="row-main">
          <div class="row-title">
            <span class="code">{{ item.code }}</span>
            <span class="badge" :class="item.remaining > 0 ? 'live' : 'used'">
              {{ item.remaining > 0 ? `剩余 ${item.remaining}/${item.maxUses}` : "已用完" }}
            </span>
          </div>
          <div class="row-meta">
            <span v-if="item.note">{{ item.note }}</span>
            <span>创建于 {{ formatDate(item.createdAt) }}</span>
          </div>
        </div>
        <div class="row-actions">
          <button class="link" type="button" @click="copy(item)">
            {{ copiedId === item.id ? "已复制" : "复制" }}
          </button>
          <button class="link danger" type="button" @click="remove(item)">删除</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { api } from "../api";

const items = ref([]);
const loading = ref(true);
const error = ref("");
const creating = ref(false);
const copiedId = ref(null);
const form = ref({ note: "", maxUses: 1 });

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const data = await api.listInvites();
    items.value = data.items;
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function create() {
  error.value = "";
  creating.value = true;
  try {
    await api.createInvite({
      note: form.value.note,
      maxUses: form.value.maxUses || 1,
    });
    form.value.note = "";
    form.value.maxUses = 1;
    await load();
  } catch (err) {
    error.value = err.message;
  } finally {
    creating.value = false;
  }
}

async function copy(item) {
  try {
    await navigator.clipboard.writeText(item.code);
  } catch {
    window.prompt("手动复制邀请码：", item.code);
  }
  copiedId.value = item.id;
  setTimeout(() => {
    if (copiedId.value === item.id) copiedId.value = null;
  }, 1500);
}

async function remove(item) {
  if (!window.confirm(`确定删除邀请码 ${item.code}？`)) return;
  try {
    await api.deleteInvite(item.id);
    items.value = items.value.filter((c) => c.id !== item.id);
  } catch (err) {
    error.value = err.message;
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

.create-panel {
  padding: 16px 18px;
  margin-bottom: 18px;
}

.row-fields {
  display: flex;
  align-items: flex-end;
  gap: 14px;
}

.grow {
  flex: 1;
  margin-bottom: 0;
}

.uses-field {
  width: 110px;
  flex: none;
  margin-bottom: 0;
}

.create-btn {
  flex: none;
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

.code {
  font-family: Consolas, "Liberation Mono", monospace;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--accent);
}

.badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--muted);
}

.badge.live {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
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
  display: flex;
  align-items: center;
  gap: 14px;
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

.link:hover {
  color: var(--accent);
}

.link.danger:hover {
  color: #ff8b93;
}

@media (max-width: 600px) {
  .row-fields {
    flex-direction: column;
    align-items: stretch;
  }

  .uses-field {
    width: 100%;
  }

  .row {
    flex-direction: column;
    align-items: stretch;
  }

  .row-actions {
    justify-content: flex-end;
  }
}
</style>
