# -*- coding: utf-8 -*-
"""go.py 的单元测试。运行：python -m unittest -v"""

import unittest

from go import (
    BLACK,
    WHITE,
    EMPTY,
    Board,
    is_star,
    opening_value,
    edge_distance,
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


class AITest(unittest.TestCase):
    def test_opening_plays_star_or_center(self):
        b = Board(size=19)
        mv = b.choose_ai_move(BLACK)
        self.assertIsNotNone(mv)
        # 空盘首手应落在星位（含天元）
        self.assertTrue(is_star(19, mv[0], mv[1]),
                        "首手 %s 不在星位" % (mv,))

    def test_opening_first_move_is_corner_star(self):
        # 空盘首手应占空角星位，而不是天元或边星位
        b = Board(size=19)
        mv = b.choose_ai_move(BLACK)
        corner_stars = {(3, 3), (3, 15), (15, 3), (15, 15)}
        self.assertIn(mv, corner_stars, "空盘首手 %s 不是角星位" % (mv,))
        # 角的布局价值必须高于天元
        self.assertGreater(opening_value(19, mv[0], mv[1]),
                           opening_value(19, 9, 9))

    def test_opening_prefers_corner_over_center(self):
        # 19 路所有空点中，角星位的布局价值应高于中心天元
        self.assertGreater(opening_value(19, 3, 3), opening_value(19, 9, 9))
        # 角星位高于边星位
        self.assertGreater(opening_value(19, 3, 3), opening_value(19, 3, 9))
        # 三线高于一线
        self.assertGreater(opening_value(19, 3, 3), opening_value(19, 0, 0))

    def test_opening_extends_not_crowds(self):
        # 四角已被双方占满；AI 执黑布局期应在己角附近拆边/守角
        # （距最近己子 2~4 路），而不是紧贴己子抱团
        b = Board(size=19)
        seed(b, black=[(3, 3), (15, 15)], white=[(3, 15), (15, 3)],
             to_move=BLACK)
        mv = b.choose_ai_move(BLACK)
        self.assertIsNotNone(mv)
        d = min(abs(mv[0] - 3) + abs(mv[1] - 3),
                abs(mv[0] - 15) + abs(mv[1] - 15))
        self.assertIn(d, (2, 3, 4),
                      "AI 应拆边（距 2~4），实际选 %s 距 %d" % (mv, d))
        self.assertGreater(edge_distance(19, mv[0], mv[1]), 0,
                           "布局期不应落在一路 %s" % (mv,))

    def test_opening_prefers_extension_over_crowding(self):
        # 同角内：拆二 (3,5) 的布局评分应高于紧贴填空 (3,4)
        b = Board(size=19)
        seed(b, black=[(3, 3)], to_move=BLACK)
        own = [(3, 3)]
        ag = b._atari_groups(BLACK)
        occ = {0}  # 左上象限已有子，排除占空角奖励干扰
        crowd = b._eval_move(3, 4, BLACK, ag, own, True, occ)
        extend = b._eval_move(3, 5, BLACK, ag, own, True, occ)
        self.assertGreater(extend, crowd)

    def test_opening_empty_corner_bonus_requires_both_empty(self):
        # 对方已占的角不再享受占空角奖励
        b = Board(size=19)
        seed(b, black=[(3, 3)], white=[(15, 15)], to_move=BLACK)
        own = [(3, 3)]
        ag = b._atari_groups(BLACK)
        # 右下象限（角 3）有白子 -> 不占空角；右下为空 -> 占空角
        sc_occupied = b._eval_move(16, 16, BLACK, ag, own, True, {0, 3})
        sc_empty = b._eval_move(16, 16, BLACK, ag, own, True, {0})
        self.assertGreater(sc_empty, sc_occupied)

    def test_opening_does_not_fill_own_eye(self):
        # 黑围成真眼 (4,4)；布局期 AI 不应填掉自己的眼
        b = Board(size=9)
        seed(b, black=[(3, 4), (5, 4), (4, 3), (4, 5)], to_move=BLACK)
        mv = b.choose_ai_move(BLACK)
        self.assertNotEqual(mv, (4, 4), "AI 不应填掉己方真眼")

    def test_ai_captures_when_possible(self):
        # 白 (1,1) 被黑打吃，仅剩 (1,2) 一气；AI 执黑应提掉它
        b = Board(size=5)
        seed(b, black=[(0, 1), (1, 0), (2, 1)], white=[(1, 1)], to_move=BLACK)
        mv = b.choose_ai_move(BLACK)
        self.assertEqual(mv, (1, 2))
        b.play(1, 2, BLACK)
        self.assertEqual(b.grid[1][1], EMPTY)  # 白子被提

    def test_ai_escapes_atari(self):
        # AI 执白，白 (1,1) 被打吃仅剩 (1,2)；应在 (1,2) 长气逃跑
        b = Board(size=5)
        seed(b, black=[(0, 1), (1, 0), (2, 1)], white=[(1, 1)], to_move=WHITE)
        mv = b.choose_ai_move(WHITE)
        self.assertIsNotNone(mv)
        b.play(mv[0], mv[1], WHITE)
        # 逃跑后原 (1,1) 所在白块气应 >= 2
        grp = b.group(1, 1)
        self.assertGreaterEqual(len(b.liberties(grp)), 2)

    def test_ai_move_always_legal(self):
        # 随便下若干手，每手 AI 选点都必须合法且能成功落子
        b = Board(size=9)
        for _ in range(40):
            mv = b.choose_ai_move(b.current)
            if mv is None:
                b.pass_move()
                if b.finished:
                    break
                continue
            ok = b.play(mv[0], mv[1])
            self.assertTrue(ok, "AI 选了非法点 %s" % (mv,))

    def test_ai_returns_none_when_finished(self):
        b = Board(size=5)
        b.pass_move(BLACK)
        b.pass_move(WHITE)
        self.assertTrue(b.finished)
        self.assertIsNone(b.choose_ai_move())


if __name__ == "__main__":
    unittest.main()
