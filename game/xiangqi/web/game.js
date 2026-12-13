/* 中国象棋网页交互；规则与搜索统一使用 engine.js。 */
(function () {
  "use strict";

  var X = window.Xiangqi;
  if (!X) throw new Error("中国象棋引擎加载失败");

  var canvas = document.getElementById("board");
  var ctx = canvas.getContext("2d");
  var boardWrap = document.getElementById("boardWrap");
  var statusText = document.getElementById("statusText");
  var turnIcon = document.getElementById("turnIcon");
  var notice = document.getElementById("notice");
  var undoBtn = document.getElementById("undoBtn");
  var restartBtn = document.getElementById("restartBtn");
  var modeBtns = document.querySelectorAll(".mode-btn");
  var levelBtns = document.querySelectorAll(".level-btn");
  var redPlayer = document.getElementById("redPlayer");
  var blackPlayer = document.getElementById("blackPlayer");
  var redRole = document.getElementById("redRole");
  var blackRole = document.getElementById("blackRole");
  var moveList = document.getElementById("moveList");
  var moveCount = document.getElementById("moveCount");
  var resultModal = document.getElementById("resultModal");
  var resultSeal = document.getElementById("resultSeal");
  var resultTitle = document.getElementById("resultTitle");
  var resultText = document.getElementById("resultText");
  var viewBoardBtn = document.getElementById("viewBoardBtn");
  var playAgainBtn = document.getElementById("playAgainBtn");

  var HUMAN = X.RED, AI = X.BLACK;
  var mode = "pve";
  var level = "normal";
  var levelNames = { easy: "简单", normal: "标准", hard: "困难" };
  var game = X.createGame();
  var selected = null;
  var selectedMoves = [];
  var aiThinking = false;
  var aiTimer = null;
  var aiToken = 0;
  var noticeTimer = null;
  var resultTimer = null;

  var cssWidth = 0, cssHeight = 0, cell = 0, offsetX = 0, offsetY = 0, dpr = 1;

  function point(r, c) {
    return { x: offsetX + c * cell, y: offsetY + r * cell };
  }

  function line(x1, y1, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function resizeCanvas() {
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    cssWidth = rect.width;
    cssHeight = rect.height;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    cell = Math.min(cssWidth * 0.88 / 8, cssHeight * 0.88 / 9);
    offsetX = (cssWidth - cell * 8) / 2;
    offsetY = (cssHeight - cell * 9) / 2;
    draw();
  }

  function drawBoard() {
    var background = ctx.createLinearGradient(0, 0, cssWidth, cssHeight);
    background.addColorStop(0, "#efd49c");
    background.addColorStop(0.55, "#e2bd7d");
    background.addColorStop(1, "#d4a764");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    ctx.strokeStyle = "rgba(83, 49, 25, 0.84)";
    ctx.lineWidth = Math.max(1, cell * 0.018);
    ctx.lineCap = "round";
    var r, c, p1, p2;
    for (r = 0; r < 10; r++) {
      p1 = point(r, 0);
      p2 = point(r, 8);
      line(p1.x, p1.y, p2.x, p2.y);
    }
    for (c = 0; c < 9; c++) {
      if (c === 0 || c === 8) {
        p1 = point(0, c);
        p2 = point(9, c);
        line(p1.x, p1.y, p2.x, p2.y);
      } else {
        p1 = point(0, c);
        p2 = point(4, c);
        line(p1.x, p1.y, p2.x, p2.y);
        p1 = point(5, c);
        p2 = point(9, c);
        line(p1.x, p1.y, p2.x, p2.y);
      }
    }

    ctx.lineWidth = Math.max(1.3, cell * 0.025);
    var corners = [point(0, 0), point(0, 8), point(9, 0), point(9, 8)];
    line(corners[0].x, corners[0].y, corners[1].x, corners[1].y);
    line(corners[2].x, corners[2].y, corners[3].x, corners[3].y);
    line(corners[0].x, corners[0].y, corners[2].x, corners[2].y);
    line(corners[1].x, corners[1].y, corners[3].x, corners[3].y);

    ctx.lineWidth = Math.max(1, cell * 0.018);
    [[0, 3, 2, 5], [0, 5, 2, 3], [7, 3, 9, 5], [7, 5, 9, 3]].forEach(function (v) {
      p1 = point(v[0], v[1]);
      p2 = point(v[2], v[3]);
      line(p1.x, p1.y, p2.x, p2.y);
    });

    var river = point(4.5, 0);
    ctx.fillStyle = "rgba(83, 49, 25, 0.76)";
    ctx.font = "600 " + Math.max(16, cell * 0.34) + "px STKaiti, KaiTi, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("楚  河", offsetX + cell * 2, river.y);
    ctx.fillText("汉  界", offsetX + cell * 6, river.y);
  }

  function drawLastMove() {
    if (!game.lastMove) return;
    var from = game.lastMove.from;
    var to = game.lastMove.to;
    var p1 = point(Math.floor(from / 9), from % 9);
    var p2 = point(Math.floor(to / 9), to % 9);
    ctx.strokeStyle = "rgba(38, 107, 92, 0.72)";
    ctx.lineWidth = Math.max(2, cell * 0.035);
    ctx.beginPath();
    ctx.arc(p1.x, p1.y, cell * 0.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(38, 107, 92, 0.22)";
    ctx.beginPath();
    ctx.arc(p2.x, p2.y, cell * 0.46, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawCheck() {
    if (game.finished || !X.isInCheck(game.board, game.turn)) return;
    var general = X.findGeneral(game.board, game.turn);
    if (general < 0) return;
    var p = point(Math.floor(general / 9), general % 9);
    var glow = ctx.createRadialGradient(p.x, p.y, cell * 0.1, p.x, p.y, cell * 0.65);
    glow.addColorStop(0, "rgba(212, 45, 38, 0.48)");
    glow.addColorStop(1, "rgba(212, 45, 38, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, cell * 0.65, 0, Math.PI * 2);
    ctx.fill();
  }

  function pieceName(piece) {
    var type = piece.toUpperCase();
    var red = X.colorOf(piece) === X.RED;
    var names = {
      R: "车",
      N: "马",
      C: "炮",
      K: red ? "帅" : "将",
      A: red ? "仕" : "士",
      B: red ? "相" : "象",
      P: red ? "兵" : "卒"
    };
    return names[type];
  }

  function drawPiece(piece, index) {
    var r = Math.floor(index / 9), c = index % 9;
    var p = point(r, c);
    var radius = cell * 0.405;
    var red = X.colorOf(piece) === X.RED;
    var color = red ? "#b83c32" : "#302b32";

    ctx.save();
    ctx.shadowColor = "rgba(52, 30, 14, 0.38)";
    ctx.shadowBlur = cell * 0.07;
    ctx.shadowOffsetY = cell * 0.035;
    var fill = ctx.createRadialGradient(
      p.x - radius * 0.35, p.y - radius * 0.4, radius * 0.1,
      p.x, p.y, radius
    );
    fill.addColorStop(0, "#fff0c8");
    fill.addColorStop(0.72, "#efd29a");
    fill.addColorStop(1, "#d9b574");
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.6, cell * 0.035);
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius * 0.94, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.8, cell * 0.015);
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.font = "700 " + Math.max(17, cell * 0.47) + "px STKaiti, KaiTi, 'Noto Serif CJK SC', serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pieceName(piece), p.x, p.y + cell * 0.015);

    if (selected === index) {
      ctx.strokeStyle = "#fff1a6";
      ctx.lineWidth = Math.max(3, cell * 0.055);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius + cell * 0.07, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawTargets() {
    for (var i = 0; i < selectedMoves.length; i++) {
      var to = selectedMoves[i].to;
      var p = point(Math.floor(to / 9), to % 9);
      if (game.board[to]) {
        ctx.strokeStyle = "rgba(27, 120, 86, 0.94)";
        ctx.lineWidth = Math.max(3, cell * 0.045);
        ctx.beginPath();
        ctx.arc(p.x, p.y, cell * 0.47, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(27, 120, 86, 0.78)";
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(5, cell * 0.105), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 245, 204, 0.8)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }

  function draw() {
    if (!cssWidth || !cssHeight) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    drawBoard();
    drawLastMove();
    drawCheck();
    for (var i = 0; i < game.board.length; i++) {
      if (game.board[i]) drawPiece(game.board[i], i);
    }
    drawTargets();
  }

  function setNotice(text, sticky) {
    clearTimeout(noticeTimer);
    notice.textContent = text || "";
    if (text && !sticky) {
      noticeTimer = setTimeout(function () { notice.textContent = ""; }, 2400);
    }
  }

  function updateUI() {
    var redTurn = game.turn === X.RED;
    turnIcon.className = "turn-icon " + (redTurn ? "red" : "black");
    redPlayer.classList.toggle("active", !game.finished && redTurn);
    blackPlayer.classList.toggle("active", !game.finished && !redTurn);

    if (game.finished) {
      statusText.textContent = game.winner === 0 ? "和棋 · " + game.resultReason :
        (game.winner === X.RED ? "红方获胜" : "黑方获胜") + " · " + game.resultReason;
    } else if (aiThinking) {
      statusText.textContent = "AI 正在思考…";
    } else {
      var side = redTurn ? "红方" : "黑方";
      var role = mode === "pve" ? (redTurn ? "（你）" : "（AI）") : "";
      var check = X.isInCheck(game.board, game.turn) ? " · 被将军" : "";
      statusText.textContent = side + role + "回合" + check;
    }

    redRole.textContent = mode === "pve" ? "你 · 先行" : "玩家 · 先行";
    blackRole.textContent = mode === "pve" ? "AI · " + levelNames[level] : "玩家 · 后行";
    undoBtn.disabled = game.history.length === 0;
    modeBtns.forEach(function (button) {
      button.classList.toggle("active", button.dataset.mode === mode);
    });
    levelBtns.forEach(function (button) {
      button.classList.toggle("active", button.dataset.level === level);
      button.disabled = mode === "pvp";
    });
    moveCount.textContent = game.history.length + " 手";
  }

  function rebuildRecord() {
    moveList.innerHTML = "";
    if (!game.history.length) {
      var empty = document.createElement("li");
      empty.className = "empty-record";
      empty.textContent = "还没有走子，红方先行";
      moveList.appendChild(empty);
      return;
    }
    game.history.forEach(function (record) {
      var move = record.move;
      var red = record.previous.turn === X.RED;
      var fr = Math.floor(move.from / 9) + 1, fc = move.from % 9 + 1;
      var tr = Math.floor(move.to / 9) + 1, tc = move.to % 9 + 1;
      var item = document.createElement("li");
      item.textContent = (red ? "红 " : "黑 ") + pieceName(move.piece) +
        " (" + fr + "," + fc + ") → (" + tr + "," + tc + ")" +
        (move.capture ? " · 吃" + pieceName(move.capture) : "");
      moveList.appendChild(item);
    });
    moveList.scrollTop = moveList.scrollHeight;
  }

  function cancelAi() {
    aiToken++;
    clearTimeout(aiTimer);
    aiTimer = null;
    aiThinking = false;
  }

  function showResult() {
    if (!game.finished) return;
    var drawGame = game.winner === 0;
    var redWin = game.winner === X.RED;
    resultSeal.textContent = drawGame ? "和" : (redWin ? "帅" : "将");
    resultTitle.textContent = drawGame ? "本局和棋" : (redWin ? "红方获胜" : "黑方获胜");
    var suffix = "";
    if (mode === "pve" && !drawGame) {
      suffix = redWin ? "你战胜了 AI，可以挑战更高难度。" : "AI 获胜。复盘行棋记录，再试一次吧。";
    }
    resultText.textContent = game.resultReason + (suffix ? "。" + suffix : "");
    resultModal.hidden = false;
    playAgainBtn.focus();
  }

  function afterMove(result) {
    selected = null;
    selectedMoves = [];
    setNotice("");
    rebuildRecord();
    updateUI();
    draw();
    if (result.finished) {
      clearTimeout(resultTimer);
      resultTimer = setTimeout(showResult, 450);
      return;
    }
    if (result.check) setNotice("将军！对方必须立即解将。", true);
    if (mode === "pve" && game.turn === AI) scheduleAi();
  }

  function scheduleAi() {
    if (mode !== "pve" || game.turn !== AI || game.finished) return;
    cancelAi();
    aiThinking = true;
    var token = aiToken;
    updateUI();
    aiTimer = setTimeout(function () {
      if (token !== aiToken || mode !== "pve" || game.turn !== AI || game.finished) return;
      var choice = X.chooseAiMove(game, level);
      aiThinking = false;
      aiTimer = null;
      if (token !== aiToken) return;
      if (!choice) {
        updateUI();
        return;
      }
      var result = X.applyMove(game, choice);
      if (result.ok) afterMove(result);
    }, 280);
  }

  function playMove(move) {
    var result = X.applyMove(game, move);
    if (!result.ok) {
      setNotice(result.reason);
      return;
    }
    afterMove(result);
  }

  function eventToCell(event) {
    var rect = canvas.getBoundingClientRect();
    var x = event.clientX - rect.left;
    var y = event.clientY - rect.top;
    var c = Math.round((x - offsetX) / cell);
    var r = Math.round((y - offsetY) / cell);
    if (!X.inBoard(r, c)) return null;
    var p = point(r, c);
    if (Math.abs(x - p.x) > cell * 0.46 || Math.abs(y - p.y) > cell * 0.46) return null;
    return r * 9 + c;
  }

  function onBoardClick(event) {
    if (game.finished) {
      setNotice("本局已结束，可以悔棋或重新开局。");
      return;
    }
    if (aiThinking || (mode === "pve" && game.turn !== HUMAN)) {
      setNotice("请等 AI 落子。");
      return;
    }
    var index = eventToCell(event);
    if (index === null) return;

    if (selected !== null) {
      for (var i = 0; i < selectedMoves.length; i++) {
        if (selectedMoves[i].to === index) {
          playMove(selectedMoves[i]);
          return;
        }
      }
    }

    var piece = game.board[index];
    if (piece && X.colorOf(piece) === game.turn) {
      if (selected === index) {
        selected = null;
        selectedMoves = [];
      } else {
        selected = index;
        selectedMoves = X.legalMoves(game.board, game.turn).filter(function (move) {
          return move.from === index;
        });
        if (!selectedMoves.length) setNotice("这个棋子当前没有合法走法。");
        else setNotice("");
      }
      draw();
      return;
    }

    if (selected !== null) {
      selected = null;
      selectedMoves = [];
      setNotice("这个落点不符合规则，请重新选择。");
      draw();
    } else {
      setNotice("请先选择" + (game.turn === X.RED ? "红方" : "黑方") + "棋子。");
    }
  }

  function newGame() {
    cancelAi();
    clearTimeout(resultTimer);
    game = X.createGame();
    selected = null;
    selectedMoves = [];
    resultModal.hidden = true;
    setNotice("");
    rebuildRecord();
    updateUI();
    draw();
  }

  function undo() {
    if (!game.history.length) return;
    cancelAi();
    clearTimeout(resultTimer);
    resultModal.hidden = true;
    X.undo(game);
    if (mode === "pve" && game.turn === AI && game.history.length) X.undo(game);
    selected = null;
    selectedMoves = [];
    setNotice("已悔棋，轮到" + (game.turn === X.RED ? "红方" : "黑方") + "。", false);
    rebuildRecord();
    updateUI();
    draw();
  }

  canvas.addEventListener("click", onBoardClick);
  undoBtn.addEventListener("click", undo);
  restartBtn.addEventListener("click", newGame);
  viewBoardBtn.addEventListener("click", function () { resultModal.hidden = true; });
  playAgainBtn.addEventListener("click", newGame);

  modeBtns.forEach(function (button) {
    button.addEventListener("click", function () {
      if (button.dataset.mode === mode) return;
      mode = button.dataset.mode;
      newGame();
    });
  });

  levelBtns.forEach(function (button) {
    button.addEventListener("click", function () {
      if (mode === "pvp") return;
      level = button.dataset.level;
      setNotice("AI 难度已切换为「" + levelNames[level] + "」，本局继续。");
      updateUI();
    });
  });

  window.addEventListener("resize", resizeCanvas);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(resizeCanvas).observe(boardWrap);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);

  rebuildRecord();
  updateUI();
  requestAnimationFrame(resizeCanvas);
})();
