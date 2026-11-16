<template>
  <section class="panel auth">
    <h1>注册</h1>
    <p class="sub">注册后即可发布与管理自己的文章</p>

    <p v-if="error" class="alert">{{ error }}</p>

    <form @submit.prevent="submit">
      <div class="field">
        <label for="username">用户名</label>
        <input id="username" v-model.trim="username" type="text" autocomplete="username" required placeholder="3-20 位字母、数字或下划线" />
      </div>
      <div class="field">
        <label for="displayName">昵称</label>
        <input id="displayName" v-model.trim="displayName" type="text" maxlength="20" placeholder="可选，默认同用户名" />
      </div>
      <div class="field">
        <label for="password">密码</label>
        <input id="password" v-model="password" type="password" autocomplete="new-password" required placeholder="至少 6 位" />
      </div>
      <div class="field">
        <label for="inviteCode">邀请码</label>
        <input id="inviteCode" v-model.trim="inviteCode" type="text" placeholder="向管理员索取（首个注册账号可留空）" />
      </div>
      <div class="form-actions">
        <button class="btn" type="submit" :disabled="loading">
          {{ loading ? "注册中…" : "注册" }}
        </button>
        <RouterLink to="/login">已有账号？登录</RouterLink>
      </div>
    </form>
  </section>
</template>

<script setup>
import { ref } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";
import { setSession } from "../store";

const router = useRouter();
const username = ref("");
const displayName = ref("");
const password = ref("");
const inviteCode = ref("");
const error = ref("");
const loading = ref(false);

async function submit() {
  error.value = "";
  loading.value = true;
  try {
    const data = await api.register({
      username: username.value,
      password: password.value,
      displayName: displayName.value,
      inviteCode: inviteCode.value,
    });
    setSession(data.token, data.user);
    router.replace("/articles");
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.auth {
  width: min(100%, 380px);
  margin: 8vh auto 0;
}

.auth h1 {
  margin-bottom: 4px;
}

form {
  margin-top: 22px;
}

.form-actions {
  justify-content: space-between;
  margin-top: 8px;
}

.form-actions a {
  font-size: 13px;
  color: var(--muted);
}

.form-actions a:hover {
  color: var(--accent);
}
</style>
