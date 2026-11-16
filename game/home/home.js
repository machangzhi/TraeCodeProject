/* 首页：读取 modules.json 渲染模块卡片 */
(function () {
  "use strict";

  var grid = document.getElementById("moduleGrid");
  var hint = document.getElementById("gridHint");

  function showError(msg) {
    hint.textContent = msg;
    hint.classList.add("error");
  }

  // 契约校验：id/name/desc/icon 必填；status 为 live 时 url 必填
  function isValidModule(m) {
    if (!m || typeof m !== "object") return false;
    if (!m.id || !m.name || !m.desc || !m.icon) return false;
    if (m.status !== "live" && m.status !== "wip") return false;
    if (m.status === "live" && !m.url) return false;
    return true;
  }

  function render(modules) {
    grid.innerHTML = "";
    modules.forEach(function (m) {
      if (!isValidModule(m)) return; // 跳过坏数据，不影响其他卡片

      var card;
      var linkable = m.status === "live" || (m.status === "wip" && m.url);
      if (linkable) {
        card = document.createElement("a");
        card.href = m.url;
      } else {
        card = document.createElement("div");
      }
      card.className = "card " + m.status + (linkable ? " linkable" : "");

      var icon = document.createElement("span");
      icon.className = "card-icon";
      icon.textContent = m.icon;

      var name = document.createElement("span");
      name.className = "card-name";
      name.textContent = m.name;

      var desc = document.createElement("span");
      desc.className = "card-desc";
      desc.textContent = m.desc;

      var badge = document.createElement("span");
      badge.className = "card-badge";
      badge.textContent = m.status === "live" ? "进入" : "敬请期待";

      card.appendChild(icon);
      card.appendChild(name);
      card.appendChild(desc);
      card.appendChild(badge);
      grid.appendChild(card);
    });

    if (!grid.children.length) {
      grid.innerHTML = '<p class="grid-hint">暂无可用模块</p>';
    }
  }

  // 隐藏入口：页脚连点 3 次进入后台；登录过的设备右下角出现小锁
  (function () {
    var footer = document.querySelector(".footer");
    var clicks = 0;

    if (footer) {
      footer.addEventListener("click", function () {
        clicks += 1;
        if (clicks >= 3) {
          clicks = 0;
          window.location.href = "/admin/";
        }
      });
    }

    var known =
      localStorage.getItem("notes_admin_known") === "1" ||
      Boolean(localStorage.getItem("notes_admin_token"));
    if (!known) return;

    var lock = document.createElement("a");
    lock.className = "admin-lock";
    lock.href = "/admin/";
    lock.title = "内容管理";
    lock.setAttribute("aria-label", "内容管理");
    lock.textContent = "🔒";
    document.body.appendChild(lock);
  })();

  fetch("modules.json", { cache: "no-cache" })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      if (!Array.isArray(data)) throw new Error("模块清单格式错误");
      render(data);
    })
    .catch(function () {
      showError("模块清单加载失败，请刷新重试");
    });
})();
