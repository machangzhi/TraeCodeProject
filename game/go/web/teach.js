/* 围棋教学模式：交互规则课程 + 对局教练。
   通过 window.GoAPI（game.js 暴露）操作棋盘与规则，不改动对局逻辑。 */
(function () {
  "use strict";

  var api = window.GoAPI;
  if (!api) return;

  var panel = document.getElementById("teachPanel");
  var elProgress = document.getElementById("teachProgress");
  var elTitle = document.getElementById("teachTitle");
  var elIntro = document.getElementById("teachIntro");
  var elGoal = document.getElementById("teachGoal");
  var elMsg = document.getElementById("teachMsg");
  var prevBtn = document.getElementById("teachPrevBtn");
  var nextBtn = document.getElementById("teachNextBtn");
  var retryBtn = document.getElementById("teachRetryBtn");
  var freeBtn = document.getElementById("teachFreeBtn");
  var courseBtn = document.getElementById("teachCourseBtn");
  var hintBtn = document.getElementById("teachHintBtn");
  var passBtn = document.getElementById("passBtn");
  var scoreBtn = document.getElementById("scoreBtn");

  var active = false;       // 是否处于教学模式
  var inCourse = true;      // 课程阶段 / 自由对局教练
  var lessonIndex = 0;
  var stepIndex = 0;
  var stepDone = false;
  var recommended = null;   // 教练推荐点缓存

  function edgeDist(n, r, c) { return Math.min(r, c, n - 1 - r, n - 1 - c); }
  function cornerDist(n, r, c) {
    return Math.min(r + c, r + (n - 1 - c), (n - 1 - r) + c, (n - 1 - r) + (n - 1 - c));
  }
  function rc(pos) { return "第 " + (pos.r + 1) + " 行第 " + (pos.c + 1) + " 列"; }
  function hl(r, c, color, label) {
    return { r: r, c: c, color: color || "#2f9e44", label: label || "" };
  }
  function clone(g) { return g.map(function (row) { return row.slice(); }); }

  /* ========== 课程内容 ========== */

  var LESSONS = [
    {
      id: "play",
      title: "第 1 课 · 落子与轮流",
      size: 9, black: [], white: [],
      intro: "围棋下在横线与竖线的交叉点上，而不是格子里。\n黑棋先下，然后黑白轮流，一次一颗；落下后不能移动。",
      steps: [{
        goal: "试着在任意空交叉点落下一颗黑子。",
        check: function (evt) {
          if (evt.type !== "play") return { retry: false, msg: "请点在空的交叉点上。" };
          return { done: true, msg: "很好！你落下了第一颗棋子。注意现在轮到白棋——黑白就是这样轮流进行的。" };
        }
      }]
    },
    {
      id: "liberty",
      title: "第 2 课 · 气",
      size: 9, black: [], white: [[4, 4]],
      intro: "「气」是棋子上下左右相邻的空交叉点，是棋子的生命。\n中央一颗子有 4 口气，边上 3 口，角上只有 2 口。\n气被对手全部占满，棋子就会被提走。",
      steps: [{
        turn: 1,  // 黑棋连下，演示占气
        goal: "在白子上下左右相邻的绿圈处落黑子（共 3 手），把它的气减到只剩 1 口。",
        highlights: function () {
          var out = [];
          var libs = [[3, 4], [5, 4], [4, 3], [4, 5]];
          var g = api.getGrid();
          for (var i = 0; i < libs.length; i++)
            if (g[libs[i][0]][libs[i][1]] === api.EMPTY) out.push(hl(libs[i][0], libs[i][1]));
          return out;
        },
        check: function (evt) {
          if (evt.type !== "play") return { msg: "请下在白子相邻的空交叉点上。" };
          var libs = [[3, 4], [5, 4], [4, 3], [4, 5]];
          var onLib = libs.some(function (p) { return p[0] === evt.pos.r && p[1] === evt.pos.c; });
          if (!onLib) return { retry: true, msg: "这手不占白子的气。请下在它上下左右相邻的绿圈处。" };
          var g = api.getGrid();
          if (g[4][4] === api.EMPTY)
            return { done: true, msg: "你把它的气全部占满，白子被提走了！这正是下一课的「提子」。" };
          var n = api.libertiesOf(g, api.groupOf(g, 4, 4));
          if (n === 1)
            return { done: true, msg: "白子只剩最后 1 气了！这叫「打吃」。下一课学习如何提掉它。" };
          return { msg: "好，白子还剩 " + n + " 口气。继续占它的气（绿圈处）。" };
        }
      }]
    },
    {
      id: "capture",
      title: "第 3 课 · 提子",
      size: 9, black: [[3, 4], [5, 4], [4, 3]], white: [[4, 4]],
      intro: "当一块棋的气被全部占满，它就立刻被提走。\n现在中央白子已被黑棋三面包围，只剩右侧最后 1 口气。",
      steps: [{
        goal: "下在绿圈处（第 5 行第 6 列），占掉白子最后一口气，把它提走。",
        highlights: function () { return [hl(4, 5, "#2f9e44", "!")]; },
        check: function (evt) {
          if (evt.type !== "play") return { msg: "请下在绿圈处的空点。" };
          if (api.getGrid()[4][4] === api.EMPTY)
            return { done: true, msg: "提子成功！白子被拿走了。记住：气尽则被提。留意右上角「黑提」计数 +1。" };
          return { retry: true, msg: "这手没有提子。请下在白子仅剩的那口气上（绿圈处）。" };
        }
      }]
    },
    {
      id: "suicide",
      title: "第 4 课 · 禁入点",
      size: 9, black: [], white: [[3, 4], [5, 4], [4, 3], [4, 5]],
      intro: "你不能下在让自己立刻无气的点，这叫「禁入点」（相当于自杀）。\n中央红圈被白子四面包围，黑棋下进去就没有任何气。\n例外：如果这手能同时提掉对方棋子，就是合法的。",
      steps: [{
        goal: "试着点中央的红圈，看看会发生什么。",
        highlights: function () { return [hl(4, 4, "#e0313f", "×")]; },
        check: function (evt) {
          if (evt.type === "illegal" && evt.reason.indexOf("禁入点") >= 0)
            return { done: true, msg: "没错！这里是禁入点，系统阻止了这手棋。\n再记住例外：若这手能提掉对方，就可以下。" };
          if (evt.type === "play") return { retry: true, msg: "请试着点中央被白子包围的红圈位置。" };
          return { msg: "请点中央的红圈。" };
        }
      }]
    },
    {
      id: "ko",
      title: "第 5 课 · 打劫",
      size: 9,
      black: [[1, 2], [3, 2], [2, 1]],
      white: [[2, 2], [1, 3], [3, 3], [2, 4]],
      intro: "「打劫」是一种特殊的提子循环。\n你提掉对方一子后，对方不能立即回提，\n必须先在别处下一手（叫「找劫」），隔一手才能提回来。\n这样可以防止棋局无限循环。",
      steps: [
        {
          goal: "第一步：白子 (3,3) 只剩 1 气。下在绿圈（第 3 行第 4 列）提掉它。",
          highlights: function () { return [hl(2, 3, "#2f9e44", "!")]; },
          check: function (evt) {
            if (evt.type !== "play") return { msg: "请下在绿圈处的空点。" };
            if (api.getGrid()[2][2] === api.EMPTY)
              return { done: true, msg: "提子成功！现在你的这颗黑子只剩 1 气，白棋很想马上提回来……" };
            return { retry: true, msg: "请下在绿圈处提掉白子。" };
          }
        },
        {
          turn: 2,  // 白棋尝试立即回提
          goal: "第二步：现在轮到白棋。试着点红圈（第 3 行第 3 列），立即回提。",
          highlights: function () { return [hl(2, 2, "#e0313f", "×")]; },
          check: function (evt) {
            if (evt.type === "illegal" && evt.reason.indexOf("打劫") >= 0)
              return { done: true, msg: "被阻止了！这就是打劫规则：不能立即回提，必须隔一手。\n实战中你可以先在别处下一手制造威胁，再回来提。" };
            if (evt.type === "play") return { retry: true, msg: "请试着点红圈，立即回提试试。" };
            return { msg: "请点红圈位置。" };
          }
        }
      ]
    },
    {
      id: "scoring",
      title: "第 6 课 · 围地与胜负",
      size: 9,
      black: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [8, 3]],
      white: [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5], [8, 5]],
      intro: "围棋的目标是围地：棋子围住的空点都算你的地盘。\n双方都认为无棋可下时，各停一手即终局，然后数子：\n棋子数 + 围住的空点数，多者胜。\n白棋因后下获得贴目补偿（本游戏 3.75 子）。\n棋盘上黑墙与白墙把棋盘分成左右两片，各自围空。",
      steps: [{
        goal: "不用落子，直接点下方「终局数子」按钮，看看谁赢。",
        highlights: function () { return []; },
        check: function (evt) {
          if (evt.type === "play") return { retry: true, msg: "本课不用落子，请直接点下方「终局数子」按钮。" };
          return { msg: "请点下方「终局数子」按钮。" };
        }
      }]
    },
    {
      id: "opening",
      title: "第 7 课 · 布局入门",
      size: 9, black: [], white: [],
      intro: "布局口诀：金角银边草肚皮。\n角部有两条边天然屏障，最容易围空；边次之；中腹最难。\n所以开局先占角（星位、小目），再拆边展开，最后才向中腹发展。",
      steps: [{
        turn: 1,  // 玩家连续落子：先下中腹也能保留，再占角做对比
        goal: "空盘首手，试着占一个角（绿圈星位或其附近）。",
        highlights: function () {
          return [hl(2, 2), hl(2, 6), hl(6, 2), hl(6, 6)];
        },
        check: function (evt) {
          if (evt.type !== "play") return { msg: "请下在空交叉点上。" };
          var n = api.getSize(), r = evt.pos.r, c = evt.pos.c;
          var nd = cornerDist(n, r, c), ed = edgeDist(n, r, c);
          if (nd <= 6 && ed >= 1)
            return { done: true, msg: "好棋！占角是最高效的开局。\n全部课程完成！点「自由对局（教练）」实战，我会边下边讲。" };
          if (ed >= 4)
            return { info: true, msg: "天元/中腹这手棋合法，棋子已保留在盘上。但它围空效率最低，这就是口诀里的「草肚皮」。\n再点一个角的绿圈星位对比感受一下，体会「金角」为何高效。" };
          return { done: true, msg: "落在边上也可以（银边），不过角部效率最高。\n全部课程完成！点「自由对局（教练）」实战演练。" };
        }
      }]
    }
  ];

  /* ========== 面板渲染 ========== */

  function setMsg(text, good, info) {
    elMsg.textContent = text || "";
    elMsg.classList.toggle("good", !!good);
    elMsg.classList.toggle("info", !!info);
  }

  function showPanel(show) {
    panel.hidden = !show;
  }

  function renderButtons() {
    prevBtn.hidden = !inCourse;
    nextBtn.hidden = !inCourse;
    retryBtn.hidden = !inCourse;
    freeBtn.hidden = !inCourse;
    courseBtn.hidden = inCourse;
    hintBtn.hidden = inCourse;
    prevBtn.disabled = lessonIndex === 0;
    nextBtn.textContent = lessonIndex === LESSONS.length - 1 ? "已完成全部课程" : "下一课";
    nextBtn.disabled = lessonIndex === LESSONS.length - 1;
  }

  function renderStep() {
    var lesson = LESSONS[lessonIndex];
    var step = lesson.steps[stepIndex];
    elProgress.textContent = "课程 " + (lessonIndex + 1) + "/" + LESSONS.length +
      (lesson.steps.length > 1 ? " · 步骤 " + (stepIndex + 1) + "/" + lesson.steps.length : "");
    elTitle.textContent = lesson.title;
    elIntro.textContent = lesson.intro;
    elGoal.textContent = stepDone ? "本课完成！点「下一课」继续，或点「自由对局（教练）」实战。" : step.goal;
    api.setHighlights(stepDone ? [] : (step.highlights ? step.highlights() : []));
    renderButtons();
  }

  function startLesson(i) {
    inCourse = true;
    lessonIndex = Math.max(0, Math.min(i, LESSONS.length - 1));
    stepIndex = 0;
    stepDone = false;
    var lesson = LESSONS[lessonIndex];
    if (api.getSize() !== lesson.size) api.setSize(lesson.size);
    api.setupPosition(lesson.black, lesson.white, api.BLACK);
    setMsg("");
    renderStep();
  }

  /* ========== 课程事件处理 ========== */

  function handleResult(res) {
    if (!res) return;
    if (res.retry) {
      api.undo();  // 撤销刚才不符合目标的一手
      var step = LESSONS[lessonIndex].steps[stepIndex];
      if (step.highlights) api.setHighlights(step.highlights());
      setMsg(res.msg || "请按目标再试一次。", false);
      return;
    }
    if (res.done) {
      if (stepIndex < LESSONS[lessonIndex].steps.length - 1) {
        stepIndex++;
        setMsg(res.msg, true);
        renderStep();
      } else {
        stepDone = true;
        setMsg(res.msg, true);
        renderStep();
      }
      return;
    }
    if (res.msg) setMsg(res.msg, false, res.info);
    var step = LESSONS[lessonIndex].steps[stepIndex];
    if (!res.done && !res.retry && step.highlights) api.setHighlights(step.highlights());
  }

  function courseOnBoard(pos) {
    if (stepDone) {
      setMsg("本课已完成，请点「下一课」或「自由对局（教练）」。", true);
      return;
    }
    var step = LESSONS[lessonIndex].steps[stepIndex];
    if (step.turn) api.setCurrent(step.turn);  // 课程可强制执子方（如连下3手占气）
    var current = api.getCurrent();
    var legal = api.legalMove(pos.r, pos.c, current);
    if (!legal.ok) {
      handleResult(step.check({ type: "illegal", reason: legal.reason, pos: pos }));
      return;
    }
    var before = { grid: clone(api.getGrid()), current: current };
    api.play(pos.r, pos.c);
    api.updateUI();
    api.draw();
    handleResult(step.check({ type: "play", pos: pos, before: before }));
  }

  /* ========== 对局教练 ========== */

  function enterFreeplay() {
    inCourse = false;
    recommended = null;
    if (api.getSize() !== 9) api.setSize(9);  // 新手用 9 路快棋
    api.reset();
    elProgress.textContent = "教练";
    elTitle.textContent = "自由对局 · 教练指导";
    elIntro.textContent = "你执黑先行，电脑执白。\n每手我都会讲解意图；轮到你时会给出危险提醒与推荐下法。\n双方各停一手即终局数子。";
    setMsg("");
    renderButtons();
    onHumanTurn();
  }

  function onAIMove(mv, reasons) {
    if (inCourse) return;
    elIntro.textContent = "电脑（白）下在" + rc(mv) + "：\n" + reasons.join("；") + "。";
    api.setHighlights([]);
    recommended = null;
  }

  function onHumanTurn() {
    if (inCourse || api.isFinished()) return;
    if (elMsg.textContent === "已落子，电脑思考中…") setMsg("");
    var notes = [];
    var atari = api.atariGroups(api.BLACK);
    if (atari.length > 0)
      notes.push("⚠ 注意：你有 " + atari.length + " 块棋被打吃（只剩 1 气），优先考虑长出气或反提对方。");
    recommended = api.aiChooseMove(api.BLACK);
    if (recommended) {
      var reasons = api.moveReasons(recommended.r, recommended.c, api.BLACK);
      notes.push("推荐你下" + rc(recommended) + "：" + reasons.join("；") +
        "。点「显示推荐」可在棋盘上看到位置。");
    }
    elGoal.textContent = notes.join("\n") || "轮到你落子。";
  }

  function onUndo() {
    if (inCourse) return;
    recommended = null;
    api.setHighlights([]);
    elIntro.textContent = "已撤销上一轮，棋盘与推荐已同步更新。";
    setMsg("已悔棋，请根据当前局面重新选择。", false, true);
    onHumanTurn();
  }

  function freeOnBoard(pos) {
    var reasons = api.moveReasons(pos.r, pos.c, api.BLACK);  // 落子前计算点评素材
    var res = api.tryPlay(pos.r, pos.c);
    if (!res.ok) { setMsg(res.reason + "，请换个位置。", false); return; }
    var comment;
    if (reasons.length && reasons[0].indexOf("提掉对方") === 0) {
      comment = "好棋！" + reasons[0] + "。";
    } else if (recommended && recommended.r === pos.r && recommended.c === pos.c) {
      comment = "与推荐一致，好棋！";
    } else {
      var g = api.getGrid();
      var libs = api.libertiesOf(g, api.groupOf(g, pos.r, pos.c));
      if (libs === 1) comment = "已落子。小心：你这块棋只剩 1 气，下一手可能被提。";
      else comment = "已落子，电脑思考中…";
    }
    setMsg(comment, true);
    api.afterTurn();  // 触发电脑应手（随后自动讲解并给出你的回合提示）
  }

  /* ========== 对外接口 ========== */

  window.GoTeach = {
    autoAI: function () { return active && !inCourse; },
    onBoard: function (pos) {
      if (inCourse) courseOnBoard(pos); else freeOnBoard(pos);
    },
    onAIMove: onAIMove,
    onHumanTurn: onHumanTurn,
    onUndo: onUndo,
    onModeChange: function (m) {
      active = (m === "teach");
      showPanel(active);
      if (active) startLesson(lessonIndex);
    },
    onRestart: function () {
      if (inCourse) startLesson(lessonIndex); else enterFreeplay();
    }
  };

  /* ========== 按钮事件 ========== */

  prevBtn.addEventListener("click", function () { startLesson(lessonIndex - 1); });
  nextBtn.addEventListener("click", function () { startLesson(lessonIndex + 1); });
  retryBtn.addEventListener("click", function () { startLesson(lessonIndex); });
  freeBtn.addEventListener("click", enterFreeplay);
  courseBtn.addEventListener("click", function () { startLesson(lessonIndex); });
  hintBtn.addEventListener("click", function () {
    if (recommended) api.setHighlights([hl(recommended.r, recommended.c, "#2f9e44", "荐")]);
  });

  // 课程阶段拦截「停一手」，避免扰乱练习节奏
  passBtn.addEventListener("click", function (e) {
    if (active && inCourse) {
      e.stopImmediatePropagation();
      e.preventDefault();
      setMsg("课程练习中不需要停一手，请按目标落子。", false);
    }
  }, true);

  // 数子课的完成条件：点开数子结果
  scoreBtn.addEventListener("click", function () {
    if (!active || !inCourse) return;
    if (LESSONS[lessonIndex].id === "scoring" && !stepDone) {
      stepDone = true;
      setMsg("看到结果了吧：棋子 + 围住的空，多者胜，白棋另有贴目。\n双方各停一手也会自动终局数子。", true);
      renderStep();
    }
  });
})();
