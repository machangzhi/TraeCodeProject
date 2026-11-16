<template>
  <section>
    <div class="page-head">
      <div>
        <h1 class="title">{{ isAdmin ? "文章管理" : "我的文章" }}</h1>
        <p class="sub">
          <template v-if="isAdmin">共 {{ items.length }} 篇，待审核 {{ pendingCount }} 篇</template>
          <template v-else>共 {{ items.length }} 篇，草稿与待审核文章不会出现在笔记站</template>
        </p>
      </div>
      <RouterLink class="btn" to="/new">写新文章</RouterLink>
    </div>

    <p v-if="error" class="alert">{{ error }}</p>

    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="!items.length" class="empty">还没有文章，点击「写新文章」开始</div>

    <ul v-else class="list">
      <li v-for="item in items" :key="item.id" class="row">
        <div class="row-main">
          <div class="row-title">
            <span class="name">{{ item.title }}</span>
            <span class="badge" :class="STATUS_META[item.status].cls">
              {{ STATUS_META[item.status].label }}
            </span>
          </div>
          <div class="row-meta">
            <span v-if="isAdmin" class="author">{{ item.author.displayName }}</span>
            <span>{{ formatDate(item.updatedAt) }}</span>
            <span v-if="item.status === 'approved'">阅读 {{ item.views }}</span>
            <span v-for="tag in item.tags" :key="tag" class="tag">#{{ tag }}</span>
          </div>
          <p v-if="item.status === 'rejected' && item.reviewNote" class="reject-reason">
            驳回原因：{{ item.reviewNote }}
          </p>
        </div>
        <div class="row-actions">
          <a
            v-if="item.status === 'approved'"
            class="link"
            :href="`/notes/article.html?id=${item.id}`"
            target="_blank"
            rel="noopener"
          >查看</a>
          <template v-if="isAdmin && item.status !== 'approved'">
            <button class="link approve" type="button" @click="approve(item)">通过</button>
            <button
              v-if="item.status === 'pending'"
              class="link danger"
              type="button"
              @click="openReject(item)"
            >驳回</button>
          </template>
          <RouterLink class="link" :to="`/edit/${item.id}`">编辑</RouterLink>
          <button class="link danger" type="button" @click="remove(item)">删除</button>
        </div>
      </li>
    </ul>

    <div v-if="rejectTarget" class="modal-mask" @click.self="closeReject">
      <div class="modal">
        <h2 class="modal-title">驳回文章</h2>
        <p class="modal-sub">驳回原因会展示给作者，必填，最多 200 字</p>
        <div class="field modal-field">
          <label for="rejectReason">驳回原因</label>
          <textarea
            id="rejectReason"
            v-model="rejectReason"
            rows="4"
            maxlength="200"
            placeholder="例如：内容过于简略，请补充完整后再提交"
          ></textarea>
          <span class="counter">{{ rejectReason.trim().length }}/200</span>
        </div>
        <p v-if="rejectError" class="alert">{{ rejectError }}</p>
        <div class="modal-actions">
          <button class="ghost" type="button" @click="closeReject">取消</button>
          <button class="btn" type="button" :disabled="rejecting" @click="submitReject">
            {{ rejecting ? "提交中…" : "确认驳回" }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import { store } from "../store";

const STATUS_META = {
  draft: { label: "草稿", cls: "draft" },
  pending: { label: "待审核", cls: "pending" },
  approved: { label: "已发布", cls: "live" },
  rejected: { label: "未通过", cls: "rejected" },
};

const items = ref([]);
const loading = ref(true);
const error = ref("");
const rejectTarget = ref(null);
const rejectReason = ref("");
const rejectError = ref("");
const rejecting = ref(false);

const isAdmin = computed(() => store.user && store.user.role === "admin");
const pendingCount = computed(
  () => items.value.filter((a) => a.status === "pending").length
);

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const data = isAdmin.value ? await api.allArticles() : await api.myArticles();
    items.value = data.items;
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function approve(item) {
  error.value = "";
  try {
    await api.approveArticle(item.id);
    item.status = "approved";
  } catch (err) {
    error.value = err.message;
  }
}

function openReject(item) {
  rejectTarget.value = item;
  rejectReason.value = "";
  rejectError.value = "";
}

function closeReject() {
  rejectTarget.value = null;
  rejectReason.value = "";
  rejectError.value = "";
}

async function submitReject() {
  const reason = rejectReason.value.trim();
  if (!reason) {
    rejectError.value = "请填写驳回原因";
    return;
  }
  rejecting.value = true;
  rejectError.value = "";
  try {
    await api.rejectArticle(rejectTarget.value.id, reason);
    rejectTarget.value.status = "rejected";
    rejectTarget.value.reviewNote = reason;
    closeReject();
  } catch (err) {
    rejectError.value = err.message;
  } finally {
    rejecting.value = false;
  }
}

async function remove(item) {
  const who = isAdmin.value ? `作者「${item.author.displayName}」的` : "";
  if (!window.confirm(`确定删除${who}《${item.title}》？该操作不可恢复。`)) return;
  try {
    await api.deleteArticle(item.id);
    items.value = items.value.filter((a) => a.id !== item.id);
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
  transition: background 0.15s ease, border-color 0.15s ease;
}

.row:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(123, 216, 143, 0.45);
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
  gap: 8px;
  font-size: 15px;
  font-weight: 500;
  overflow: hidden;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.badge {
  flex: none;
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

.badge.pending {
  border-color: #e0a458;
  background: rgba(224, 164, 88, 0.14);
  color: #e0a458;
}

.badge.rejected {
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

.author {
  color: var(--text);
  opacity: 0.85;
}

.tag {
  color: rgba(123, 216, 143, 0.75);
}

.reject-reason {
  margin-top: 2px;
  padding: 8px 10px;
  border-left: 2px solid #ff8b93;
  border-radius: 4px;
  background: rgba(255, 139, 147, 0.08);
  font-size: 12px;
  line-height: 1.6;
  color: #ffb0b5;
  word-break: break-word;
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

.link.approve {
  color: var(--accent);
}

.link.danger:hover {
  color: #ff8b93;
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
  width: min(100%, 420px);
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
  position: relative;
  margin: 16px 0 4px;
}

.counter {
  display: block;
  margin-top: 4px;
  text-align: right;
  font-size: 11px;
  color: var(--muted);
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
    justify-content: flex-end;
    flex-wrap: wrap;
  }
}
</style>
