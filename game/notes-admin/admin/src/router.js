import { createRouter, createWebHistory } from "vue-router";
import { getToken, store } from "./store";
import LoginView from "./views/LoginView.vue";
import RegisterView from "./views/RegisterView.vue";
import ArticleListView from "./views/ArticleListView.vue";
import ArticleEditView from "./views/ArticleEditView.vue";
import InvitesView from "./views/InvitesView.vue";
import UsersView from "./views/UsersView.vue";

const router = createRouter({
  history: createWebHistory("/admin/"),
  routes: [
    { path: "/", redirect: "/articles" },
    { path: "/login", component: LoginView, meta: { guest: true } },
    { path: "/register", component: RegisterView, meta: { guest: true } },
    { path: "/articles", component: ArticleListView, meta: { auth: true } },
    { path: "/new", component: ArticleEditView, meta: { auth: true } },
    { path: "/edit/:id", component: ArticleEditView, meta: { auth: true } },
    { path: "/invites", component: InvitesView, meta: { auth: true, admin: true } },
    { path: "/users", component: UsersView, meta: { auth: true, admin: true } },
    { path: "/:pathMatch(.*)*", redirect: "/articles" },
  ],
});

router.beforeEach((to) => {
  const token = getToken();
  if (to.meta.auth && !token) {
    return { path: "/login", query: { redirect: to.fullPath } };
  }
  if (to.meta.guest && token) {
    return { path: "/articles" };
  }
  if (to.meta.admin && store.user && store.user.role !== "admin") {
    return { path: "/articles" };
  }
  return true;
});

export default router;
