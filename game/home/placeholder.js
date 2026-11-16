/* 占位页：按 body[data-module] 从 modules.json 取模块信息填充页面 */
(function () {
  "use strict";

  var moduleId = document.body.getAttribute("data-module");
  if (!moduleId) return;

  var iconEl = document.getElementById("icon");
  var nameEl = document.getElementById("name");
  var descEl = document.getElementById("desc");

  function apply(m) {
    if (iconEl && m.icon) iconEl.textContent = m.icon;
    if (nameEl && m.name) nameEl.textContent = m.name;
    if (descEl && m.desc) descEl.textContent = m.desc;
    if (m.name) document.title = m.name + " · 建设中";
  }

  fetch("/modules.json", { cache: "no-cache" })
    .then(function (res) {
      return res.ok ? res.json() : null;
    })
    .then(function (list) {
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === moduleId) {
          apply(list[i]);
          return;
        }
      }
    })
    .catch(function () {
      /* 拉取失败时保留 HTML 中写好的兜底文案 */
    });
})();
