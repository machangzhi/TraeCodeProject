<template>
  <section>
    <div class="page-head">
      <div>
        <h1 class="title">{{ isEdit ? "编辑文章" : "写新文章" }}</h1>
        <p class="sub">
          <template v-if="isAdmin">正文使用 Markdown，勾选「发布」后立即展示在笔记站</template>
          <template v-else>正文使用 Markdown，提交后需管理员审核通过才会展示在笔记站</template>
        </p>
      </div>
      <RouterLink class="ghost" to="/articles">返回列表</RouterLink>
    </div>

    <p v-if="error" class="alert">{{ error }}</p>

    <p v-if="reviewNote" class="review-note">驳回原因：{{ reviewNote }}</p>

    <div class="panel form-panel">
      <div class="row-fields">
        <div class="field grow">
          <label for="title">标题</label>
          <input id="title" v-model.trim="form.title" type="text" maxlength="160" placeholder="文章标题" />
        </div>
        <div class="field tags-field">
          <label for="tags">标签</label>
          <input id="tags" v-model.trim="form.tags" type="text" placeholder="逗号分隔，最多 6 个" />
        </div>
      </div>

      <div class="field">
        <label for="summary">摘要</label>
        <input id="summary" v-model.trim="form.summary" type="text" maxlength="300" placeholder="留空则自动截取正文" />
      </div>

      <div class="editor">
        <div class="pane">
          <label class="pane-label" for="content">Markdown 正文</label>
          <textarea id="content" v-model="form.content" spellcheck="false" placeholder="# 标题&#10;&#10;开始写作…"></textarea>
        </div>
        <div class="pane">
          <label class="pane-label">预览</label>
          <article class="preview markdown-body" v-html="previewHtml"></article>
        </div>
      </div>

      <div class="form-actions">
        <label class="publish">
          <input v-model="form.published" type="checkbox" />
          <span>{{ isAdmin ? "立即发布" : "提交审核" }}</span>
        </label>
        <span v-if="isEdit && statusLabel" class="status-tip">当前状态：{{ statusLabel }}</span>
        <button class="btn" type="button" :disabled="saving" @click="save">
          {{ saving ? "保存中…" : "保存" }}
        </button>
        <RouterLink class="ghost" to="/articles">取消</RouterLink>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { api } from "../api";
import { store } from "../store";

const STATUS_LABELS = {
  draft: "草稿",
  pending: "待审核",
  approved: "已发布",
  rejected: "未通过，修改后可再次提交",
};

const route = useRoute();
const router = useRouter();
const articleId = route.params.id ? Number(route.params.id) : null;
const isEdit = computed(() => Boolean(articleId));
const isAdmin = computed(() => store.user && store.user.role === "admin");
const statusLabel = ref("");
const reviewNote = ref("");

const form = ref({
  title: "",
  summary: "",
  tags: "",
  content: "",
  published: false,
});
const error = ref("");
const saving = ref(false);

const previewHtml = computed(() =>
  DOMPurify.sanitize(marked.parse(form.value.content || ""))
);

onMounted(async () => {
  if (!articleId) return;
  try {
    const { item } = await api.getArticle(articleId);
    form.value = {
      title: item.title,
      summary: item.summary,
      tags: item.tags.join(", "),
      content: item.content,
      published: item.published,
    };
    statusLabel.value = STATUS_LABELS[item.status] || "";
    reviewNote.value = item.status === "rejected" ? item.reviewNote || "" : "";
  } catch (err) {
    error.value = err.message;
  }
});

async function save() {
  error.value = "";
  if (!form.value.title) {
    error.value = "请填写标题";
    return;
  }
  if (!form.value.content.trim()) {
    error.value = "正文不能为空";
    return;
  }

  saving.value = true;
  try {
    const payload = {
      ...form.value,
      tags: form.value.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
    };
    if (isEdit.value) {
      await api.updateArticle(articleId, payload);
    } else {
      await api.createArticle(payload);
    }
    router.push("/articles");
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}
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

.form-panel {
  padding: 22px;
}

.row-fields {
  display: flex;
  gap: 14px;
}

.grow {
  flex: 1;
}

.tags-field {
  width: 200px;
  flex: none;
}

.editor {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin: 4px 0 18px;
}

.pane {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.pane-label {
  font-size: 13px;
  color: var(--muted);
}

.pane textarea {
  min-height: 460px;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 13px;
}

.preview {
  min-height: 460px;
  max-height: 720px;
  overflow: auto;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.22);
  font-size: 14px;
  line-height: 1.8;
  word-break: break-word;
}

.preview h1,
.preview h2,
.preview h3 {
  margin: 14px 0 8px;
  font-weight: 600;
}

.preview h1 {
  font-size: 22px;
}

.preview h2 {
  font-size: 18px;
}

.preview h3 {
  font-size: 16px;
}

.preview p {
  margin: 8px 0;
}

.preview ul,
.preview ol {
  margin: 8px 0 8px 22px;
}

.preview img {
  max-width: 100%;
  border-radius: 8px;
}

.preview code {
  padding: 2px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.1);
  font-family: Consolas, monospace;
  font-size: 0.92em;
}

.preview pre {
  margin: 10px 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.34);
  overflow: auto;
}

.preview pre code {
  padding: 0;
  background: none;
}

.preview a {
  color: var(--accent);
}

.preview blockquote {
  margin: 10px 0;
  padding: 4px 12px;
  border-left: 3px solid var(--accent);
  color: var(--muted);
}

.publish {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-right: auto;
  font-size: 13px;
  color: var(--muted);
  cursor: pointer;
}

.publish input {
  accent-color: var(--accent);
}

.status-tip {
  font-size: 12px;
  color: var(--muted);
}

.review-note {
  margin-bottom: 14px;
  padding: 10px 12px;
  border-left: 2px solid #ff8b93;
  border-radius: 4px;
  background: rgba(255, 139, 147, 0.08);
  font-size: 13px;
  line-height: 1.6;
  color: #ffb0b5;
}

@media (max-width: 760px) {
  .row-fields {
    flex-direction: column;
    gap: 0;
  }

  .tags-field {
    width: 100%;
  }

  .editor {
    grid-template-columns: 1fr;
  }

  .pane textarea,
  .preview {
    min-height: 300px;
  }
}
</style>
