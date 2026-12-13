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
  var modeBtns = document.querySelectorAll(".mode-btn");

  var modal = document.getElementById("scoreModal");
  var modalTitle = document.getElementById("modalTitle");
  var scoreBody = document.getElementById("scoreBody");
  var modalHint = document.getElementById("modalHint");
  var modalCloseBtn = document.getElementById("modalCloseBtn");

  var size, grid, current, captures, snapshots, moves, consecutivePasses, finished, lastMove;
  var cssSize = 0, cell = 0, padding = 0, dpr = 1;
  // 人机模式：人类执黑，电脑执白
  var mode = "pvp";
  var HUMAN = BLACK, AI = WHITE;
  var aiTimer = null, aiToken = 0, aiThinking = false;
  // 教学模式：课程预设初始局面与棋盘高亮标记
  var baseGrid = null;
  var highlights = [];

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
    grid = baseGrid ? cloneGrid(baseGrid) : newGrid(size);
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
    clearAiTimer();
    var last = moves[moves.length - 1];
    // 人机/教学自由对局：若最后一手是电脑下的，连撤两手（电脑 + 玩家）
    var pairUndo = mode === "pve" ||
      (mode === "teach" && window.GoTeach && GoTeach.autoAI());
    if (pairUndo && last.player === AI && moves.length >= 2) {
      moves.pop();
      moves.pop();
    } else {
      moves.pop();
    }
    rebuild();
    updateUI();
    draw();
    if (mode === "teach" && window.GoTeach && GoTeach.autoAI()) {
      GoTeach.onUndo();
    }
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

  /* ========== 人机对战 AI（启发式，与 go.py 对齐）========== */

  function edgeDistance(r, c) {
    return Math.min(r, c, size - 1 - r, size - 1 - c);
  }

  function nearestCornerDistance(r, c) {
    return Math.min(r + c, r + (size - 1 - c),
                    (size - 1 - r) + c, (size - 1 - r) + (size - 1 - c));
  }

  function openingValue(r, c) {
    // 布局阶段静态位置价值：金角 > 银边 > 草肚皮
    var ed = edgeDistance(r, c);
    var v;
    if (ed === 0) v = -22;
    else if (ed === 1) v = -8;
    else if (ed === 2) v = 26;
    else if (ed === 3) v = 32;
    else if (ed === 4) v = 22;
    else v = Math.max(0, 16 - (ed - 5) * 3);
    var nd = nearestCornerDistance(r, c);
    if (nd <= 8) v += (8 - nd) * 1.5;
    return v;
  }

  function nearestOwnDist(ownStones, r, c) {
    var best = null;
    for (var i = 0; i < ownStones.length; i++) {
      var d = Math.abs(ownStones[i][0] - r) + Math.abs(ownStones[i][1] - c);
      if (best === null || d < best) best = d;
    }
    return best;
  }

  function cornerIndex(r, c) {
    var mid = Math.floor(size / 2);
    return (r >= mid ? 1 : 0) * 2 + (c >= mid ? 1 : 0);
  }

  function isStarPoint(r, c) {
    var sp = starPoints();
    for (var i = 0; i < sp.length; i++)
      if (sp[i][0] === r && sp[i][1] === c) return true;
    return false;
  }

  function atariGroups(player) {
    var out = [];
    var checked = {};
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (grid[r][c] !== player || checked[r + "," + c]) continue;
        var g = groupOf(grid, r, c);
        for (var k = 0; k < g.length; k++) checked[g[k][0] + "," + g[k][1]] = true;
        if (libertiesOf(grid, g) === 1) out.push(g);
      }
    }
    return out;
  }

  function evalMove(r, c, player, atari, ownStones, opening, occupiedCorners) {
    var opp = player === BLACK ? WHITE : BLACK;
    var g = cloneGrid(grid);
    g[r][c] = player;
    var captured = captureAfter(g, player);
    var score = 0;

    score += captured.length * 1000; // 1) 吃子最优先

    // 2) 自身落子后所在块的气与规模
    var own = groupOf(g, r, c);
    var libs = libertiesOf(g, own);
    if (libs <= 1) score -= 80; else score += libs * 2;
    score += own.length * (opening ? 1 : 3);

    // 3) 对对方相邻块的压迫
    var seenOpp = {};
    var nb = neighborsOf(r, c);
    for (var i = 0; i < nb.length; i++) {
      var nr = nb[i][0], nc = nb[i][1];
      if (g[nr][nc] !== opp || seenOpp[nr + "," + nc]) continue;
      var og = groupOf(g, nr, nc);
      for (var j = 0; j < og.length; j++) seenOpp[og[j][0] + "," + og[j][1]] = true;
      var ol = libertiesOf(g, og);
      if (ol === 1) score += 60; else if (ol === 2) score += 15;
    }

    // 4) 我方被打吃的块：此手能改善则重奖
    for (var a = 0; a < atari.length; a++) {
      var ag = atari[a];
      for (var k = 0; k < nb.length; k++) {
        var ar = nb[k][0], ac = nb[k][1];
        var inAg = false;
        for (var t = 0; t < ag.length; t++)
          if (ag[t][0] === ar && ag[t][1] === ac) { inAg = true; break; }
        if (inAg) {
          var r0 = ag[0][0], c0 = ag[0][1];
          if (libertiesOf(g, groupOf(g, r0, c0)) >= 2) score += 250;
          break;
        }
      }
    }

    // 5) 连片偏好 + 布局期展开（拆边）
    var ownNb = 0;
    for (var n = 0; n < nb.length; n++)
      if (grid[nb[n][0]][nb[n][1]] === player) ownNb++;
    if (opening) {
      score += ownNb * 1;            // 布局期降低紧贴权重，鼓励拆边
      var d = nearestOwnDist(ownStones, r, c);
      if (d !== null) {
        if (d === 1) score -= 8;                  // 紧贴己子/填空，布局期低效
        else if (d >= 2 && d <= 4) score += 10;   // 理想拆边距离
        else if (d >= 5 && d <= 6) score += 4;
        else if (d >= 7) score -= 3;              // 过于分散
      }
      // 占空角奖励：此角象限双方皆无子、且位于角部区域
      if (nearestCornerDistance(r, c) <= 7 && !occupiedCorners[cornerIndex(r, c)]) {
        score += 8;
      }
    } else {
      score += ownNb * 4;            // 中盘鼓励连接、战斗
    }

    // 6) 位置价值：金角银边草肚皮（布局期权重高，中盘仍保留偏好）
    var pos = openingValue(r, c);
    score += opening ? pos : pos * 0.35;
    if (isStarPoint(r, c)) score += 6;
    if (ownNb === 4) score -= 30;    // 四邻皆己方，疑似填眼
    if (r === 0 || r === size - 1 || c === 0 || c === size - 1) score -= 5;

    return score;
  }

  function aiChooseMove(player) {
    player = player || AI;  // 默认电脑（白）；教学教练可传入黑为玩家推荐
    if (finished) return null;
    var totalStones = 0;
    var ownStones = [];
    var occupiedCorners = [false, false, false, false];
    for (var i = 0; i < size; i++) {
      for (var j = 0; j < size; j++) {
        var v = grid[i][j];
        if (v !== EMPTY) {
          totalStones++;
          occupiedCorners[cornerIndex(i, j)] = true;
          if (v === player) ownStones.push([i, j]);
        }
      }
    }
    // 布局阶段阈值：双方合计约前 size*1.5 手
    var opening = totalStones < size + Math.floor(size / 2);
    var atari = atariGroups(player);
    var best = null, bestScore = -1e18;

    // 空盘首手：选布局价值最高的空角星位
    if (totalStones === 0) {
      var sp = starPoints();
      if (sp.length) {
        sp.sort(function (a, b) {
          return openingValue(b[0], b[1]) - openingValue(a[0], a[1]);
        });
        return { r: sp[0][0], c: sp[0][1] };
      }
      for (var er = 0; er < size; er++)
        for (var ec = 0; ec < size; ec++) {
          var val = openingValue(er, ec);
          if (val > bestScore) { bestScore = val; best = { r: er, c: ec }; }
        }
      return best;
    }

    for (var r2 = 0; r2 < size; r2++) {
      for (var c2 = 0; c2 < size; c2++) {
        if (grid[r2][c2] !== EMPTY) continue;
        if (!legalMove(r2, c2, player).ok) continue;
        var sc = evalMove(r2, c2, player, atari, ownStones, opening, occupiedCorners);
        if (sc > bestScore) { bestScore = sc; best = { r: r2, c: c2 }; }
      }
    }
    return best;
  }

  // 生成一手棋的中文讲解理由（教学用，不影响选点逻辑）
  function moveReasons(r, c, player) {
    var reasons = [];
    var opp = player === BLACK ? WHITE : BLACK;
    var g = cloneGrid(grid);
    g[r][c] = player;
    var captured = captureAfter(g, player);
    if (captured.length > 0) reasons.push("提掉对方 " + captured.length + " 颗棋子");

    var nb = neighborsOf(r, c);
    var seenOpp = {}, atari = false, press = false;
    for (var i = 0; i < nb.length; i++) {
      var nr = nb[i][0], nc = nb[i][1];
      if (g[nr][nc] !== opp || seenOpp[nr + "," + nc]) continue;
      var og = groupOf(g, nr, nc);
      for (var j = 0; j < og.length; j++) seenOpp[og[j][0] + "," + og[j][1]] = true;
      var ol = libertiesOf(g, og);
      if (ol === 1) atari = true; else if (ol === 2) press = true;
    }
    if (atari) reasons.push("打吃对方棋子（对方只剩 1 气）");
    else if (press) reasons.push("压迫对方棋子（气减至 2 口）");

    // 解救己方被打吃的块
    var ags = atariGroups(player);
    for (var a = 0; a < ags.length; a++) {
      var saved = false;
      for (var k = 0; k < nb.length && !saved; k++) {
        var ar = nb[k][0], ac = nb[k][1];
        for (var t = 0; t < ags[a].length; t++) {
          if (ags[a][t][0] === ar && ags[a][t][1] === ac) {
            var r0 = ags[a][0][0], c0 = ags[a][0][1];
            if (libertiesOf(g, groupOf(g, r0, c0)) >= 2) {
              reasons.push("长出气来，解救被打吃的己方棋子");
              saved = true;
            }
            break;
          }
        }
      }
      if (saved) break;
    }

    // 布局层面（无战术事件时解释位置意图）
    if (reasons.length === 0) {
      var total = 0, ownStones = [];
      for (var br = 0; br < size; br++) {
        for (var bc = 0; bc < size; bc++) {
          var v = grid[br][bc];
          if (v !== EMPTY) { total++; if (v === player) ownStones.push([br, bc]); }
        }
      }
      var opening = total < size + Math.floor(size / 2);
      var ed = edgeDistance(r, c);
      var nd = nearestCornerDistance(r, c);
      var d = nearestOwnDist(ownStones, r, c);
      if (opening && nd <= 7 && isStarPoint(r, c)) {
        reasons.push("占据角部星位——「金角」，角部最容易围空");
      } else if (opening && d !== null && d >= 2 && d <= 4) {
        reasons.push("拆边展开：与己方棋子保持 " + d + " 路距离，兼顾连片与围空");
      } else if (opening && nd <= 7) {
        reasons.push("加强角部——角部用子少、围空效率高（金角银边草肚皮）");
      } else if (opening && ed >= 2 && ed <= 4) {
        reasons.push("沿边展开，争夺边空（银边）");
      } else if (ed >= 5) {
        reasons.push("落在中腹，偏重势力；中腹围空效率较低");
      } else {
        reasons.push(ed <= 1 ? "落在底线附近，偏重实空" : "落在边部，兼顾实空与展开");
      }
    }
    return reasons;
  }

  function clearAiTimer() {
    aiToken++;
    aiThinking = false;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function afterTurn() {
    var autoAI = mode === "pve" ||
      (mode === "teach" && window.GoTeach && GoTeach.autoAI());
    if (autoAI && !finished && current === AI) {
      var token = ++aiToken;
      aiThinking = true;
      statusText.textContent = "电脑思考中…";
      turnIcon.style.display = "inline-block";
      turnIcon.className = "stone-icon white";
      aiTimer = setTimeout(function () {
        if (token !== aiToken) return;  // 已被悔棋/重开/切换取消
        aiThinking = false;
        var mv = aiChooseMove();
        if (mv) {
          // 讲解必须在落子前生成，否则被提棋子已从棋盘移除，无法说明提子原因
          var reasons = mode === "teach" && window.GoTeach ?
            moveReasons(mv.r, mv.c, AI) : null;
          play(mv.r, mv.c);
          if (mode === "teach" && window.GoTeach) GoTeach.onAIMove(mv, reasons);
        } else {
          pass();
        }
        updateUI();
        draw();
        if (mode === "teach" && window.GoTeach) GoTeach.onHumanTurn();
      }, 380);
    }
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

    // 教学高亮标记（圆圈 + 可选文字）
    for (var h = 0; h < highlights.length; h++) {
      var hl = highlights[h];
      var hp = intersection(hl.r, hl.c);
      ctx.strokeStyle = hl.color || "#2f9e44";
      ctx.lineWidth = Math.max(2, cell * 0.08);
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, radius * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      if (hl.label) {
        ctx.fillStyle = hl.color || "#2f9e44";
        ctx.font = "bold " + Math.round(cell * 0.52) + "px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(hl.label, hp.x, hp.y);
      }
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
    // 课程中的错误着法由课程逻辑自动撤销，玩家使用「重试本课」
    var inCourse = mode === "teach" && window.GoTeach && !GoTeach.autoAI();
    undoBtn.disabled = moves.length === 0 || inCourse;
    if (finished) {
      turnIcon.style.display = "none";
      statusText.textContent = "对局结束";
      return;
    }
    if (aiThinking) return; // 保持「电脑思考中…」不被覆盖
    turnIcon.style.display = "inline-block";
    turnIcon.className = "stone-icon " + (current === BLACK ? "black" : "white");
    if (mode === "pve") {
      statusText.textContent = (current === HUMAN ? "你的回合（黑棋）" : "电脑回合（白棋）") +
        (consecutivePasses === 1 ? "（对方已停一手）" : "");
    } else {
      statusText.textContent = (current === BLACK ? "黑棋回合" : "白棋回合") +
        (consecutivePasses === 1 ? "（对方已停一手）" : "");
    }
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
    if (aiThinking) return;
    if (mode === "pve" && current !== HUMAN) return;
    var pos = eventToCell(evt);
    if (!pos) return;
    if (mode === "teach" && window.GoTeach) {
      GoTeach.onBoard(pos);  // 教学模式由 teach.js 接管落子与判定
      return;
    }
    if (play(pos.r, pos.c)) {
      updateUI();
      draw();
      afterTurn();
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

  function setMode(m) {
    if (mode === m) return;
    clearAiTimer();
    mode = m;
    modeBtns.forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-mode") === m);
    });
    // 课程与教练都固定 9 路，避免切尺寸只重置棋盘却保留旧教学状态
    sizeBtns.forEach(function (b) { b.disabled = m === "teach"; });
    reset();
    if (window.GoTeach) GoTeach.onModeChange(m);
  }

  function reset() {
    clearAiTimer();
    baseGrid = null;
    highlights = [];
    moves = [];
    rebuild();
    modal.hidden = true;
    updateUI();
    resize();
  }

  canvas.addEventListener("click", handlePlay);
  passBtn.addEventListener("click", function () {
    if (aiThinking) return;
    if (mode === "pve" && current !== HUMAN) return;
    clearAiTimer();
    pass();
    updateUI();
    draw();
    afterTurn();
  });
  undoBtn.addEventListener("click", undo);
  scoreBtn.addEventListener("click", function () { showScore(false); });
  restartBtn.addEventListener("click", function () {
    reset();
    if (mode === "teach" && window.GoTeach) GoTeach.onRestart();
  });
  modalCloseBtn.addEventListener("click", function () { modal.hidden = true; });
  modal.addEventListener("click", function (e) { if (e.target === modal) modal.hidden = true; });
  sizeBtns.forEach(function (b) {
    b.addEventListener("click", function () { setSize(parseInt(b.getAttribute("data-size"), 10)); });
  });
  modeBtns.forEach(function (b) {
    b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
  });
  window.addEventListener("resize", resize);

  /* ========== 教学接口（teach.js 使用）========== */
  window.GoAPI = {
    BLACK: BLACK, WHITE: WHITE, EMPTY: EMPTY,
    getSize: function () { return size; },
    getGrid: function () { return grid; },
    getCurrent: function () { return current; },
    getCaptures: function () { return captures; },
    isFinished: function () { return finished; },
    legalMove: legalMove,
    play: play,
    pass: pass,
    undo: undo,
    reset: reset,
    setSize: setSize,
    updateUI: updateUI,
    draw: draw,
    afterTurn: afterTurn,
    tryPlay: function (r, c) {
      var res = legalMove(r, c, current);
      if (!res.ok) return { ok: false, reason: res.reason };
      play(r, c);
      updateUI();
      draw();
      return { ok: true };
    },
    setupPosition: function (black, white, toMove) {
      clearAiTimer();
      baseGrid = newGrid(size);
      var i;
      for (i = 0; i < black.length; i++) baseGrid[black[i][0]][black[i][1]] = BLACK;
      for (i = 0; i < white.length; i++) baseGrid[white[i][0]][white[i][1]] = WHITE;
      moves = [];
      rebuild();
      if (toMove) current = toMove;
      modal.hidden = true;
      updateUI();
      resize();
    },
    setHighlights: function (arr) { highlights = arr || []; draw(); },
    setCurrent: function (p) { current = p; updateUI(); },  // 课程摆棋用
    aiChooseMove: aiChooseMove,
    moveReasons: moveReasons,
    atariGroups: atariGroups,
    groupOf: groupOf,
    libertiesOf: libertiesOf,
    neighborsOf: neighborsOf,
    openingValue: openingValue,
    showScore: showScore
  };

  size = 19;
  reset();
})();
