# -*- coding: utf-8 -*-
"""中国象棋规则参照与简单 Alpha-Beta AI，仅使用 Python 标准库。"""

import time

RED = 1
BLACK = -1
BOARD_SIZE = 90

_RED_PIECES = "RNBAKCP"
_BLACK_PIECES = "rnbakcp"
_ORTHOGONAL = ((-1, 0), (1, 0), (0, -1), (0, 1))
_DIAGONAL = ((-1, -1), (-1, 1), (1, -1), (1, 1))
_KNIGHT_STEPS = (
    (-2, -1), (-2, 1), (2, -1), (2, 1),
    (-1, -2), (1, -2), (-1, 2), (1, 2),
)
_PIECE_VALUES = {
    "K": 100000,
    "R": 900,
    "C": 450,
    "N": 400,
    "B": 200,
    "A": 200,
    "P": 100,
}
_MATE_SCORE = 10000000
_INF = 10 ** 9


def initial_board():
    """返回标准初始局面；黑方在上，红方在下。"""
    board = [None] * BOARD_SIZE
    back_rank = "RNBAKABNR"
    for col, piece in enumerate(back_rank):
        board[col] = piece.lower()
        board[81 + col] = piece
    for col in (1, 7):
        board[18 + col] = "c"
        board[63 + col] = "C"
    for col in (0, 2, 4, 6, 8):
        board[27 + col] = "p"
        board[54 + col] = "P"
    return board


def piece_color(piece):
    """返回棋子所属方；空点返回 None。"""
    if piece is None:
        return None
    if piece in _RED_PIECES:
        return RED
    if piece in _BLACK_PIECES:
        return BLACK
    raise ValueError("未知棋子：%r" % (piece,))


def in_board(row, col):
    return 0 <= row < 10 and 0 <= col < 9


def _in_palace(color, row, col):
    if not 3 <= col <= 5:
        return False
    return 7 <= row <= 9 if color == RED else 0 <= row <= 2


def _add_move(board, moves, source, target, color):
    piece = board[target]
    if piece is None or piece_color(piece) != color:
        moves.append((source, target))


def _piece_moves(board, source, color):
    piece = board[source]
    if piece is None or piece_color(piece) != color:
        return []
    row, col = divmod(source, 9)
    kind = piece.upper()
    moves = []

    if kind == "R":
        for dr, dc in _ORTHOGONAL:
            r, c = row + dr, col + dc
            while in_board(r, c):
                target = r * 9 + c
                occupant = board[target]
                if occupant is None:
                    moves.append((source, target))
                else:
                    if piece_color(occupant) != color:
                        moves.append((source, target))
                    break
                r += dr
                c += dc

    elif kind == "N":
        for dr, dc in _KNIGHT_STEPS:
            r, c = row + dr, col + dc
            if not in_board(r, c):
                continue
            # 马腿位于起点向目标的两格方向上的相邻格。
            leg_row = row + (dr // 2 if abs(dr) == 2 else 0)
            leg_col = col + (dc // 2 if abs(dc) == 2 else 0)
            if board[leg_row * 9 + leg_col] is not None:
                continue
            _add_move(board, moves, source, r * 9 + c, color)

    elif kind == "B":
        for dr, dc in _DIAGONAL:
            r, c = row + 2 * dr, col + 2 * dc
            if not in_board(r, c):
                continue
            if (color == RED and r < 5) or (color == BLACK and r > 4):
                continue
            if board[(row + dr) * 9 + col + dc] is not None:
                continue
            _add_move(board, moves, source, r * 9 + c, color)

    elif kind == "A":
        for dr, dc in _DIAGONAL:
            r, c = row + dr, col + dc
            if _in_palace(color, r, c):
                _add_move(board, moves, source, r * 9 + c, color)

    elif kind == "K":
        for dr, dc in _ORTHOGONAL:
            r, c = row + dr, col + dc
            if _in_palace(color, r, c):
                _add_move(board, moves, source, r * 9 + c, color)
        # 飞将只用于同列无阻挡时吃对方将帅，不能飞到其他棋子处。
        enemy_general = "k" if color == RED else "K"
        for dr in (-1, 1):
            r = row + dr
            while 0 <= r < 10:
                target = r * 9 + col
                occupant = board[target]
                if occupant is not None:
                    if occupant == enemy_general:
                        moves.append((source, target))
                    break
                r += dr

    elif kind == "C":
        for dr, dc in _ORTHOGONAL:
            r, c = row + dr, col + dc
            has_screen = False
            while in_board(r, c):
                target = r * 9 + c
                occupant = board[target]
                if not has_screen:
                    if occupant is None:
                        moves.append((source, target))
                    else:
                        has_screen = True
                elif occupant is not None:
                    # 炮架之后遇到的第一子是对方棋子才可吃。
                    if piece_color(occupant) != color:
                        moves.append((source, target))
                    break
                r += dr
                c += dc

    elif kind == "P":
        forward = -1 if color == RED else 1
        r = row + forward
        if in_board(r, col):
            _add_move(board, moves, source, r * 9 + col, color)
        crossed_river = row <= 4 if color == RED else row >= 5
        if crossed_river:
            for dc in (-1, 1):
                c = col + dc
                if in_board(row, c):
                    _add_move(board, moves, source, row * 9 + c, color)

    return moves


def pseudo_moves(board, color):
    """返回指定方所有符合棋子行棋方式的着法，不检查己方将帅安全。"""
    if color not in (RED, BLACK):
        raise ValueError("无效行棋方：%r" % (color,))
    moves = []
    for source, piece in enumerate(board):
        if piece is not None and piece_color(piece) == color:
            moves.extend(_piece_moves(board, source, color))
    return moves


def make_move(board, move):
    """原地执行着法，返回供 unmake_move 使用的撤销记录。"""
    source, target = move
    piece = board[source]
    captured = board[target]
    board[target] = piece
    board[source] = None
    return source, target, piece, captured


def unmake_move(board, undo):
    """原地撤销 make_move，并恢复被吃棋子。"""
    source, target, piece, captured = undo
    board[source] = piece
    board[target] = captured


def _general_index(board, color):
    general = "K" if color == RED else "k"
    try:
        return board.index(general)
    except ValueError:
        return -1


def is_in_check(board, color):
    """将帅不存在也视为被将；对方飞将着法可检测将帅照面。"""
    general_index = _general_index(board, color)
    if general_index < 0:
        return True
    return any(target == general_index
               for _, target in pseudo_moves(board, -color))


def legal_moves(board, color):
    """过滤走后被将军、将帅照面等着法，棋盘不会被修改。"""
    if _general_index(board, color) < 0:
        return []
    result = []
    for move in pseudo_moves(board, color):
        undo = make_move(board, move)
        try:
            if not is_in_check(board, color):
                result.append(move)
        finally:
            unmake_move(board, undo)
    return result


def evaluate(board):
    """按子力返回红方视角分数，正分红优、负分黑优。"""
    score = 0
    for piece in board:
        if piece is None:
            continue
        value = _PIECE_VALUES[piece.upper()]
        score += value if piece_color(piece) == RED else -value
    return score


class Game:
    """管理行棋方、终局、和棋、历史与撤销。"""

    def __init__(self, board=None, turn=RED):
        if turn not in (RED, BLACK):
            raise ValueError("无效行棋方：%r" % (turn,))
        self.board = initial_board() if board is None else board
        self.turn = turn
        self.winner = None
        self.finished = False
        self.result_reason = None
        self.halfmove = 0
        self.history = []
        self.position_counts = {self._position_key(): 1}
        self.last_error = ""

    def _position_key(self):
        return tuple(self.board), self.turn

    def legal_move(self, from_index, to_index):
        if self.finished:
            return False, "对局已结束"
        if not 0 <= from_index < BOARD_SIZE or not 0 <= to_index < BOARD_SIZE:
            return False, "索引越界"
        piece = self.board[from_index]
        if piece is None:
            return False, "起点没有棋子"
        if piece_color(piece) != self.turn:
            return False, "不能走对方棋子"
        target = self.board[to_index]
        if target is not None and piece_color(target) == self.turn:
            return False, "不能吃己方棋子"
        if (from_index, to_index) not in _piece_moves(
                self.board, from_index, self.turn):
            return False, "不符合棋子走法"
        undo = make_move(self.board, (from_index, to_index))
        try:
            if is_in_check(self.board, self.turn):
                return False, "走后己方被将军或将帅照面"
        finally:
            unmake_move(self.board, undo)
        return True, ""

    def apply_move(self, from_index, to_index):
        """校验并执行当前方着法；成功返回 True，失败不改变状态。"""
        ok, reason = self.legal_move(from_index, to_index)
        if not ok:
            self.last_error = reason
            return False

        mover = self.turn
        moving_piece = self.board[from_index]
        undo = make_move(self.board, (from_index, to_index))
        captured = undo[3]
        self.history.append({
            "undo": undo,
            "turn": self.turn,
            "winner": self.winner,
            "finished": self.finished,
            "result_reason": self.result_reason,
            "halfmove": self.halfmove,
            "position_counts": self.position_counts.copy(),
        })
        self.last_error = ""
        if captured is not None or moving_piece.upper() == "P":
            self.halfmove = 0
        else:
            self.halfmove += 1
        self.turn = -mover

        key = self._position_key()
        self.position_counts[key] = self.position_counts.get(key, 0) + 1

        if captured is not None and captured.upper() == "K":
            self.finished = True
            self.winner = mover
            self.result_reason = "吃将帅"
            return True

        replies = legal_moves(self.board, self.turn)
        if not replies:
            self.finished = True
            self.winner = mover
            self.result_reason = ("将死" if is_in_check(self.board, self.turn)
                                  else "困毙")
            return True

        if self.position_counts[key] >= 3:
            self.finished = True
            self.winner = 0
            self.result_reason = "三次重复局面"
        elif self.halfmove >= 120:
            self.finished = True
            self.winner = 0
            self.result_reason = "连续120半回合无吃子且兵卒未走动"
        return True

    def undo(self):
        """撤销一手，完整恢复走子前的对局状态；无历史时返回 False。"""
        if not self.history:
            return False
        record = self.history.pop()
        unmake_move(self.board, record["undo"])
        self.turn = record["turn"]
        self.winner = record["winner"]
        self.finished = record["finished"]
        self.result_reason = record["result_reason"]
        self.halfmove = record["halfmove"]
        self.position_counts = record["position_counts"]
        self.last_error = ""
        return True


class _SearchTimeout(Exception):
    pass


def _check_timeout(deadline):
    if deadline is not None and time.monotonic() >= deadline:
        raise _SearchTimeout


def _ordered_moves(board, moves):
    # 吃子优先，并按受害棋子价值从高到低排列。
    return sorted(
        moves,
        key=lambda move: (
            -_PIECE_VALUES[board[move[1]].upper()]
            if board[move[1]] is not None else 0,
            move[0], move[1],
        ),
    )


def _negamax(board, color, depth, alpha, beta, ply, deadline):
    _check_timeout(deadline)
    if _general_index(board, color) < 0:
        return -_MATE_SCORE + ply

    moves = legal_moves(board, color)
    if not moves:
        return -_MATE_SCORE + ply
    if depth <= 0:
        return color * evaluate(board)

    best_score = -_INF
    for move in _ordered_moves(board, moves):
        _check_timeout(deadline)
        undo = make_move(board, move)
        try:
            score = -_negamax(board, -color, depth - 1,
                              -beta, -alpha, ply + 1, deadline)
        finally:
            unmake_move(board, undo)
        if score > best_score:
            best_score = score
        if score > alpha:
            alpha = score
        if alpha >= beta:
            break
    return best_score


def _search_root(board, color, moves, depth, deadline):
    best_move = None
    best_score = -_INF
    alpha = -_INF
    for move in moves:
        _check_timeout(deadline)
        undo = make_move(board, move)
        try:
            score = -_negamax(board, -color, depth - 1,
                              -_INF, -alpha, 1, deadline)
        finally:
            unmake_move(board, undo)
        if score > best_score:
            best_score = score
            best_move = move
        if score > alpha:
            alpha = score
    return best_move, best_score


def choose_ai_move(game, depth=2, time_limit=None):
    """迭代加深 Negamax；超时返回最近完整深度的最佳着法。"""
    if game.finished:
        return None
    moves = legal_moves(game.board, game.turn)
    if not moves:
        return None
    moves = _ordered_moves(game.board, moves)
    fallback = moves[0]
    if depth <= 0:
        return fallback

    deadline = None
    if time_limit is not None:
        deadline = time.monotonic() + max(0, time_limit)

    best_move = fallback
    for current_depth in range(1, depth + 1):
        if best_move in moves:
            moves.remove(best_move)
            moves.insert(0, best_move)
        try:
            iteration_move, _ = _search_root(
                game.board, game.turn, moves, current_depth, deadline)
        except _SearchTimeout:
            break
        if iteration_move is not None:
            best_move = iteration_move
    return best_move
