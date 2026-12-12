/* 围棋网页版：Canvas 渲染 + 规则判定（提子 / 禁入点 / 打劫 / 终局数子）
   规则逻辑与同目录 go.py 保持一致，Python 端有单元测试覆盖。 */
(function () {
  "use strict";

  var EMPTY = 0, BLACK = 1, WHITE = 2;
  var DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  var KOMI = 3.75; // 黑贴 3.75 子（= 7.5 目）

  var canvas = document.getElementById("board");
  var ctx = canvas.getContext("2d");
  var statusText = document.getElementById("statusText");
  var turnIcon = document.getElementById("turnIcon");
  var capBlack = document.getElementById("capBlack");
  var capWhite = document.getElementById("capWhite");
  var passBtn = document.getElementById("passBtn");
  var undoBtn = document.getElementById("undoBtn");
  var scoreBtn = document.getElementById("scoreBtn");
  var restartBtn = document.getElementById("restartBtn");
  var sizeBtns = document.querySelectorAll(".size-btn");

  var modal = document.getElementById("scoreModal");
  var modalTitle = document.getElementById("modalTitle");
  var scoreBody = document.getElementById("scoreBody");
  var modalHint = document.getElementById("modalHint");
  var modalCloseBtn = document.getElementById("modalCloseBtn");

  var size, grid, current, captures, snapshots, moves, consecutivePasses, finished, lastMove;
  var cssSize = 0, cell = 0, padding = 0, dpr = 1;

  /* ========== 规则逻辑（与 go.py 对齐）========== */

  function cloneGrid(g) {
    return g.map(function (row) { return row.slice(); });
  }

  function newGrid(n) {
    var g = [];
    for (var r = 0; r < n; r++) g.push(new Array(n).fill(EMPTY));
    return g;
  }

  function inBoard(r, c) {
    return r >= 0 && r < size && c >= 0 && c < size;
  }

  function neighborsOf(r, c) {
    var out = [];
    for (var i = 0; i < DIRS.length; i++) {
      var nr = r + DIRS[i][0], nc = c + DIRS[i][1];
      if (inBoard(nr, nc)) out.push([nr, nc]);
    }
    return out;
  }

  function groupOf(g, r, c) {
    var color = g[r][c];
    if (color === EMPTY) return [];
    var seen = {};
    var stack = [[r, c]];
    var out = [];
    while (stack.length) {
      var p = stack.pop();
      var key = p[0] + "," + p[1];
      if (seen[key]) continue;
      seen[key] = true;
      out.push(p);
      var nb = neighborsOf(p[0], p[1]);
      for (var i = 0; i < nb.length; i++) {
        if (g[nb[i][0]][nb[i][1]] === color) stack.push(nb[i]);
      }
    }
    return out;
  }

  function libertiesOf(g, grp) {
    var set = {};
    for (var i = 0; i < grp.length; i++) {
      var nb = neighborsOf(grp[i][0], grp[i][1]);
      for (var j = 0; j < nb.length; j++) {
        if (g[nb[j][0]][nb[j][1]] === EMPTY) set[nb[j][0] + "," + nb[j][1]] = true;
      }
    }
    return Object.keys(set).length;
  }

  function snapshot(g) {
    var s = "";
    for (var r = 0; r < size; r++)
      for (var c = 0; c < size; c++) s += g[r][c];
    return s;
  }

  // 在 g 上假定 player 刚落子，提走对方无气的连通块，返回被提坐标数组
  function captureAfter(g, player) {
    var opp = player === BLACK ? WHITE : BLACK;
    var checked = {};
    var captured = [];
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (g[r][c] !== opp || checked[r + "," + c]) continue;
        var grp = groupOf(g, r, c);
        for (var k = 0; k < grp.length; k++) checked[grp[k][0] + "," + grp[k][1]] = true;
        if (libertiesOf(g, grp) === 0) {
          for (var m = 0; m < grp.length; m++) {
            g[grp[m][0]][grp[m][1]] = EMPTY;
            captured.push(grp[m]);
          }
        }
      }
    }
    return captured;
  }

  function legalMove(r, c, player) {
    if (finished) return { ok: false, reason: "对局已结束" };
    if (!inBoard(r, c)) return { ok: false, reason: "越界" };
    if (grid[r][c] !== EMPTY) return { ok: false, reason: "已有棋子" };

    var g = cloneGrid(grid);
    g[r][c] = player;
    captureAfter(g, player);
    var own = groupOf(g, r, c);
    if (libertiesOf(g, own) === 0) return { ok: false, reason: "禁入点（自杀）" };
    if (snapshots[snapshot(g)]) return { ok: false, reason: "打劫（不能立即回提）" };
    return { ok: true, reason: "" };
  }

  function play(r, c) {
    var res = legalMove(r, c, current);
    if (!res.ok) {
      flashStatus(res.reason);
      return false;
    }
    grid[r][c] = current;
    var captured = captureAfter(grid, current);
    captures[current] += captured.length;
    snapshots[snapshot(grid)] = true;
    moves.push({ type: "play", r: r, c: c, player: current });
    consecutivePasses = 0;
    lastMove = { r: r, c: c, player: current };
    current = current === BLACK ? WHITE : BLACK;
    return true;
  }

  function pass() {
    if (finished) return;
    moves.push({ type: "pass", player: current });
    consecutivePasses++;
    lastMove = null;
    current = current === BLACK ? WHITE : BLACK;
    if (consecutivePasses >= 2) {
      finished = true;
      flashStatus("双方连续停一手，对局结束");
      showScore(true);
    }
  }

  // 从 moves 重放，重建全部状态（供悔棋使用，避免快照集合维护出错）
  function rebuild() {
    grid = newGrid(size);
    current = BLACK;
    captures = {}; captures[BLACK] = 0; captures[WHITE] = 0;
    snapshots = {}; snapshots[snapshot(grid)] = true;
    consecutivePasses = 0;
    finished = false;
    lastMove = null;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (m.type === "pass") {
        consecutivePasses++;
        lastMove = null;
        current = current === BLACK ? WHITE : BLACK;
        if (consecutivePasses >= 2) { finished = true; break; }
      } else {
        grid[m.r][m.c] = m.player;
        var cap = captureAfter(grid, m.player);
        captures[m.player] += cap.length;
        snapshots[snapshot(grid)] = true;
        consecutivePasses = 0;
        lastMove = { r: m.r, c: m.c, player: m.player };
        current = m.player === BLACK ? WHITE : BLACK;
      }
    }
  }

  function undo() {
    if (moves.length === 0) return;
    moves.pop();
    rebuild();
    updateUI();
    draw();
  }

  function score() {
    var visited = newGrid(size);
    var blackT = 0, whiteT = 0, blackS = 0, whiteS = 0;
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        var v = grid[r][c];
        if (v === BLACK) blackS++;
        else if (v === WHITE) whiteS++;
        else if (!visited[r][c]) {
          var region = [], borders = {}, stack = [[r, c]];
          while (stack.length) {
            var p = stack.pop();
            if (visited[p[0]][p[1]]) continue;
            visited[p[0]][p[1]] = 1;
            region.push(p);
            var nb = neighborsOf(p[0], p[1]);
            for (var i = 0; i < nb.length; i++) {
              var nv = grid[nb[i][0]][nb[i][1]];
              if (nv === EMPTY) {
                if (!visited[nb[i][0]][nb[i][1]]) stack.push(nb[i]);
              } else {
                borders[nv] = true;
              }
            }
          }
          var keys = Object.keys(borders);
          if (keys.length === 1) {
            if (keys[0] === String(BLACK)) blackT += region.length;
            else whiteT += region.length;
          }
        }
      }
    }
    var blackTotal = blackS + blackT;
    var whiteTotal = whiteS + whiteT + KOMI;
    var winner, margin;
    if (blackTotal > whiteTotal) { winner = BLACK; margin = blackTotal - whiteTotal; }
    else if (whiteTotal > blackTotal) { winner = WHITE; margin = whiteTotal - blackTotal; }
    else { winner = 0; margin = 0; }
    return {
      black_stones: blackS, white_stones: whiteS,
      black_territory: blackT, white_territory: whiteT,
      black_total: blackTotal, white_total: Math.round(whiteTotal * 100) / 100,
      komi: KOMI, winner: winner, margin: Math.round(margin * 100) / 100
    };
  }

  /* ========== 绘制 ========== */

  function starPoints() {
    if (size === 19) {
      var m = [3, 9, 15];
    } else if (size === 13) {
      m = [3, 6, 9];
    } else if (size === 9) {
      m = [2, 4, 6];
    } else {
      m = [];
    }
    var pts = [];
    for (var i = 0; i < m.length; i++)
      for (var j = 0; j < m.length; j++) pts.push([m[i], m[j]]);
    return pts;
  }

  function resize() {
    var wrap = canvas.parentElement;
    var app = wrap.parentElement;
    wrap.style.width = "100%";
    wrap.style.height = "";
    var maxByWidth = wrap.getBoundingClientRect().width;
    var gap = parseFloat(getComputedStyle(app).rowGap) || 0;
    var others = 0, count = 0;
    for (var i = 0; i < app.children.length; i++) {
      if (app.children[i] === wrap) continue;
      others += app.children[i].getBoundingClientRect().height;
      count++;
    }
    var bodyStyle = getComputedStyle(document.body);
    var paddingY = parseFloat(bodyStyle.paddingTop) + parseFloat(bodyStyle.paddingBottom);
    var maxByHeight = window.innerHeight - others - gap * count - paddingY;
    var side = Math.max(220, Math.floor(Math.min(maxByWidth, maxByHeight, 560)));
    wrap.style.width = side + "px";
    wrap.style.height = side + "px";

    cssSize = side;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    canvas.style.width = cssSize + "px";
    canvas.style.height = cssSize + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    padding = cssSize * 0.04;
    cell = (cssSize - padding * 2) / (size - 1);
    draw();
  }

  function intersection(r, c) {
    return { x: padding + c * cell, y: padding + r * cell };
  }

  function draw() {
    var bg = ctx.createLinearGradient(0, 0, cssSize, cssSize);
    bg.addColorStop(0, "#e8c17a");
    bg.addColorStop(0.5, "#dfae5e");
    bg.addColorStop(1, "#d49c47");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssSize, cssSize);

    // 棋盘线
    ctx.strokeStyle = "#5d4119";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 0; i < size; i++) {
      var p = intersection(i, i);
      ctx.moveTo(padding, p.y);
      ctx.lineTo(cssSize - padding, p.y);
      ctx.moveTo(p.x, padding);
      ctx.lineTo(p.x, cssSize - padding);
    }
    ctx.stroke();

    // 星位
    ctx.fillStyle = "#5d4119";
    var sp = starPoints();
    for (var s = 0; s < sp.length; s++) {
      var pt = intersection(sp[s][0], sp[s][1]);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(2.5, cell * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }

    var radius = cell * 0.44;
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (grid[r][c] !== EMPTY) drawStone(r, c, grid[r][c], radius);
      }
    }

    // 最后一手标记
    if (lastMove) {
      var lp = intersection(lastMove.r, lastMove.c);
      ctx.strokeStyle = lastMove.player === BLACK ? "#ff5a5a" : "#e0313f";
      ctx.lineWidth = Math.max(2, cell * 0.08);
      ctx.beginPath();
      ctx.arc(lp.x, lp.y, radius * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawStone(r, c, player, radius) {
    var pt = intersection(r, c);
    var grad = ctx.createRadialGradient(
      pt.x - radius * 0.35, pt.y - radius * 0.35, radius * 0.1,
      pt.x, pt.y, radius
    );
    if (player === BLACK) {
      grad.addColorStop(0, "#6f6f6f");
      grad.addColorStop(1, "#080808");
    } else {
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(1, "#c7c7cf");
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.25)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /* ========== UI ========== */

  function updateUI() {
    capBlack.textContent = captures[BLACK];
    capWhite.textContent = captures[WHITE];
    undoBtn.disabled = moves.length === 0;
    if (finished) {
      turnIcon.style.display = "none";
      statusText.textContent = "对局结束";
      return;
    }
    turnIcon.style.display = "inline-block";
    turnIcon.className = "stone-icon " + (current === BLACK ? "black" : "white");
    statusText.textContent = (current === BLACK ? "黑棋回合" : "白棋回合") +
      (consecutivePasses === 1 ? "（对方已停一手）" : "");
  }

  var flashTimer = null;
  function flashStatus(msg) {
    var prev = statusText.textContent;
    statusText.textContent = msg;
    statusText.style.color = "#ff7a85";
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () {
      statusText.style.color = "";
      if (!finished) updateUI();
    }, 1400);
  }

  function showScore(autoFinished) {
    var s = score();
    var winnerName = s.winner === BLACK ? "黑棋" : (s.winner === WHITE ? "白棋" : "和棋");
    var marginTxt = s.margin > 0 ? ("胜 " + s.margin + " 子") : "";
    modalTitle.textContent = autoFinished ? "终局数子（双方停一手）" : "当前局面数子";
    scoreBody.innerHTML =
      '<div class="row"><span>黑：子 + 空</span><b>' + s.black_total + '</b></div>' +
      '<div class="row"><span>白：子 + 空 + 贴目 ' + s.komi + '</span><b>' + s.white_total + '</b></div>' +
      '<div class="row"><span>黑子 / 白子</span><b>' + s.black_stones + ' / ' + s.white_stones + '</b></div>' +
      '<div class="row"><span>黑空 / 白空</span><b>' + s.black_territory + ' / ' + s.white_territory + '</b></div>' +
      '<div class="winner">' + winnerName + (s.winner ? (" " + marginTxt) : "") + '</div>';
    modalHint.textContent = "中国规则简化数子，未收完的官子可能影响结果，仅供参考。";
    modal.hidden = false;
  }

  /* ========== 交互 ========== */

  function eventToCell(evt) {
    var rect = canvas.getBoundingClientRect();
    var x = evt.clientX - rect.left;
    var y = evt.clientY - rect.top;
    var c = Math.round((x - padding) / cell);
    var r = Math.round((y - padding) / cell);
    if (!inBoard(r, c)) return null;
    var pt = intersection(r, c);
    if (Math.hypot(x - pt.x, y - pt.y) > cell * 0.5) return null;
    return { r: r, c: c };
  }

  function handlePlay(evt) {
    if (finished) return;
    var pos = eventToCell(evt);
    if (!pos) return;
    if (play(pos.r, pos.c)) {
      updateUI();
      draw();
    }
  }

  function setSize(n) {
    if (size === n) return;
    size = n;
    sizeBtns.forEach(function (b) {
      b.classList.toggle("active", parseInt(b.getAttribute("data-size"), 10) === n);
    });
    reset();
  }

  function reset() {
    moves = [];
    rebuild();
    modal.hidden = true;
    updateUI();
    resize();
  }

  canvas.addEventListener("click", handlePlay);
  passBtn.addEventListener("click", function () { pass(); updateUI(); draw(); });
  undoBtn.addEventListener("click", undo);
  scoreBtn.addEventListener("click", function () { showScore(false); });
  restartBtn.addEventListener("click", reset);
  modalCloseBtn.addEventListener("click", function () { modal.hidden = true; });
  modal.addEventListener("click", function (e) { if (e.target === modal) modal.hidden = true; });
  sizeBtns.forEach(function (b) {
    b.addEventListener("click", function () { setSize(parseInt(b.getAttribute("data-size"), 10)); });
  });
  window.addEventListener("resize", resize);

  size = 19;
  reset();
})();
