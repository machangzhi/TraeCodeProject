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
