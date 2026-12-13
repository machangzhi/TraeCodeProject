/* 中国象棋规则与 AI：同时支持浏览器和 Node.js，供界面及测试共用。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Xiangqi = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var ROWS = 10, COLS = 9, RED = 1, BLACK = -1;
  var MATE = 1000000;
  var INITIAL_ROWS = [
    "rnbakabnr",
    ".........",
    ".c.....c.",
    "p.p.p.p.p",
    ".........",
    ".........",
    "P.P.P.P.P",
    ".C.....C.",
    ".........",
    "RNBAKABNR"
  ];
  var ORTHOGONAL = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  var DIAGONAL = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  var HORSE_STEPS = [
    [-2, -1], [-2, 1], [2, -1], [2, 1],
    [-1, -2], [1, -2], [-1, 2], [1, 2]
  ];
  var VALUES = { K: 100000, R: 900, C: 480, N: 420, B: 220, A: 220, P: 100 };

  function createInitialBoard() {
    var board = new Array(ROWS * COLS);
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var piece = INITIAL_ROWS[r].charAt(c);
        board[r * COLS + c] = piece === "." ? null : piece;
      }
    }
    return board;
  }

  function colorOf(piece) {
    if (!piece) return 0;
    return piece === piece.toUpperCase() ? RED : BLACK;
  }

  function inBoard(r, c) {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  function inPalace(color, r, c) {
    if (c < 3 || c > 5) return false;
    return color === RED ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
  }

  function crossedRiver(color, r) {
    return color === RED ? r <= 4 : r >= 5;
  }

  function addMove(board, out, color, from, r, c) {
    if (!inBoard(r, c)) return;
    var to = r * COLS + c;
    var target = board[to];
    if (!target || colorOf(target) !== color) {
      out.push({ from: from, to: to, piece: board[from], capture: target || null });
    }
  }

  function addSlidingMoves(board, out, color, from, r, c, cannon) {
    for (var i = 0; i < ORTHOGONAL.length; i++) {
      var dr = ORTHOGONAL[i][0], dc = ORTHOGONAL[i][1];
      var nr = r + dr, nc = c + dc, screened = false;
      while (inBoard(nr, nc)) {
        var to = nr * COLS + nc;
        var target = board[to];
        if (!cannon) {
          if (!target) {
            addMove(board, out, color, from, nr, nc);
          } else {
            if (colorOf(target) !== color) addMove(board, out, color, from, nr, nc);
            break;
          }
        } else if (!screened) {
          if (!target) addMove(board, out, color, from, nr, nc);
          else screened = true;
        } else if (target) {
          if (colorOf(target) !== color) addMove(board, out, color, from, nr, nc);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  }

  function pseudoMoves(board, color) {
    var out = [];
    for (var from = 0; from < board.length; from++) {
      var piece = board[from];
      if (!piece || colorOf(piece) !== color) continue;
      var r = Math.floor(from / COLS), c = from % COLS;
      var type = piece.toUpperCase();
      var i, nr, nc, dr, dc;

      if (type === "R" || type === "C") {
        addSlidingMoves(board, out, color, from, r, c, type === "C");
      } else if (type === "N") {
        for (i = 0; i < HORSE_STEPS.length; i++) {
          dr = HORSE_STEPS[i][0];
          dc = HORSE_STEPS[i][1];
          nr = r + dr;
          nc = c + dc;
          var legR = r + (Math.abs(dr) === 2 ? dr / 2 : 0);
          var legC = c + (Math.abs(dc) === 2 ? dc / 2 : 0);
          if (inBoard(nr, nc) && !board[legR * COLS + legC]) {
            addMove(board, out, color, from, nr, nc);
          }
        }
      } else if (type === "B") {
        for (i = 0; i < DIAGONAL.length; i++) {
          dr = DIAGONAL[i][0];
          dc = DIAGONAL[i][1];
          nr = r + dr * 2;
          nc = c + dc * 2;
          if (!inBoard(nr, nc) || crossedRiver(color, nr)) continue;
          if (!board[(r + dr) * COLS + c + dc]) {
            addMove(board, out, color, from, nr, nc);
          }
        }
      } else if (type === "A") {
        for (i = 0; i < DIAGONAL.length; i++) {
          nr = r + DIAGONAL[i][0];
          nc = c + DIAGONAL[i][1];
          if (inPalace(color, nr, nc)) addMove(board, out, color, from, nr, nc);
        }
      } else if (type === "K") {
        for (i = 0; i < ORTHOGONAL.length; i++) {
          nr = r + ORTHOGONAL[i][0];
          nc = c + ORTHOGONAL[i][1];
          if (inPalace(color, nr, nc)) addMove(board, out, color, from, nr, nc);
        }
        // 飞将只用于攻击/合法性判断，也让特殊局面的吃将着法保持完整。
        for (i = 0; i < 2; i++) {
          dr = i === 0 ? -1 : 1;
          nr = r + dr;
          while (nr >= 0 && nr < ROWS) {
            var target = board[nr * COLS + c];
            if (target) {
              if (target.toUpperCase() === "K" && colorOf(target) !== color) {
                addMove(board, out, color, from, nr, c);
              }
              break;
            }
            nr += dr;
          }
        }
      } else if (type === "P") {
        addMove(board, out, color, from, r + (color === RED ? -1 : 1), c);
        if (crossedRiver(color, r)) {
          addMove(board, out, color, from, r, c - 1);
          addMove(board, out, color, from, r, c + 1);
        }
      }
    }
    return out;
  }

  function makeMove(board, move) {
    var undo = {
      from: move.from,
      to: move.to,
      piece: board[move.from],
      captured: board[move.to]
    };
    board[move.to] = undo.piece;
    board[move.from] = null;
    return undo;
  }

  function unmakeMove(board, undo) {
    board[undo.from] = undo.piece;
    board[undo.to] = undo.captured;
  }

  function findGeneral(board, color) {
    var general = color === RED ? "K" : "k";
    for (var i = 0; i < board.length; i++) if (board[i] === general) return i;
    return -1;
  }

  function isInCheck(board, color) {
    var general = findGeneral(board, color);
    if (general < 0) return true;
    var attacks = pseudoMoves(board, -color);
    for (var i = 0; i < attacks.length; i++) {
      if (attacks[i].to === general) return true;
    }
    return false;
  }

  function legalMoves(board, color) {
    var candidates = pseudoMoves(board, color);
    var out = [];
    for (var i = 0; i < candidates.length; i++) {
      var undo = makeMove(board, candidates[i]);
      var safe = !isInCheck(board, color);
      unmakeMove(board, undo);
      if (safe) out.push(candidates[i]);
    }
    return out;
  }

  function cloneBoard(board) {
    return board.slice();
  }

  function positionKey(board, turn) {
    var text = "";
    for (var i = 0; i < board.length; i++) text += board[i] || ".";
    return text + "|" + turn;
  }

  function createGame(board, turn) {
    var game = {
      board: board ? cloneBoard(board) : createInitialBoard(),
      turn: turn || RED,
      winner: null,
      finished: false,
      resultReason: "",
      halfmove: 0,
      history: [],
      positionCounts: Object.create(null),
      lastMove: null
    };
    game.positionCounts[positionKey(game.board, game.turn)] = 1;
    return game;
  }

  function legalMove(game, from, to) {
    if (game.finished) return { ok: false, reason: "对局已结束，请重新开局" };
    if (!Number.isInteger(from) || !Number.isInteger(to) ||
        from < 0 || from >= 90 || to < 0 || to >= 90) {
      return { ok: false, reason: "目标超出棋盘" };
    }
    var piece = game.board[from];
    if (!piece) return { ok: false, reason: "这里没有棋子" };
    if (colorOf(piece) !== game.turn) return { ok: false, reason: "现在轮到对方行棋" };
    var moves = legalMoves(game.board, game.turn);
    for (var i = 0; i < moves.length; i++) {
      if (moves[i].from === from && moves[i].to === to) {
        return { ok: true, reason: "", move: moves[i] };
      }
    }
    return { ok: false, reason: "此走法不符合规则，或走后己方将帅会被将军" };
  }

  function applyMove(game, from, to) {
    var checked;
    if (typeof from === "object") {
      checked = legalMove(game, from.from, from.to);
    } else {
      checked = legalMove(game, from, to);
    }
    if (!checked.ok) return checked;

    var move = checked.move;
    var mover = game.turn;
    var previous = {
      turn: game.turn,
      winner: game.winner,
      finished: game.finished,
      resultReason: game.resultReason,
      halfmove: game.halfmove,
      lastMove: game.lastMove ? { from: game.lastMove.from, to: game.lastMove.to } : null
    };
    var undo = makeMove(game.board, move);
    game.turn = -mover;
    game.halfmove = (undo.captured || undo.piece.toUpperCase() === "P") ? 0 : game.halfmove + 1;
    game.lastMove = { from: move.from, to: move.to };

    var key = positionKey(game.board, game.turn);
    game.positionCounts[key] = (game.positionCounts[key] || 0) + 1;
    game.history.push({ move: move, undo: undo, previous: previous, key: key });

    if (undo.captured && undo.captured.toUpperCase() === "K") {
      game.finished = true;
      game.winner = mover;
      game.resultReason = "将帅被吃";
    } else {
      var replies = legalMoves(game.board, game.turn);
      if (!replies.length) {
        game.finished = true;
        game.winner = mover;
        game.resultReason = isInCheck(game.board, game.turn) ? "将死" : "困毙";
      } else if (game.positionCounts[key] >= 3) {
        game.finished = true;
        game.winner = 0;
        game.resultReason = "三次重复局面";
      } else if (game.halfmove >= 120) {
        game.finished = true;
        game.winner = 0;
        game.resultReason = "连续 60 回合无吃子或兵卒移动";
      }
    }

    return {
      ok: true,
      reason: "",
      move: move,
      captured: undo.captured,
      check: !game.finished && isInCheck(game.board, game.turn),
      finished: game.finished,
      winner: game.winner,
      resultReason: game.resultReason
    };
  }

  function undo(game) {
    var record = game.history.pop();
    if (!record) return null;
    game.positionCounts[record.key]--;
    if (game.positionCounts[record.key] <= 0) delete game.positionCounts[record.key];
    unmakeMove(game.board, record.undo);
    game.turn = record.previous.turn;
    game.winner = record.previous.winner;
    game.finished = record.previous.finished;
    game.resultReason = record.previous.resultReason;
    game.halfmove = record.previous.halfmove;
    game.lastMove = record.previous.lastMove;
    return record.move;
  }

  function positionalValue(piece, index) {
    var type = piece.toUpperCase();
    var color = colorOf(piece);
    var r = Math.floor(index / COLS), c = index % COLS;
    var center = 4 - Math.abs(4 - c);
    if (type === "P") {
      var progress = color === RED ? 9 - r : r;
      return progress * 10 + (crossedRiver(color, r) ? 45 : 0) + center * 4;
    }
    if (type === "N") return center * 7 + (4.5 - Math.abs(4.5 - r)) * 3;
    if (type === "R") return center * 3;
    if (type === "C") return center * 4 + ((r === 2 || r === 7) ? 8 : 0);
    if (type === "K") return -Math.abs(c - 4) * 5;
    return 0;
  }

  function evaluate(board) {
    var score = 0;
    for (var i = 0; i < board.length; i++) {
      var piece = board[i];
      if (!piece) continue;
      var value = VALUES[piece.toUpperCase()] + positionalValue(piece, i);
      score += colorOf(piece) * value;
    }
    return score;
  }

  function orderMoves(moves) {
    for (var i = 0; i < moves.length; i++) {
      var move = moves[i];
      move.order = move.capture ?
        10000 + VALUES[move.capture.toUpperCase()] * 10 - VALUES[move.piece.toUpperCase()] : 0;
    }
    moves.sort(function (a, b) { return b.order - a.order; });
  }

  function quiescence(board, turn, alpha, beta, ply, context) {
    context.nodes++;
    if (context.deadline && (context.nodes & 255) === 0 && Date.now() >= context.deadline) {
      throw "xiangqi-search-timeout";
    }
    if (findGeneral(board, turn) < 0) return -MATE + ply;
    if (findGeneral(board, -turn) < 0) return MATE - ply;
    if (ply >= 8) return turn * evaluate(board);

    var checked = isInCheck(board, turn);
    var best = checked ? -Infinity : turn * evaluate(board);
    if (!checked) {
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    }

    // 被将军时搜索所有解将着；否则只延伸吃子，避免“吃子后立即被吃回”的误判。
    var moves = legalMoves(board, turn);
    if (!moves.length) return -MATE + ply;
    if (!checked) moves = moves.filter(function (move) { return !!move.capture; });
    orderMoves(moves);
    for (var i = 0; i < moves.length; i++) {
      var undo = makeMove(board, moves[i]);
      var score;
      try {
        if (undo.captured && undo.captured.toUpperCase() === "K") {
          score = MATE - ply;
        } else {
          score = -quiescence(board, -turn, -beta, -alpha, ply + 1, context);
        }
      } finally {
        unmakeMove(board, undo);
      }
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  function search(board, turn, depth, alpha, beta, ply, context) {
    context.nodes++;
    if (context.deadline && (context.nodes & 255) === 0 && Date.now() >= context.deadline) {
      throw "xiangqi-search-timeout";
    }
    if (findGeneral(board, turn) < 0) return -MATE + ply;
    if (findGeneral(board, -turn) < 0) return MATE - ply;
    if (depth <= 0) return quiescence(board, turn, alpha, beta, ply, context);

    var moves = legalMoves(board, turn);
    if (!moves.length) return -MATE + ply;
    orderMoves(moves);
    var best = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var undo = makeMove(board, moves[i]);
      var score;
      try {
        if (undo.captured && undo.captured.toUpperCase() === "K") {
          score = MATE - ply;
        } else {
          score = -search(board, -turn, depth - 1, -beta, -alpha, ply + 1, context);
        }
      } finally {
        unmakeMove(board, undo);
      }
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  function chooseAiMove(game, options) {
    if (typeof options === "string") {
      var presets = {
        easy: { maxDepth: 1, timeLimit: 120, randomness: 35 },
        normal: { maxDepth: 2, timeLimit: 450, randomness: 0 },
        hard: { maxDepth: 4, timeLimit: 2000, randomness: 0 }
      };
      options = presets[options] || presets.normal;
    }
    options = options || {};
    var maxDepth = options.maxDepth || options.depth || 2;
    var randomness = options.randomness || 0;
    var moves = legalMoves(game.board, game.turn);
    if (!moves.length) return null;
    orderMoves(moves);

    var best = moves[0];
    var context = {
      nodes: 0,
      deadline: options.timeLimit ? Date.now() + options.timeLimit : 0
    };
    var turn = game.turn;

    for (var depth = 1; depth <= maxDepth; depth++) {
      var iterationBest = null;
      var iterationScore = -Infinity;
      var alpha = -Infinity;
      try {
        for (var i = 0; i < moves.length; i++) {
          if (context.deadline && Date.now() >= context.deadline) throw "xiangqi-search-timeout";
          var undo = makeMove(game.board, moves[i]);
          var score;
          try {
            if (undo.captured && undo.captured.toUpperCase() === "K") {
              score = MATE;
            } else {
              score = -search(game.board, -turn, depth - 1, -Infinity, -alpha, 1, context);
            }
          } finally {
            unmakeMove(game.board, undo);
          }
          if (randomness) score += (Math.random() - 0.5) * randomness;
          if (score > iterationScore) {
            iterationScore = score;
            iterationBest = moves[i];
          }
          if (score > alpha) alpha = score;
        }
        best = iterationBest;
        if (iterationBest) {
          moves.splice(moves.indexOf(iterationBest), 1);
          moves.unshift(iterationBest);
        }
        if (iterationScore >= MATE - 100) break;
      } catch (error) {
        if (error !== "xiangqi-search-timeout") throw error;
        break;
      }
    }
    return { from: best.from, to: best.to, piece: best.piece, capture: best.capture };
  }

  return {
    ROWS: ROWS,
    COLS: COLS,
    RED: RED,
    BLACK: BLACK,
    createInitialBoard: createInitialBoard,
    createGame: createGame,
    colorOf: colorOf,
    inBoard: inBoard,
    pseudoMoves: pseudoMoves,
    legalMoves: legalMoves,
    legalMove: legalMove,
    applyMove: applyMove,
    undo: undo,
    makeMove: makeMove,
    unmakeMove: unmakeMove,
    isInCheck: isInCheck,
    findGeneral: findGeneral,
    positionKey: positionKey,
    evaluate: evaluate,
    chooseAiMove: chooseAiMove
  };
});
