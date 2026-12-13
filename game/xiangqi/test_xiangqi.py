# -*- coding: utf-8 -*-
"""xiangqi.py 的单元测试。运行：python -m unittest -v"""

import unittest

from xiangqi import (
    BLACK,
    RED,
    Game,
    choose_ai_move,
    evaluate,
    in_board,
    initial_board,
    is_in_check,
    legal_moves,
    make_move,
    piece_color,
    pseudo_moves,
    unmake_move,
)


def index(row, col):
    return row * 9 + col


def small_board(pieces=(), red_general=(9, 3), black_general=(0, 4)):
    """每个小局面默认保留分处合法九宫且互不照面的双方将帅。"""
    board = [None] * 90
    board[index(*red_general)] = "K"
    board[index(*black_general)] = "k"
    for (row, col), piece in dict(pieces).items():
        board[index(row, col)] = piece
    return board


def destinations(board, color, row, col):
    source = index(row, col)
    return {target for origin, target in pseudo_moves(board, color)
            if origin == source}


class BasicRulesTest(unittest.TestCase):
    def test_initial_board_has_32_pieces_and_red_moves_first(self):
        board = initial_board()
        self.assertEqual(len(board), 90)
        self.assertEqual(sum(piece is not None for piece in board), 32)
        self.assertEqual(sum(piece_color(piece) == RED
                             for piece in board if piece is not None), 16)
        self.assertEqual(sum(piece_color(piece) == BLACK
                             for piece in board if piece is not None), 16)
        self.assertEqual("".join(board[:9]), "rnbakabnr")
        self.assertEqual("".join(board[81:]), "RNBAKABNR")
        game = Game()
        self.assertEqual(game.turn, RED)
        self.assertEqual(len(legal_moves(game.board, RED)), 44)

    def test_piece_color_and_in_board(self):
        self.assertEqual(piece_color("R"), RED)
        self.assertEqual(piece_color("p"), BLACK)
        self.assertIsNone(piece_color(None))
        self.assertTrue(in_board(0, 0))
        self.assertTrue(in_board(9, 8))
        self.assertFalse(in_board(-1, 0))
        self.assertFalse(in_board(10, 0))
        self.assertFalse(in_board(0, 9))
        with self.assertRaises(ValueError):
            piece_color("X")

    def test_make_and_unmake_restore_capture(self):
        board = small_board({(4, 4): "R", (4, 0): "p"})
        before = board.copy()
        undo = make_move(board, (index(4, 4), index(4, 0)))
        self.assertEqual(board[index(4, 0)], "R")
        self.assertIsNone(board[index(4, 4)])
        unmake_move(board, undo)
        self.assertEqual(board, before)

    def test_rook_lines_stop_at_blockers_and_can_capture(self):
        board = small_board({
            (4, 4): "R", (4, 6): "P", (4, 2): "p",
        })
        moves = destinations(board, RED, 4, 4)
        self.assertIn(index(4, 5), moves)
        self.assertIn(index(4, 3), moves)
        self.assertIn(index(4, 2), moves)
        self.assertNotIn(index(4, 6), moves)
        self.assertNotIn(index(4, 7), moves)
        self.assertNotIn(index(4, 1), moves)

    def test_knight_leg_blocks_only_corresponding_moves(self):
        board = small_board({
            (4, 4): "N", (3, 4): "P", (4, 3): "p",
            (6, 3): "p", (6, 5): "P",
        })
        moves = destinations(board, RED, 4, 4)
        self.assertNotIn(index(2, 3), moves)
        self.assertNotIn(index(2, 5), moves)
        self.assertNotIn(index(3, 2), moves)
        self.assertNotIn(index(5, 2), moves)
        self.assertIn(index(6, 3), moves)
        self.assertNotIn(index(6, 5), moves)
        self.assertIn(index(3, 6), moves)
        self.assertIn(index(5, 6), moves)

    def test_elephant_eye_blocks_move(self):
        board = small_board({
            (7, 4): "B", (6, 3): "P",
        })
        moves = destinations(board, RED, 7, 4)
        self.assertNotIn(index(5, 2), moves)
        self.assertIn(index(5, 6), moves)
        self.assertIn(index(9, 2), moves)
        self.assertIn(index(9, 6), moves)

    def test_elephants_cannot_cross_river(self):
        board = small_board({
            (5, 2): "B", (4, 2): "b",
        })
        red_moves = destinations(board, RED, 5, 2)
        black_moves = destinations(board, BLACK, 4, 2)
        self.assertNotIn(index(3, 0), red_moves)
        self.assertNotIn(index(3, 4), red_moves)
        self.assertIn(index(7, 0), red_moves)
        self.assertIn(index(7, 4), red_moves)
        self.assertNotIn(index(6, 0), black_moves)
        self.assertNotIn(index(6, 4), black_moves)
        self.assertIn(index(2, 0), black_moves)
        self.assertIn(index(2, 4), black_moves)

    def test_advisors_stay_diagonal_inside_palace(self):
        board = small_board({(8, 4): "A", (1, 4): "a"},
                            red_general=(9, 4))
        self.assertEqual(destinations(board, RED, 8, 4), {
            index(7, 3), index(7, 5), index(9, 3), index(9, 5),
        })
        self.assertEqual(destinations(board, BLACK, 1, 4), {
            index(0, 3), index(0, 5), index(2, 3), index(2, 5),
        })
        self.assertNotIn(index(6, 4), destinations(board, RED, 8, 4))

    def test_generals_walk_orthogonally_inside_palace(self):
        board = small_board()
        self.assertEqual(destinations(board, RED, 9, 3), {
            index(8, 3), index(9, 4),
        })
        self.assertEqual(destinations(board, BLACK, 0, 4), {
            index(0, 3), index(0, 5), index(1, 4),
        })

    def test_cannon_needs_exactly_one_screen_to_capture(self):
        board = small_board({
            (4, 4): "C", (4, 2): "P", (4, 0): "r",
            (4, 6): "p", (4, 7): "R", (4, 8): "r",
        }, black_general=(0, 5))
        moves = destinations(board, RED, 4, 4)
        self.assertIn(index(4, 3), moves)
        self.assertNotIn(index(4, 1), moves)
        self.assertIn(index(4, 0), moves)
        self.assertIn(index(4, 5), moves)
        self.assertNotIn(index(4, 7), moves)
        self.assertNotIn(index(4, 8), moves)

    def test_cannon_cannot_capture_without_screen(self):
        board = small_board({(4, 4): "C", (4, 1): "r"})
        moves = destinations(board, RED, 4, 4)
        self.assertIn(index(4, 3), moves)
        self.assertIn(index(4, 2), moves)
        self.assertNotIn(index(4, 1), moves)

    def test_pawns_before_and_after_crossing_river(self):
        board = small_board({
            (6, 4): "P", (4, 4): "P",
            (3, 2): "p", (5, 2): "p",
        })
        self.assertEqual(destinations(board, RED, 6, 4), {index(5, 4)})
        self.assertEqual(destinations(board, RED, 4, 4), {
            index(3, 4), index(4, 3), index(4, 5),
        })
        self.assertEqual(destinations(board, BLACK, 3, 2), {index(4, 2)})
        self.assertEqual(destinations(board, BLACK, 5, 2), {
            index(6, 2), index(5, 1), index(5, 3),
        })

    def test_cannot_capture_own_piece(self):
        board = small_board({(4, 4): "R", (4, 5): "P"})
        self.assertNotIn(index(4, 5), destinations(board, RED, 4, 4))
        game = Game(board=board)
        ok, reason = game.legal_move(index(4, 4), index(4, 5))
        self.assertFalse(ok)
        self.assertIn("己方", reason)


class SafetyAndGameTest(unittest.TestCase):
    def test_flying_generals_and_blocker(self):
        board = small_board(red_general=(9, 4), black_general=(0, 4))
        self.assertTrue(is_in_check(board, RED))
        self.assertTrue(is_in_check(board, BLACK))
        self.assertIn(index(0, 4), destinations(board, RED, 9, 4))
        board[index(5, 4)] = "P"
        self.assertFalse(is_in_check(board, RED))
        self.assertFalse(is_in_check(board, BLACK))
        self.assertNotIn(index(0, 4), destinations(board, RED, 9, 4))

    def test_move_exposing_generals_is_illegal(self):
        board = small_board({(5, 4): "R"},
                            red_general=(9, 4), black_general=(0, 4))
        moves = legal_moves(board, RED)
        self.assertNotIn((index(5, 4), index(5, 3)), moves)
        self.assertIn((index(5, 4), index(4, 4)), moves)
        game = Game(board=board)
        ok, reason = game.legal_move(index(5, 4), index(5, 3))
        self.assertFalse(ok)
        self.assertIn("照面", reason)

    def test_checked_side_must_resolve_check(self):
        board = small_board({(5, 3): "r", (5, 0): "R"},
                            black_general=(0, 5))
        self.assertTrue(is_in_check(board, RED))
        moves = legal_moves(board, RED)
        self.assertIn((index(5, 0), index(5, 3)), moves)
        self.assertIn((index(9, 3), index(9, 4)), moves)
        self.assertNotIn((index(9, 3), index(8, 3)), moves)
        self.assertNotIn((index(5, 0), index(6, 0)), moves)
        for move in moves:
            undo = make_move(board, move)
            try:
                self.assertFalse(is_in_check(board, RED))
            finally:
                unmake_move(board, undo)

    def test_capturing_general_wins(self):
        board = small_board({(1, 4): "R"})
        game = Game(board=board)
        self.assertTrue(game.apply_move(index(1, 4), index(0, 4)))
        self.assertTrue(game.finished)
        self.assertEqual(game.winner, RED)
        self.assertEqual(game.result_reason, "吃将帅")
        self.assertEqual(game.turn, BLACK)

    def test_checkmate_wins(self):
        game = Game(board=small_board({(2, 0): "R", (1, 8): "R"}))
        self.assertTrue(game.apply_move(index(2, 0), index(0, 0)))
        self.assertTrue(game.finished)
        self.assertEqual(game.winner, RED)
        self.assertEqual(game.result_reason, "将死")
        self.assertEqual(legal_moves(game.board, BLACK), [])

    def test_stalemate_wins_as_trapped_side(self):
        board = small_board({
            (3, 3): "R", (1, 8): "R", (3, 8): "R",
        })
        game = Game(board=board)
        self.assertTrue(game.apply_move(index(3, 8), index(3, 5)))
        self.assertTrue(game.finished)
        self.assertEqual(game.winner, RED)
        self.assertEqual(game.result_reason, "困毙")
        self.assertFalse(is_in_check(game.board, BLACK))
        self.assertEqual(legal_moves(game.board, BLACK), [])

    def test_third_repetition_is_draw(self):
        board = small_board({(9, 0): "R", (0, 0): "r"})
        game = Game(board=board)
        cycle = (
            (9, 0, 8, 0), (0, 0, 1, 0),
            (8, 0, 9, 0), (1, 0, 0, 0),
        )
        for r1, c1, r2, c2 in cycle:
            self.assertTrue(game.apply_move(index(r1, c1), index(r2, c2)))
        self.assertFalse(game.finished)
        for r1, c1, r2, c2 in cycle:
            self.assertTrue(game.apply_move(index(r1, c1), index(r2, c2)))
        self.assertTrue(game.finished)
        self.assertEqual(game.winner, 0)
        self.assertEqual(game.result_reason, "三次重复局面")
        self.assertEqual(game.position_counts[(tuple(board), RED)], 3)

    def test_120_halfmoves_without_capture_or_pawn_is_draw(self):
        game = Game(board=small_board({(9, 0): "R"}))
        game.halfmove = 119
        self.assertTrue(game.apply_move(index(9, 0), index(8, 0)))
        self.assertTrue(game.finished)
        self.assertEqual(game.winner, 0)
        self.assertIn("120", game.result_reason)

    def test_capture_and_pawn_move_reset_halfmove(self):
        capture_game = Game(board=small_board(
            {(4, 4): "R", (4, 0): "p"}, black_general=(0, 5)))
        capture_game.halfmove = 50
        self.assertTrue(capture_game.apply_move(index(4, 4), index(4, 0)))
        self.assertEqual(capture_game.halfmove, 0)

        pawn_game = Game(board=small_board({(6, 4): "P"}))
        pawn_game.halfmove = 50
        self.assertTrue(pawn_game.apply_move(index(6, 4), index(5, 4)))
        self.assertEqual(pawn_game.halfmove, 0)

    def test_undo_restores_terminal_state_and_position_counts(self):
        game = Game(board=small_board({(2, 0): "R", (1, 8): "R"}))
        before = (game.board.copy(), game.turn, game.winner, game.finished,
                  game.result_reason, game.halfmove,
                  game.position_counts.copy(), len(game.history))
        self.assertTrue(game.apply_move(index(2, 0), index(0, 0)))
        self.assertTrue(game.finished)
        self.assertTrue(game.undo())
        after = (game.board, game.turn, game.winner, game.finished,
                 game.result_reason, game.halfmove,
                 game.position_counts, len(game.history))
        self.assertEqual(after, before)
        self.assertFalse(game.undo())

    def test_undo_restores_repetition_count(self):
        game = Game(board=small_board({(9, 0): "R", (0, 0): "r"}))
        sequence = (
            (9, 0, 8, 0), (0, 0, 1, 0),
            (8, 0, 9, 0), (1, 0, 0, 0),
            (9, 0, 8, 0), (0, 0, 1, 0),
            (8, 0, 9, 0),
        )
        for r1, c1, r2, c2 in sequence:
            self.assertTrue(game.apply_move(index(r1, c1), index(r2, c2)))
        before = (game.board.copy(), game.turn, game.halfmove,
                  game.position_counts.copy(), len(game.history))
        self.assertTrue(game.apply_move(index(1, 0), index(0, 0)))
        self.assertTrue(game.finished)
        self.assertTrue(game.undo())
        self.assertEqual((game.board, game.turn, game.halfmove,
                          game.position_counts, len(game.history)), before)
        self.assertFalse(game.finished)
        self.assertIsNone(game.winner)
        self.assertIsNone(game.result_reason)

    def test_invalid_move_does_not_change_game(self):
        game = Game()
        before = (game.board.copy(), game.turn, game.halfmove,
                  game.position_counts.copy(), len(game.history))
        ok, reason = game.legal_move(index(3, 0), index(4, 0))
        self.assertFalse(ok)
        self.assertIn("对方", reason)
        self.assertFalse(game.apply_move(index(3, 0), index(4, 0)))
        self.assertEqual((game.board, game.turn, game.halfmove,
                          game.position_counts, len(game.history)), before)


class EvaluationAndAITest(unittest.TestCase):
    def test_evaluate_is_red_relative(self):
        self.assertEqual(evaluate(initial_board()), 0)
        self.assertGreater(evaluate(small_board({(4, 0): "R"})), 0)
        self.assertLess(evaluate(small_board({(4, 0): "r"})), 0)

    def test_ai_returns_a_legal_move(self):
        game = Game(board=small_board({(4, 0): "R", (4, 8): "r"}))
        before = game.board.copy()
        move = choose_ai_move(game, depth=2)
        self.assertIn(move, legal_moves(game.board, game.turn))
        self.assertEqual(game.board, before)

    def test_ai_chooses_one_move_checkmate(self):
        # 相堵住己方帅线，避免另一个困毙着法与将死同分。
        game = Game(board=small_board({
            (2, 0): "R", (1, 8): "R", (7, 3): "B",
        }))
        move = choose_ai_move(game, depth=1)
        self.assertEqual(move, (index(2, 0), index(0, 0)))
        self.assertTrue(game.apply_move(*move))
        self.assertEqual(game.result_reason, "将死")

    def test_ai_captures_higher_value_piece(self):
        board = small_board({
            (4, 4): "R", (4, 1): "r", (4, 7): "n",
        }, black_general=(0, 5))
        game = Game(board=board)
        move = choose_ai_move(game, depth=2)
        self.assertEqual(move, (index(4, 4), index(4, 1)))

    def test_ai_timeout_fallback_is_legal_and_board_is_restored(self):
        game = Game(board=small_board({(4, 0): "R", (4, 8): "r"}))
        before = game.board.copy()
        move = choose_ai_move(game, depth=5, time_limit=0)
        self.assertIn(move, legal_moves(game.board, game.turn))
        self.assertEqual(game.board, before)

    def test_ai_returns_none_when_no_legal_move(self):
        board = small_board({(0, 0): "R", (1, 8): "R"})
        game = Game(board=board, turn=BLACK)
        self.assertEqual(legal_moves(board, BLACK), [])
        self.assertIsNone(choose_ai_move(game, depth=2))


if __name__ == "__main__":
    unittest.main()
