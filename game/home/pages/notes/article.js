(function () {
  var titleEl = document.getElementById("title");
  var metaEl = document.getElementById("meta");
  var tagsEl = document.getElementById("tags");
  var contentEl = document.getElementById("content");
  var statusEl = document.getElementById("status");

  var params = new URLSearchParams(window.location.search);
  var id = Number(params.get("id"));

  function formatDate(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function fail(message) {
    titleEl.textContent = "文章不存在";
    contentEl.innerHTML = "";
    statusEl.hidden = false;
    statusEl.textContent = message;
  }

  async function load() {
    if (!Number.isInteger(id) || id <= 0) {
      fail("链接缺少文章编号");
      return;
    }

    try {
      var res = await fetch("/api/articles/" + id);
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载失败");

      var item = data.item;
      document.title = item.title + " · 笔记";
      titleEl.textContent = item.title;

      var author = document.createElement("span");
      author.textContent = item.author.displayName;
      metaEl.appendChild(author);

      var date = document.createElement("span");
      date.textContent = formatDate(item.createdAt);
      metaEl.appendChild(date);

      var views = document.createElement("span");
      views.textContent = "阅读 " + item.views;
      metaEl.appendChild(views);

      (item.tags || []).forEach(function (tag) {
        var tagEl = document.createElement("span");
        tagEl.className = "tag";
        tagEl.textContent = "#" + tag;
        tagsEl.appendChild(tagEl);
      });

      // contentHtml 已由后端 sanitize-html 过滤
      contentEl.innerHTML = item.contentHtml || "";
    } catch (err) {
      fail(err.message || "加载失败");
    }
  }

  load();
})();
