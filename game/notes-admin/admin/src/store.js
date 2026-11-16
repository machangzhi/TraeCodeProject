import { reactive } from "vue";

const TOKEN_KEY = "notes_admin_token";

export const store = reactive({
  token: localStorage.getItem(TOKEN_KEY) || "",
  user: null,
});

export function getToken() {
  return store.token;
}

export function setSession(token, user) {
  store.token = token || "";
  store.user = user || null;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    // 记住这台设备进过后台：首页会显示只有本人可见的入口
    localStorage.setItem("notes_admin_known", "1");
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function clearSession() {
  setSession("", null);
}
