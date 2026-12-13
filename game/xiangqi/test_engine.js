/* 运行：node test_engine.js */
"use strict";

var assert = require("assert");
var X = require("./web/engine.js");
var passed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok " + passed + " - " + name);
  } catch (error) {
    console.error("not ok - " + name);
    throw error;
  }
}

function emptyGame(turn) {
  var board = new Array(90).fill(null);
  board[0 * 9 + 3] = "k";
  board[9 * 9 + 4] = "K";
  return X.createGame(board, turn || X.RED);
}

function put(game, piece, r, c) {
  game.board[r * 9 + c] = piece;
}

function movesFrom(game, r, c, legal) {
  var from = r * 9 + c;
  var moves = legal ? X.legalMoves(game.board, game.turn) : X.pseudoMoves(game.board, game.turn);
  return moves.filter(function (move) { return move.from === from; })
    .map(function (move) { return move.to; });
}

function hasMove(game, fr, fc, tr, tc, legal) {
  return movesFrom(game, fr, fc, legal).indexOf(tr * 9 + tc) >= 0;
}

function perft(board, turn, depth) {
  if (depth === 0) return 1;
  var nodes = 0;
  var moves = X.legalMoves(board, turn);
  for (var i = 0; i < moves.length; i++) {
    var undo = X.makeMove(board, moves[i]);
    nodes += perft(board, -turn, depth - 1);
    X.unmakeMove(board, undo);
  }
  return nodes;
}

test("标准初始局面有 32 子、红先、44 个合法着法", function () {
  var game = X.createGame();
  assert.strictEqual(game.board.filter(Boolean).length, 32);
  assert.strictEqual(game.turn, X.RED);
  assert.strictEqual(X.legalMoves(game.board, X.RED).length, 44);
});

test("初始局面 Perft 与标准节点数一致", function () {
  var board = X.createInitialBoard();
  assert.strictEqual(perft(board, X.RED, 1), 44);
  assert.strictEqual(perft(board, X.RED, 2), 1920);
  assert.strictEqual(perft(board, X.RED, 3), 79666);
});

test("车直线行走且不能越子", function () {
  var game = emptyGame();
  put(game, "R", 4, 4);
  put(game, "p", 4, 6);
  assert(hasMove(game, 4, 4, 4, 5));
  assert(hasMove(game, 4, 4, 4, 6));
  assert(!hasMove(game, 4, 4, 4, 7));
  assert(!hasMove(game, 4, 4, 5, 5));
});

test("马走日并受蹩马腿限制", function () {
  var game = emptyGame();
  put(game, "N", 4, 4);
  assert(hasMove(game, 4, 4, 2, 3));
  put(game, "P", 3, 4);
  assert(!hasMove(game, 4, 4, 2, 3));
  assert(!hasMove(game, 4, 4, 2, 5));
  assert(hasMove(game, 4, 4, 3, 2));
});

test("象走田、塞象眼且不能过河", function () {
  var game = emptyGame();
  put(game, "B", 5, 2);
  assert(!hasMove(game, 5, 2, 3, 0));
  assert(hasMove(game, 5, 2, 7, 0));
  put(game, "P", 6, 1);
  assert(!hasMove(game, 5, 2, 7, 0));
});

test("士与帅只能在九宫内活动", function () {
  var game = emptyGame();
  put(game, "A", 9, 3);
  assert(hasMove(game, 9, 3, 8, 4));
  assert(!hasMove(game, 9, 3, 8, 3));
  assert(hasMove(game, 9, 4, 8, 4));
  assert(hasMove(game, 9, 4, 9, 5));
  assert(!hasMove(game, 9, 4, 6, 4));
});

test("炮移动不越子，吃子必须恰隔一个炮架", function () {
  var game = emptyGame();
  put(game, "C", 4, 4);
  put(game, "p", 4, 2);
  put(game, "r", 4, 0);
  assert(hasMove(game, 4, 4, 4, 3));
  assert(!hasMove(game, 4, 4, 4, 2));
  assert(hasMove(game, 4, 4, 4, 0));
  put(game, "P", 4, 1);
  assert(!hasMove(game, 4, 4, 4, 0));
});

test("兵过河前只能向前，过河后可平移但不能后退", function () {
  var game = emptyGame();
  put(game, "P", 6, 4);
  assert(hasMove(game, 6, 4, 5, 4));
  assert(!hasMove(game, 6, 4, 6, 3));
  var crossing = emptyGame();
  put(crossing, "P", 4, 4);
  assert(hasMove(crossing, 4, 4, 4, 3));
  assert(hasMove(crossing, 4, 4, 4, 5));
  assert(!hasMove(crossing, 4, 4, 5, 4));
});

test("不能移动对方棋子或吃己方棋子", function () {
  var game = emptyGame();
  put(game, "R", 6, 0);
  put(game, "P", 5, 0);
  put(game, "r", 6, 1);
  assert.strictEqual(X.legalMove(game, 6 * 9 + 1, 5 * 9 + 1).ok, false);
  assert.strictEqual(X.legalMove(game, 6 * 9, 5 * 9).ok, false);
});

test("移开屏障导致将帅照面属于非法着法", function () {
  var game = emptyGame();
  game.board[0 * 9 + 3] = null;
  put(game, "k", 0, 4);
  put(game, "R", 8, 4);
  assert.strictEqual(X.legalMove(game, 8 * 9 + 4, 8 * 9 + 3).ok, false);
  assert.strictEqual(X.legalMove(game, 8 * 9 + 4, 7 * 9 + 4).ok, true);
});

test("被将军时不能置之不理", function () {
  var game = emptyGame();
  put(game, "r", 4, 4);
  put(game, "P", 6, 0);
  assert.strictEqual(X.isInCheck(game.board, X.RED), true);
  assert.strictEqual(X.legalMove(game, 6 * 9, 5 * 9).ok, false);
  var replies = X.legalMoves(game.board, X.RED);
  assert(replies.length > 0);
  replies.forEach(function (move) {
    var undo = X.makeMove(game.board, move);
    assert.strictEqual(X.isInCheck(game.board, X.RED), false);
    X.unmakeMove(game.board, undo);
  });
});

test("将死立即终局，AI 能找到一步将杀", function () {
  var game = emptyGame();
  game.board[0 * 9 + 3] = null;
  put(game, "k", 0, 4);
  put(game, "R", 1, 0);
  put(game, "R", 1, 3);
  put(game, "P", 5, 4);
  var choice = X.chooseAiMove(game, { depth: 1, timeLimit: 2000 });
  var result = X.applyMove(game, choice);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.finished, true);
  assert.strictEqual(result.winner, X.RED);
  assert.strictEqual(result.resultReason, "将死");
});

test("AI 优先吃高价值棋子且走法合法", function () {
  var game = emptyGame(X.BLACK);
  game.board[9 * 9 + 4] = null;
  put(game, "K", 9, 5);
  put(game, "r", 4, 4);
  put(game, "P", 4, 2);
  put(game, "R", 4, 6);
  var choice = X.chooseAiMove(game, { depth: 1, timeLimit: 2000 });
  assert.strictEqual(choice.from, 4 * 9 + 4);
  assert.strictEqual(choice.to, 4 * 9 + 6);
  assert.strictEqual(X.applyMove(game, choice).ok, true);
});

test("悔棋完整恢复棋盘、轮次与局面计数", function () {
  var game = X.createGame();
  var key = X.positionKey(game.board, game.turn);
  var result = X.applyMove(game, 6 * 9, 5 * 9);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(game.turn, X.BLACK);
  X.undo(game);
  assert.strictEqual(X.positionKey(game.board, game.turn), key);
  assert.strictEqual(game.turn, X.RED);
  assert.strictEqual(game.history.length, 0);
  assert.strictEqual(game.lastMove, null);
  assert.deepStrictEqual(Object.keys(game.positionCounts), [key]);
});

console.log("1.." + passed);
console.log("全部 " + passed + " 项 JavaScript 引擎测试通过");
