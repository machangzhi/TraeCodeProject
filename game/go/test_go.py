# -*- coding: utf-8 -*-
"""go.py 的单元测试。运行：python -m unittest -v"""

import unittest

from go import (
    BLACK,
    WHITE,
    EMPTY,
    Board,
)


def seed(b, black=None, white=None, to_move=BLACK):
    """直接布置盘面并把当前局面登记到历史，用于构造规则测试场景。"""
    for r, c in (black or []):
        b.grid[r][c] = BLACK
    for r, c in (white or []):
        b.grid[r][c] = WHITE
    b._history = {b._snapshot()}
    b.current = to_move


class BoardTest(unittest.TestCase):
    def test_new_board_empty_and_black_first(self):
        b = Board(size=19)
        self.assertTrue(all(
            b.grid[r][c] == EMPTY
            for r in range(19) for c in range(19)
        ))
        self.assertEqual(b.current, BLACK)

    def test_play_places_and_alternates(self):
        b = Board(size=9)
        self.assertTrue(b.play(2, 3, BLACK))
        self.assertEqual(b.grid[2][3], BLACK)
        self.assertEqual(b.current, WHITE)
        self.assertTrue(b.play(5, 5, WHITE))
        self.assertEqual(b.current, BLACK)

    def test_play_on_occupied_rejected(self):
        b = Board(size=9)
        b.play(2, 2, BLACK)
        self.assertFalse(b.play(2, 2, WHITE))

    def test_play_out_of_bounds_rejected(self):
        b = Board(size=9)
        self.assertFalse(b.play(-1, 0, BLACK))
        self.assertFalse(b.play(9, 0, BLACK))

    def test_capture_single_stone(self):
        b = Board(size=5)
        # 白 (1,1) 仅剩 (1,2) 一气
        seed(b, black=[(0, 1), (1, 0), (2, 1)], white=[(1, 1)], to_move=BLACK)
        self.assertTrue(b.play(1, 2, BLACK))
        self.assertEqual(b.grid[1][1], EMPTY)
        self.assertEqual(b.captures[BLACK], 1)

    def test_capture_group(self):
        b = Board(size=5)
        # 白二子 (1,1),(1,2) 仅剩 (0,1) 一气
        seed(b,
             black=[(0, 0), (0, 2), (0, 3), (1, 0), (1, 3), (2, 1), (2, 2)],
             white=[(1, 1), (1, 2)],
             to_move=BLACK)
        self.assertTrue(b.play(0, 1, BLACK))
        self.assertEqual(b.grid[1][1], EMPTY)
        self.assertEqual(b.grid[1][2], EMPTY)
        self.assertEqual(b.captures[BLACK], 2)

    def test_suicide_forbidden(self):
        b = Board(size=5)
        # (0,1) 被黑子完全围住，且落子不能提子 -> 自杀
        seed(b, black=[(0, 0), (0, 2), (1, 1)], white=[], to_move=WHITE)
        ok, reason = b.legal_move(0, 1, WHITE)
        self.assertFalse(ok)
        self.assertIn("自杀", reason)
        self.assertFalse(b.play(0, 1, WHITE))
        self.assertEqual(b.grid[0][1], EMPTY)

    def test_capture_overrides_suicide(self):
        # 落子虽自身无气，但能提走对方子 -> 合法
        b = Board(size=5)
        seed(b, black=[(0, 1), (1, 0), (2, 1)], white=[(1, 1)], to_move=BLACK)
        self.assertTrue(b.play(1, 2, BLACK))

    def test_ko_forbids_immediate_recapture(self):
        b = Board(size=5)
        # 经典劫：白 (1,1) 仅剩 (1,2) 一气；黑提子后黑子 (1,2) 也只剩 (1,1) 一气
        seed(b,
             black=[(0, 1), (1, 0), (2, 1)],
             white=[(1, 1), (0, 2), (1, 3), (2, 2)],
             to_move=BLACK)
        # 黑提子
        self.assertTrue(b.play(1, 2, BLACK))
        self.assertEqual(b.captures[BLACK], 1)
        # 白立即回提 -> 还原局面，打劫禁止
        ok, reason = b.legal_move(1, 1, WHITE)
        self.assertFalse(ok)
        self.assertIn("劫", reason)
        self.assertFalse(b.play(1, 1, WHITE))
        # 白在别处应一手，黑也应一手后，白可合法提回
        self.assertTrue(b.play(4, 4, WHITE))
        self.assertTrue(b.play(4, 3, BLACK))
        self.assertTrue(b.play(1, 1, WHITE))
        self.assertEqual(b.grid[1][2], EMPTY)
        self.assertEqual(b.captures[WHITE], 1)

    def test_two_consecutive_passes_finish(self):
        b = Board(size=5)
        self.assertTrue(b.pass_move(BLACK))
        self.assertFalse(b.finished)
        self.assertTrue(b.pass_move(WHITE))
        self.assertTrue(b.finished)
        self.assertFalse(b.play(0, 0, BLACK))  # 终局后禁止落子

    def test_pass_interrupted_by_move_resets_counter(self):
        b = Board(size=5)
        b.pass_move(BLACK)
        b.play(0, 0, WHITE)
        self.assertEqual(b.consecutive_passes, 0)

    def test_score_single_empty_owned(self):
        b = Board(size=5)
        # 黑在 (2,2) 围出一个 1 目空点（四周皆黑），白子在远处使其余空区域成为中性
        seed(b,
             black=[(2, 1), (2, 3), (1, 2), (3, 2)],
             white=[(0, 0), (4, 4)])
        s = b.score()
        self.assertEqual(s["black_territory"], 1)
        self.assertEqual(s["white_territory"], 0)

    def test_score_neutral_empty_unowned(self):
        b = Board(size=5)
        # 中间空点邻接黑白双方 -> 中性，不计入任何一方
        seed(b, black=[(0, 1)], white=[(0, 2)])
        s = b.score()
        self.assertEqual(s["black_territory"], 0)
        self.assertEqual(s["white_territory"], 0)

    def test_score_komi_white_wins_on_empty(self):
        # 空盘：黑白都 0，白有贴目，白胜
        b = Board(size=5)
        s = b.score()
        self.assertEqual(s["winner"], WHITE)


if __name__ == "__main__":
    unittest.main()
