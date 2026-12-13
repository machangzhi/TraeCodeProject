# -*- coding: utf-8 -*-
"""围棋核心规则（无外部依赖，可独立测试 / 供前端逻辑对照）。

实现范围：
  - 任意路棋盘（默认 19 路）
  - 轮流落子、黑先
  - 提子（气为 0 的连通块被提）
  - 禁入点（自杀，除非落子能提走对方子）
  - 打劫（禁止立即回提导致局面重复，采用「局面快照」判重，覆盖常见劫争）
  - 终局数子（中国规则简化版：子 + 只邻接单方的空，黑贴 3.75 子 = 7.5 目）

坐标约定：r 为行（纵，从上到下 0..size-1），c 为列（横，从左到右 0..size-1）。
棋子：EMPTY=0, BLACK=1, WHITE=2。
"""

EMPTY, BLACK, WHITE = 0, 1, 2
DIRS = ((-1, 0), (1, 0), (0, -1), (0, 1))

# 19 路标准贴目：黑贴 3.75 子（中国规则）= 7.5 目
DEFAULT_KOMI = 3.75


def opponent(player):
    return WHITE if player == BLACK else BLACK


def in_board(size, r, c):
    return 0 <= r < size and 0 <= c < size


# 各路线标准星位（含天元）
def star_points(size):
    if size == 19:
        m = [3, 9, 15]
    elif size == 13:
        m = [3, 6, 9]
    elif size == 9:
        m = [2, 4, 6]
    else:
        m = []
    return [(r, c) for r in m for c in m]


def is_star(size, r, c):
    return (r, c) in star_points(size)


def edge_distance(size, r, c):
    """到最近一条边线的距离（0 = 一路）。"""
    return min(r, c, size - 1 - r, size - 1 - c)


def nearest_corner_distance(size, r, c):
    """到最近一个棋盘角的曼哈顿距离。"""
    return min(r + c,
               r + (size - 1 - c),
               (size - 1 - r) + c,
               (size - 1 - r) + (size - 1 - c))


def opening_value(size, r, c):
    """布局阶段静态位置价值：金角 > 银边 > 草肚皮，自适应路数。

    三/四线是布局黄金线；一线/二线布局期负分；中腹随远离边线递减。
    角部（同时靠近两条边）额外加分。
    """
    ed = edge_distance(size, r, c)
    if ed == 0:
        v = -22.0          # 一线
    elif ed == 1:
        v = -8.0           # 二线
    elif ed == 2:
        v = 26.0           # 三线
    elif ed == 3:
        v = 32.0           # 四线（星位线）
    elif ed == 4:
        v = 22.0           # 五线
    else:
        v = max(0.0, 16.0 - (ed - 5) * 3.0)  # 中腹递减
    nd = nearest_corner_distance(size, r, c)
    if nd <= 8:
        v += (8 - nd) * 1.5  # 越靠近角越好（角 > 边 > 中腹）
    return v


def _nearest_own_dist(own_stones, r, c):
    """(r,c) 到最近一颗己方棋子的曼哈顿距离；无己方棋子返回 None。"""
    best = None
    for i, j in own_stones:
        d = abs(i - r) + abs(j - c)
        if best is None or d < best:
            best = d
    return best


def _corner_index(size, r, c):
    """点所在的角象限编号：0=左上 1=右上 2=左下 3=右下。"""
    mid = size // 2
    return (1 if r >= mid else 0) * 2 + (1 if c >= mid else 0)


def _clone(g):
    return [row[:] for row in g]


def _neighbors(size, r, c):
    out = []
    for dr, dc in DIRS:
        nr, nc = r + dr, c + dc
        if in_board(size, nr, nc):
            out.append((nr, nc))
    return out


def _group_on(g, size, r, c):
    color = g[r][c]
    if color == EMPTY:
        return set()
    seen = set()
    stack = [(r, c)]
    while stack:
        cr, cc = stack.pop()
        if (cr, cc) in seen:
            continue
        seen.add((cr, cc))
        for nr, nc in _neighbors(size, cr, cc):
            if g[nr][nc] == color:
                stack.append((nr, nc))
    return seen


def _liberties_on(g, size, grp):
    libs = set()
    for r, c in grp:
        for nr, nc in _neighbors(size, r, c):
            if g[nr][nc] == EMPTY:
                libs.add((nr, nc))
    return libs


def _capture_on(g, size, player):
    """在 g 上假定 player 刚落子，提走对方无气的块，返回被提坐标集合。"""
    opp = opponent(player)
    captured = set()
    checked = set()
    for r in range(size):
        for c in range(size):
            if g[r][c] != opp or (r, c) in checked:
                continue
            grp = _group_on(g, size, r, c)
            checked |= grp
            if not _liberties_on(g, size, grp):
                for gr, gc in grp:
                    g[gr][gc] = EMPTY
                captured |= grp
    return captured


class Board:
    """保存盘面状态与规则所需的上下文。"""

    def __init__(self, size=19, komi=DEFAULT_KOMI):
        self.size = size
        self.komi = komi
        self.grid = [[EMPTY] * size for _ in range(size)]
        self.current = BLACK
        # 每方提子数
        self.captures = {BLACK: 0, WHITE: 0}
        # 已出现过的局面快照字符串，用于打劫（劫争）判重
        self._history = set()
        self._history.add(self._snapshot())
        self.moves = []            # 落子记录 [{r,c,player,captured}] 或 {'pass': True, 'player'}
        self.consecutive_passes = 0
        self.finished = False

    # ---------- 基础工具 ----------

    def _snapshot(self):
        return "".join(str(self.grid[r][c]) for r in range(self.size) for c in range(self.size))

    def neighbors(self, r, c):
        for dr, dc in DIRS:
            nr, nc = r + dr, c + dc
            if in_board(self.size, nr, nc):
                yield nr, nc

    def group(self, r, c):
        """返回 (r,c) 所在同色连通块的坐标集合；若该点为空返回空集合。"""
        color = self.grid[r][c]
        if color == EMPTY:
            return set()
        seen = set()
        stack = [(r, c)]
        while stack:
            cr, cc = stack.pop()
            if (cr, cc) in seen:
                continue
            seen.add((cr, cc))
            for nr, nc in self.neighbors(cr, cc):
                if (nr, nc) not in seen and self.grid[nr][nc] == color:
                    stack.append((nr, nc))
        return seen

    def liberties(self, group_set):
        libs = set()
        for r, c in group_set:
            for nr, nc in self.neighbors(r, c):
                if self.grid[nr][nc] == EMPTY:
                    libs.add((nr, nc))
        return libs

    # ---------- 落子 ----------

    def legal_move(self, r, c, player):
        """判断 (r,c) 对 player 是否合法，不修改盘面。"""
        if self.finished:
            return False, "对局已结束"
        if not in_board(self.size, r, c):
            return False, "坐标越界"
        if self.grid[r][c] != EMPTY:
            return False, "此处已有棋子"

        # 临时落子，模拟提子后判断
        self.grid[r][c] = player
        captured = self._capture_after(player)
        own_group = self.group(r, c)
        own_libs = self.liberties(own_group)
        snap_after = self._snapshot()

        # 还原盘面（本函数不产生副作用）
        # 先放回被提走的子
        for (cr, cc) in captured:
            self.grid[cr][cc] = opponent(player)
        self.grid[r][c] = EMPTY

        if not own_libs:
            return False, "禁入点（自杀）"
        if snap_after in self._history:
            return False, "打劫（不能立即回提）"
        return True, ""

    def _capture_after(self, player):
        """假定 player 刚落子，提走对方无气的连通块，返回被提坐标集合。"""
        opp = opponent(player)
        captured = set()
        checked = set()
        for r in range(self.size):
            for c in range(self.size):
                if self.grid[r][c] != opp or (r, c) in checked:
                    continue
                g = self.group(r, c)
                checked |= g
                if not self.liberties(g):
                    for (gr, gc) in g:
                        self.grid[gr][gc] = EMPTY
                    captured |= g
        return captured

    def play(self, r, c, player=None):
        """落子。成功返回 True，失败返回 False（原因写入 self.last_error）。"""
        if player is None:
            player = self.current
        ok, reason = self.legal_move(r, c, player)
        if not ok:
            self.last_error = reason
            return False

        self.grid[r][c] = player
        captured = self._capture_after(player)
        self.captures[player] += len(captured)
        self.moves.append({"r": r, "c": c, "player": player,
                           "captured": sorted(captured)})
        self._history.add(self._snapshot())
        self.consecutive_passes = 0
        self.current = opponent(player)
        self.last_error = ""
        return True

    def pass_move(self, player=None):
        """停一手（pass）。双方连续 pass 则终局。"""
        if player is None:
            player = self.current
        if self.finished:
            return False
        self.moves.append({"pass": True, "player": player})
        self.consecutive_passes += 1
        self.current = opponent(player)
        if self.consecutive_passes >= 2:
            self.finished = True
        return True

    # ---------- 人机对战 AI（启发式）----------

    def _atari_groups(self, player):
        """返回 player 所有只剩 1 气的连通块。"""
        out = []
        checked = set()
        for r in range(self.size):
            for c in range(self.size):
                if self.grid[r][c] != player or (r, c) in checked:
                    continue
                g = self.group(r, c)
                checked |= g
                if len(self.liberties(g)) == 1:
                    out.append(g)
        return out

    def _eval_move(self, r, c, player, atari_groups, own_stones, opening,
                   occupied_corners):
        """评估 player 在 (r,c) 落子的分数（调用方需保证合法）。

        own_stones: 己方现有棋子坐标列表；opening: 是否处于布局阶段；
        occupied_corners: 已有棋子（无论黑白）的角象限编号集合。
        """
        opp = opponent(player)
        size = self.size
        g = _clone(self.grid)
        g[r][c] = player
        captured = _capture_on(g, size, player)
        score = 0.0

        # 1) 吃子收益（最优先）
        score += len(captured) * 1000.0

        # 2) 自身落子后所在块的气与规模
        own = _group_on(g, size, r, c)
        libs = len(_liberties_on(g, size, own))
        if libs <= 1:
            score -= 80.0          # 落子后自己仍只剩 1 气，危险
        else:
            score += libs * 2.0
        # 布局期降低大块权重，让占角/拆边主导；中盘鼓励连片做大块
        score += len(own) * (1.0 if opening else 3.0)

        # 3) 对对方相邻块的压迫
        seen_opp = set()
        for nr, nc in _neighbors(size, r, c):
            if g[nr][nc] != opp or (nr, nc) in seen_opp:
                continue
            og = _group_on(g, size, nr, nc)
            seen_opp |= og
            ol = len(_liberties_on(g, size, og))
            if ol == 1:
                score += 60.0       # 打吃
            elif ol == 2:
                score += 15.0

        # 4) 我方有被打吃的块时：若此手能改善（与之相邻从而长气），重奖
        for ag in atari_groups:
            for ar, ac in _neighbors(size, r, c):
                if (ar, ac) in ag:
                    # 落子后该被打吃块（在 g 上重新定位）的气是否变多
                    r0, c0 = next(iter(ag))
                    new_libs = len(_liberties_on(g, size, _group_on(g, size, r0, c0)))
                    if new_libs >= 2:
                        score += 250.0
                    break

        # 5) 连片偏好 + 布局期展开（拆边）
        own_nb = sum(1 for nr, nc in _neighbors(size, r, c)
                     if self.grid[nr][nc] == player)
        if opening:
            # 布局期降低紧贴权重，鼓励拆边而不是抱团
            score += own_nb * 1.0
            d = _nearest_own_dist(own_stones, r, c)
            if d is not None:
                if d == 1:
                    score -= 8.0        # 紧贴己子/填空，布局期低效
                elif 2 <= d <= 4:
                    score += 10.0       # 理想拆边距离
                elif 5 <= d <= 6:
                    score += 4.0
                elif d >= 7:
                    score -= 3.0        # 过于分散
            # 占空角奖励：此角象限双方皆无子、且位于角部区域
            if (nearest_corner_distance(size, r, c) <= 7
                    and _corner_index(size, r, c) not in occupied_corners):
                score += 8.0
        else:
            score += own_nb * 4.0      # 中盘鼓励连接、战斗

        # 6) 位置价值：金角银边草肚皮（布局期权重高，中盘仍保留偏好）
        pos = opening_value(size, r, c)
        score += pos if opening else pos * 0.35
        if is_star(size, r, c):
            score += 6.0
        # 防填眼：四邻皆己方，疑似眼位，减分
        adj_own = sum(1 for nr, nc in _neighbors(size, r, c)
                      if self.grid[nr][nc] == player)
        if adj_own == 4:
            score -= 30.0
        # 一路线额外减分
        if r == 0 or r == size - 1 or c == 0 or c == size - 1:
            score -= 5.0

        return score

    def choose_ai_move(self, player=None):
        """启发式选点；返回 (r,c) 或 None（应停一手）。"""
        if player is None:
            player = self.current
        if self.finished:
            return None

        size = self.size
        total_stones = 0
        own_stones = []
        occupied_corners = set()
        for r in range(size):
            for c in range(size):
                v = self.grid[r][c]
                if v != EMPTY:
                    total_stones += 1
                    occupied_corners.add(_corner_index(size, r, c))
                    if v == player:
                        own_stones.append((r, c))
        # 布局阶段阈值：双方合计约前 size*1.5 手
        opening = total_stones < size + size // 2
        atari_groups = self._atari_groups(player)
        best, best_score = None, -1e18

        # 空盘：选布局价值最高的空角星位
        if total_stones == 0:
            cands = star_points(size)
            if cands:
                cands.sort(key=lambda p: opening_value(size, p[0], p[1]),
                           reverse=True)
                return cands[0]
            for r in range(size):
                for c in range(size):
                    v = opening_value(size, r, c)
                    if v > best_score:
                        best_score, best = v, (r, c)
            return best

        for r in range(size):
            for c in range(size):
                if self.grid[r][c] != EMPTY:
                    continue
                ok, _ = self.legal_move(r, c, player)
                if not ok:
                    continue
                sc = self._eval_move(r, c, player, atari_groups,
                                     own_stones, opening, occupied_corners)
                if sc > best_score:
                    best_score = sc
                    best = (r, c)
        return best

    # ---------- 终局数子 ----------

    def score(self):
        """终局数子（中国规则简化版）。

        返回 dict：black 子+空、white 子+空、komi、winner。
        空点归属：用 flood fill 找空区域，若该区域只邻接一种颜色则归该方，否则为中性不归任何方。
        """
        size = self.size
        visited = [[False] * size for _ in range(size)]
        black_territory = 0
        white_territory = 0
        black_stones = 0
        white_stones = 0

        for r in range(size):
            for c in range(size):
                v = self.grid[r][c]
                if v == BLACK:
                    black_stones += 1
                elif v == WHITE:
                    white_stones += 1
                elif not visited[r][c]:
                    # flood fill 一个空区域
                    region = []
                    stack = [(r, c)]
                    borders = set()
                    while stack:
                        cr, cc = stack.pop()
                        if visited[cr][cc]:
                            continue
                        visited[cr][cc] = True
                        region.append((cr, cc))
                        for nr, nc in self.neighbors(cr, cc):
                            nv = self.grid[nr][nc]
                            if nv == EMPTY and not visited[nr][nc]:
                                stack.append((nr, nc))
                            elif nv != EMPTY:
                                borders.add(nv)
                    if borders == {BLACK}:
                        black_territory += len(region)
                    elif borders == {WHITE}:
                        white_territory += len(region)
                    # 同时邻接黑白或不邻接任何子的空区域为中性，不计

        black_total = black_stones + black_territory
        white_total = white_stones + white_territory + self.komi
        if black_total > white_total:
            winner = BLACK
            margin = black_total - white_total
        elif white_total > black_total:
            winner = WHITE
            margin = white_total - black_total
        else:
            winner = 0  # 和棋（贴目下极少出现）
            margin = 0
        return {
            "black_stones": black_stones,
            "white_stones": white_stones,
            "black_territory": black_territory,
            "white_territory": white_territory,
            "black_total": black_total,
            "white_total": round(white_total, 2),
            "komi": self.komi,
            "winner": winner,
            "margin": round(margin, 2),
        }
