<template>
  <div class="shell">
    <header v-if="store.user" class="topbar">
      <RouterLink class="brand" to="/articles">内容管理</RouterLink>
      <div class="top-actions">
        <RouterLink v-if="store.user.role === 'admin'" class="ghost" to="/users">用户</RouterLink>
        <RouterLink v-if="store.user.role === 'admin'" class="ghost" to="/invites">邀请码</RouterLink>
        <a class="ghost" href="/notes/" target="_blank" rel="noopener">查看笔记站</a>
        <a class="ghost" href="/assistant/" target="_blank" rel="noopener">站长助理</a>
        <span class="who">{{ store.user.displayName }}</span>
        <button class="ghost" type="button" @click="logout">退出</button>
      </div>
    </header>
    <main class="page">
      <RouterView />
    </main>
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import { useRouter } from "vue-router";
import { store, getToken, setSession, clearSession } from "./store";
import { api } from "./api";

const router = useRouter();

onMounted(async () => {
  if (!getToken()) return;
  try {
    const { user } = await api.me();
    setSession(getToken(), user);
  } catch {
    clearSession();
    router.replace("/login");
  }
});

function logout() {
  clearSession();
  router.replace("/login");
}
</script>
