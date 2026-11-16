(function () {
  var PAGE_SIZE = 8;
  var listEl = document.getElementById("list");
  var statusEl = document.getElementById("status");
  var moreBtn = document.getElementById("more");
  var totalEl = document.getElementById("total");
  var searchEl = document.getElementById("search");

  var page = 1;
  var keyword = "";
  var loading = false;
  var total = 0;

  function formatDate(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function createItem(item) {
    var link = document.createElement("a");
    link.className = "item";
    link.href = "/notes/article.html?id=" + item.id;

    var title = document.createElement("div");
    title.className = "item-title";
    title.textContent = item.title;

    var summary = document.createElement("div");
    summary.className = "item-summary";
    summary.textContent = item.summary;

    var meta = document.createElement("div");
    meta.className = "item-meta";

    var author = document.createElement("span");
    author.textContent = item.author.displayName;
    meta.appendChild(author);

    var date = document.createElement("span");
    date.textContent = formatDate(item.createdAt);
    meta.appendChild(date);

    var views = document.createElement("span");
    views.textContent = "阅读 " + item.views;
    meta.appendChild(views);

    (item.tags || []).forEach(function (tag) {
      var tagEl = document.createElement("span");
      tagEl.className = "tag";
      tagEl.textContent = "#" + tag;
      meta.appendChild(tagEl);
    });

    link.appendChild(title);
    link.appendChild(summary);
    link.appendChild(meta);
    return link;
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || "";
    statusEl.hidden = !text;
    statusEl.style.color = isError ? "#ff7a85" : "";
  }

  async function load(reset) {
    if (loading) return;
    loading = true;
    if (reset) {
      page = 1;
      listEl.innerHTML = "";
      totalEl.textContent = "0";
    }
    setStatus("加载中…");
    moreBtn.hidden = true;

    try {
      var url = "/api/articles?page=" + page + "&pageSize=" + PAGE_SIZE;
      if (keyword) url += "&q=" + encodeURIComponent(keyword);
      var res = await fetch(url);
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载失败");

      total = data.total;
      totalEl.textContent = String(total);

      if (!data.items.length) {
        setStatus(keyword ? "没有匹配的文章" : "还没有文章，去后台发布第一篇吧");
      } else {
        setStatus("");
        data.items.forEach(function (item) {
          listEl.appendChild(createItem(item));
        });
      }

      var loaded = (page - 1) * PAGE_SIZE + data.items.length;
      moreBtn.hidden = loaded >= total;
      if (!moreBtn.hidden) moreBtn.textContent = "加载更多（已显示 " + loaded + "/" + total + "）";
    } catch (err) {
      setStatus(err.message || "加载失败，点击重试", true);
      if (!listEl.children.length) {
        moreBtn.hidden = true;
      }
    } finally {
      loading = false;
    }
  }

  moreBtn.addEventListener("click", function () {
    page += 1;
    load(false);
  });

  var timer = null;
  searchEl.addEventListener("input", function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      keyword = searchEl.value.trim();
      load(true);
    }, 300);
  });

  load(true);
})();
