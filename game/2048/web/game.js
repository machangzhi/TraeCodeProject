(function () {
  "use strict";

  var SIZE = 4;
  var STORAGE_KEY = "best2048";
  var MOVE_MS = 120;
  var SPAWN_RATE = 0.9;

  var boardEl = document.getElementById("board");
  var layer = document.getElementById("tiles");
  var scoreEl = document.getElementById("score");
  var bestEl = document.getElementById("best");
  var overlay = document.getElementById("overlay");
  var overlayTitle = document.getElementById("overlayTitle");
  var overlayHint = document.getElementById("overlayHint");
  var continueBtn = document.getElementById("continueBtn");

  var tiles = [];
  var nextId = 1;
  var score = 0;
  var best = Number(localStorage.getItem(STORAGE_KEY)) || 0;
  var over = false;
  var won = false;
  var keepGoing = false;
  var locked = false;
  var timer = null;

  var grid = document.querySelector(".grid");
  for (var i = 0; i < SIZE * SIZE; i += 1) {
    grid.appendChild(document.createElement("div"));
  }

  bestEl.textContent = best;

  function metrics() {
    var gap = parseFloat(getComputedStyle(boardEl).getPropertyValue("--gap")) || 10;
    var width = layer.clientWidth;
    var size = (width - gap * (SIZE - 1)) / SIZE;
    return { gap: gap, size: size };
  }

  function valueClass(value) {
    if (value > 2048) return "vhigh";
    return "v" + value;
  }

  function render() {
    var m = metrics();
    var alive = {};
    tiles.forEach(function (t) {
      alive[t.id] = true;
    });
    Array.prototype.slice.call(layer.children).forEach(function (el) {
      if (!alive[Number(el.dataset.id)]) el.parentNode.removeChild(el);
    });

    tiles.forEach(function (t) {
      var el = layer.querySelector('[data-id="' + t.id + '"]');
      if (!el) {
        el = document.createElement("div");
        el.dataset.id = String(t.id);
        layer.appendChild(el);
      }
      el.className = "tile " + valueClass(t.value) + (t.isNew ? " new" : "");
      el.textContent = String(t.value);
      el.style.width = m.size + "px";
      el.style.height = m.size + "px";
      el.style.fontSize = Math.max(14, m.size * (t.value >= 1000 ? 0.24 : 0.3)) + "px";
      el.style.transform = "translate(" +
        (t.col * (m.size + m.gap)) + "px," + (t.row * (m.size + m.gap)) + "px)";
      t.isNew = false;
    });
  }

  function setScore(value) {
    score = value;
    scoreEl.textContent = score;
    if (score > best) {
      best = score;
      bestEl.textContent = best;
      localStorage.setItem(STORAGE_KEY, String(best));
    }
  }

  function emptyCells() {
    var used = {};
    tiles.forEach(function (t) {
      used[t.row + "_" + t.col] = true;
    });
    var cells = [];
    for (var r = 0; r < SIZE; r += 1) {
      for (var c = 0; c < SIZE; c += 1) {
        if (!used[r + "_" + c]) cells.push([r, c]);
      }
    }
    return cells;
  }

  function spawn() {
    var cells = emptyCells();
    if (!cells.length) return;
    var cell = cells[Math.floor(Math.random() * cells.length)];
    tiles.push({
      id: nextId,
      value: Math.random() < SPAWN_RATE ? 2 : 4,
      row: cell[0],
      col: cell[1],
      isNew: true
    });
    nextId += 1;
  }

  function lineCells(dir, index) {
    var cells = [];
    for (var k = 0; k < SIZE; k += 1) {
      if (dir === "left") cells.push([index, k]);
      else if (dir === "right") cells.push([index, SIZE - 1 - k]);
      else if (dir === "up") cells.push([k, index]);
      else cells.push([SIZE - 1 - k, index]);
    }
    return cells;
  }

  function move(dir) {
    if (locked || over || !overlay.hidden) return;

    var byCell = {};
    tiles.forEach(function (t) {
      byCell[t.row + "_" + t.col] = t;
    });

    var moved = false;
    var gained = 0;
    var merges = [];
    var absorbed = {};

    for (var index = 0; index < SIZE; index += 1) {
      var cells = lineCells(dir, index);
      var lineTiles = [];
      cells.forEach(function (cell) {
        var t = byCell[cell[0] + "_" + cell[1]];
        if (t) lineTiles.push(t);
      });

      var results = [];
      lineTiles.forEach(function (t) {
        var last = results[results.length - 1];
        if (last && !last.merged && last.value === t.value) {
          last.absorbed.push(t);
          last.value *= 2;
          last.merged = true;
          gained += last.value;
        } else {
          results.push({ tile: t, value: t.value, absorbed: [], merged: false });
        }
      });

      results.forEach(function (res, j) {
        var cell = cells[j];
        var group = [res.tile].concat(res.absorbed);
        group.forEach(function (t) {
          if (t.row !== cell[0] || t.col !== cell[1]) moved = true;
          t.row = cell[0];
          t.col = cell[1];
        });
        if (res.merged) {
          moved = true;
          merges.push({ tile: res.tile, value: res.value });
          res.absorbed.forEach(function (t) {
            absorbed[t.id] = true;
          });
        }
      });
    }

    if (!moved) return;

    locked = true;
    if (gained) setScore(score + gained);
    render();

    timer = setTimeout(function () {
      merges.forEach(function (m) {
        m.tile.value = m.value;
      });
      tiles = tiles.filter(function (t) {
        return !absorbed[t.id];
      });
      spawn();
      render();
      merges.forEach(function (m) {
        var el = layer.querySelector('[data-id="' + m.tile.id + '"]');
        if (el) el.classList.add("merged");
      });
      locked = false;
      checkState();
    }, MOVE_MS);
  }

  function canMove() {
    if (tiles.length < SIZE * SIZE) return true;
    var values = {};
    tiles.forEach(function (t) {
      values[t.row + "_" + t.col] = t.value;
    });
    for (var r = 0; r < SIZE; r += 1) {
      for (var c = 0; c < SIZE; c += 1) {
        if (c < SIZE - 1 && values[r + "_" + c] === values[r + "_" + (c + 1)]) return true;
        if (r < SIZE - 1 && values[r + "_" + c] === values[(r + 1) + "_" + c]) return true;
      }
    }
    return false;
  }

  function showOverlay(isWin) {
    overlay.hidden = false;
    continueBtn.hidden = !isWin;
    if (isWin) {
      overlayTitle.textContent = "达成 2048";
      overlayHint.textContent = "还可以继续挑战更高数字";
    } else {
      overlayTitle.textContent = "游戏结束";
      overlayHint.textContent = "本局得分 " + score + " · 最高分 " + best;
    }
  }

  function checkState() {
    if (!won && !keepGoing) {
      var reached = tiles.some(function (t) {
        return t.value >= 2048;
      });
      if (reached) {
        won = true;
        showOverlay(true);
        return;
      }
    }
    if (!canMove()) {
      over = true;
      showOverlay(false);
    }
  }

  function reset() {
    clearTimeout(timer);
    locked = false;
    over = false;
    won = false;
    keepGoing = false;
    tiles = [];
    nextId = 1;
    layer.innerHTML = "";
    setScore(0);
    overlay.hidden = true;
    spawn();
    spawn();
    render();
  }

  function onKey(event) {
    var key = event.key.toLowerCase();
    var map = {
      arrowleft: "left", a: "left",
      arrowright: "right", d: "right",
      arrowup: "up", w: "up",
      arrowdown: "down", s: "down"
    };
    var dir = map[key];
    if (!dir) return;
    event.preventDefault();
    move(dir);
  }

  var startX = 0;
  var startY = 0;
  var tracking = false;

  boardEl.addEventListener("pointerdown", function (event) {
    tracking = true;
    startX = event.clientX;
    startY = event.clientY;
  });

  boardEl.addEventListener("pointerup", function (event) {
    if (!tracking) return;
    tracking = false;
    var dx = event.clientX - startX;
    var dy = event.clientY - startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? "right" : "left");
    else move(dy > 0 ? "down" : "up");
  });

  boardEl.addEventListener("pointercancel", function () {
    tracking = false;
  });

  document.getElementById("restartBtn").addEventListener("click", reset);
  document.getElementById("overlayRestart").addEventListener("click", reset);
  continueBtn.addEventListener("click", function () {
    keepGoing = true;
    overlay.hidden = true;
  });

  document.addEventListener("keydown", onKey);

  window.addEventListener("resize", function () {
    render();
  });

  reset();
})();
