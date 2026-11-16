<template>
  <section class="panel auth">
    <h1>登录</h1>
    <p class="sub">输入账号密码进入内容管理后台</p>

    <p v-if="error" class="alert">{{ error }}</p>

    <form @submit.prevent="submit">
      <div class="field">
        <label for="username">用户名</label>
        <input id="username" v-model.trim="username" type="text" autocomplete="username" required />
      </div>
      <div class="field">
        <label for="password">密码</label>
        <input id="password" v-model="password" type="password" autocomplete="current-password" required />
      </div>
      <div class="form-actions">
        <button class="btn" type="submit" :disabled="loading">
          {{ loading ? "登录中…" : "登录" }}
        </button>
        <RouterLink to="/register">还没有账号？注册</RouterLink>
      </div>
    </form>
  </section>
</template>

<script setup>
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "../api";
import { setSession } from "../store";

const router = useRouter();
const route = useRoute();
const username = ref("");
const password = ref("");
const error = ref("");
const loading = ref(false);

async function submit() {
  error.value = "";
  loading.value = true;
  try {
    const data = await api.login({ username: username.value, password: password.value });
    setSession(data.token, data.user);
    router.replace(String(route.query.redirect || "/articles"));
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
