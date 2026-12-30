(() => {
  "use strict";

  const STORAGE_KEY = "jp_vocab_progress_v1";
  const OFFLINE_CACHE_NAME = "jp-vocab-offline-v1";
  const DATA = window.VOCAB_DATA;

  // 构建索引
  const categoryMap = new Map();
  const unitMap = new Map();
  const wordMap = new Map();
  const allWords = [];

  for (const cat of DATA.categories) {
    categoryMap.set(cat.id, cat);
    for (const unit of cat.subUnits) {
      const enrichedUnit = {
        ...unit,
        catId: cat.id,
        catTitle: cat.title,
        catJpTitle: cat.jpTitle,
        catColor: cat.color,
      };
      unitMap.set(unit.id, enrichedUnit);
      for (const w of unit.words) {
        const enrichedWord = {
          ...w,
          unitId: unit.id,
          unitCode: unit.code,
          unitTitle: unit.title,
          catTitle: cat.title,
        };
        wordMap.set(w.id, enrichedWord);
        allWords.push(enrichedWord);
      }
    }
  }

  // 状态
  let store = loadStore();
  let currentView = "home";
  let currentCategoryId = null;
  let currentUnitId = null;
  let studyPageIndex = 0;
  let studyDualMode = false;
  let wordlistExpanded = false;

  // 练习会话状态
  let quizState = {
    mode: "unit", // "unit" | "mistakes" | "retry-wrong"
    unitId: null,
    label: "",
    questions: [],
    index: 0,
    answered: false,
    correctCount: 0,
    wrongWords: [],
    currentOptions: [],
  };

  // 语音合成
  let jaVoice = null;
  function pickJaVoice() {
    if (!("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || !voices.length) return;
    const jaVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("ja"));
    if (!jaVoices.length) return;
    const preferred = ["Google 日本語", "Nanami", "Kyoko", "O-Ren", "Haruka", "Ayumi", "Ichiro"];
    jaVoice =
      jaVoices.find((v) => preferred.some((p) => v.name.includes(p))) ||
      jaVoices[0];
  }
  if ("speechSynthesis" in window) {
    pickJaVoice();
    window.speechSynthesis.onvoiceschanged = pickJaVoice;
  }

  function speakJapanese(text) {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器不支持语音朗读");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "ja-JP";
      utter.rate = store.settings.rate || 1.0;
      if (jaVoice) utter.voice = jaVoice;
      window.speechSynthesis.speak(utter);
    } catch {
      showToast("语音播放失败，请检查系统日语语音包");
    }
  }

  // 持久化
  function loadStore() {
    const fallback = {
      mastered: {},
      mistakes: {},
      favorites: {},
      settings: { rate: 1.0, autoPlay: true },
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        mastered: parsed.mastered || {},
        mistakes: parsed.mistakes || {},
        favorites: parsed.favorites || {},
        settings: {
          rate: parsed.settings?.rate || 1.0,
          autoPlay: parsed.settings?.autoPlay !== false,
        },
      };
    } catch {
      return fallback;
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // 忽略隐私模式写入失败
    }
  }

  // DOM 快捷函数
  const $ = (id) => document.getElementById(id);

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  function switchView(name) {
    currentView = name;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    $(`view-${name}`).classList.add("active");
    window.scrollTo({ top: 0, behavior: "instant" });
    updateNavBadges();
  }

  function updateNavBadges() {
    const mistakeCount = Object.keys(store.mistakes).filter((id) => wordMap.has(id)).length;
    const favCount = Object.keys(store.favorites).filter((id) => wordMap.has(id)).length;
    $("nav-mistake-count").textContent = mistakeCount;
    $("nav-favorite-count").textContent = favCount;
  }

  function isFavorited(wordId) {
    return Boolean(store.favorites[wordId]);
  }

  function toggleFavorite(wordId) {
    const w = wordMap.get(wordId);
    if (!w) return false;
    let nowFav = false;
    if (store.favorites[wordId]) {
      delete store.favorites[wordId];
      showToast(`已取消收藏「${w.cn}」`);
    } else {
      store.favorites[wordId] = { savedAt: Date.now() };
      nowFav = true;
      showToast(`已收藏「${w.cn}」`);
    }
    saveStore();
    updateNavBadges();
    return nowFav;
  }

  function syncFavButton(btn, wordId, withText = false) {
    const fav = isFavorited(wordId);
    btn.classList.toggle("is-fav", fav);
    if (withText) {
      btn.textContent = fav ? "★ 已收藏" : "☆ 收藏难词";
    } else {
      btn.textContent = fav ? "★" : "☆";
      btn.title = fav ? "取消收藏" : "收藏难词";
    }
  }

  // ==================== 视图 1：首页（大单元总览） ====================
  function renderHome() {
    const total = allWords.length;
    const masteredCount = allWords.filter((w) => store.mastered[w.id]).length;
    const favCount = Object.keys(store.favorites).filter((id) => wordMap.has(id)).length;
    const mistakeCount = Object.keys(store.mistakes).filter((id) => wordMap.has(id)).length;

    $("stat-total").textContent = total;
    $("stat-mastered").textContent = masteredCount;
    $("stat-favorites").textContent = favCount;
    $("stat-mistakes").textContent = mistakeCount;
    updateNavBadges();

    const container = $("catalog-container");
    container.innerHTML = "";

    for (const cat of DATA.categories) {
      const catWords = cat.subUnits.flatMap((u) => u.words);
      const cTotal = catWords.length;
      const cMastered = catWords.filter((w) => store.mastered[w.id]).length;
      const cMistakes = catWords.filter((w) => store.mistakes[w.id]).length;
      const pct = cTotal ? Math.round((cMastered / cTotal) * 100) : 0;
      const isEmpty = cat.subUnits.length === 0;

      const card = document.createElement("button");
      card.type = "button";
      card.className = "category-card" + (isEmpty ? " is-empty" : "");
      card.style.setProperty("--cat-color", cat.color);

      card.innerHTML = `
        <div class="category-card-top">
          <div class="category-card-title">
            <span class="category-num">${escapeHtml(cat.code || "")}</span>
            <div>
              <h2>${escapeHtml(cat.title)}</h2>
              <span class="category-jp">${escapeHtml(cat.jpTitle)}</span>
            </div>
          </div>
          <div class="unit-badges">
            ${
              isEmpty
                ? `<span class="pill-muted">待导入 · ${cat.plannedUnits || 0} 单元</span>`
                : `<span class="pill-muted">已收录 ${cat.subUnits.length}/${cat.plannedUnits || cat.subUnits.length} 单元</span>`
            }
            ${cMistakes > 0 ? `<span class="pill-pink">${cMistakes} 错题</span>` : ""}
          </div>
        </div>

        <div class="unit-progress-row">
          <div class="unit-progress-label">
            <span>总进度</span>
            <span>${isEmpty ? "尚未导入词库" : `${cMastered} / ${cTotal} 词 (${pct}%)`}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%; background:${cat.color}"></div>
          </div>
        </div>

        <div class="category-card-footer">
          <span>${isEmpty ? "后续将陆续补充" : `共 ${cTotal} 个单词`}</span>
          <span class="category-enter">${isEmpty ? "敬请期待" : "进入子单元 →"}</span>
        </div>
      `;

      card.addEventListener("click", () => {
        if (isEmpty) {
          showToast(`「${cat.title}」词库尚未导入`);
        } else {
          openCategory(cat.id);
        }
      });

      container.appendChild(card);
    }

    switchView("home");
  }

  // ==================== 视图 1.5：大单元子单元列表 ====================
  function openCategory(catId) {
    const cat = categoryMap.get(catId);
    if (!cat) return;
    currentCategoryId = catId;

    const catWords = cat.subUnits.flatMap((u) => u.words);
    const cTotal = catWords.length;
    const cMastered = catWords.filter((w) => store.mastered[w.id]).length;
    const cMistakes = catWords.filter((w) => store.mistakes[w.id]).length;
    const pct = cTotal ? Math.round((cMastered / cTotal) * 100) : 0;

    const badgeEl = $("category-badge");
    badgeEl.textContent = `大单元 ${cat.code || ""}`;
    badgeEl.style.background = `${cat.color}1f`;
    badgeEl.style.color = cat.color;
    $("category-title").textContent = `${cat.title}（${cat.jpTitle}）`;

    $("category-overview").innerHTML = `
      <div class="category-overview-top">
        <span>本大单元总进度：${cMastered} / ${cTotal} 词（${pct}%）</span>
        <div class="unit-badges">
          <span class="pill-muted">已收录 ${cat.subUnits.length}/${cat.plannedUnits || cat.subUnits.length} 小单元</span>
          ${cMistakes > 0 ? `<span class="pill-pink">${cMistakes} 错题</span>` : ""}
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%; background:${cat.color}"></div>
      </div>
    `;

    const grid = $("subunits-container");
    grid.innerHTML = "";

    for (const unit of cat.subUnits) {
      const uTotal = unit.words.length;
      const uMastered = unit.words.filter((w) => store.mastered[w.id]).length;
      const uMistakes = unit.words.filter((w) => store.mistakes[w.id]).length;
      const uPct = uTotal ? Math.round((uMastered / uTotal) * 100) : 0;

      const card = document.createElement("div");
      card.className = "unit-card";
      card.innerHTML = `
        <div class="unit-card-top">
          <span class="unit-code" style="background:${cat.color}1f; color:${cat.color}">${escapeHtml(unit.code)}</span>
          <div class="unit-titles">
            <h3>${escapeHtml(unit.title)}</h3>
            <p>${escapeHtml(unit.jpTitle)}</p>
          </div>
          <div class="unit-badges">
            <span class="pill-muted">${uTotal} 词</span>
            ${uMistakes > 0 ? `<span class="pill-pink">${uMistakes} 错题</span>` : ""}
          </div>
        </div>
        <div class="unit-progress-row">
          <div class="unit-progress-label">
            <span>掌握进度</span>
            <span>${uMastered} / ${uTotal} (${uPct}%)</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${uPct}%; background:${cat.color}"></div>
          </div>
        </div>
        <div class="unit-card-actions">
          <button class="btn-outline" data-action="study" data-unit="${unit.id}" type="button">
            📖 学习图解
          </button>
          <button class="btn-primary" data-action="quiz" data-unit="${unit.id}" type="button">
            ✏️ 开始练习
          </button>
        </div>
      `;
      grid.appendChild(card);
    }

    grid.querySelectorAll("button[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.unit;
        if (btn.dataset.action === "study") {
          openStudy(uid);
        } else {
          startUnitQuiz(uid);
        }
      });
    });

    switchView("category");
  }

  // ==================== 视图 2：学习模式 ====================
  function openStudy(unitId) {
    const unit = unitMap.get(unitId);
    if (!unit) return;
    currentUnitId = unitId;
    studyPageIndex = 0;
    wordlistExpanded = false;

    $("study-cat-tag").textContent = `${unit.catTitle} · ${unit.code}`;
    $("study-title").textContent = `${unit.title}（${unit.jpTitle}）`;

    renderStudyImages(unit);
    renderStudyWordlist(unit);
    updateWordlistDrawerUI();

    switchView("study");
  }

  function renderStudyImages(unit) {
    const tabsEl = $("page-tabs");
    tabsEl.innerHTML = "";
    unit.images.forEach((img, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn" + (!studyDualMode && studyPageIndex === idx ? " active" : "");
      btn.textContent = img.label;
      btn.addEventListener("click", () => {
        studyDualMode = false;
        studyPageIndex = idx;
        renderStudyImages(unit);
      });
      tabsEl.appendChild(btn);
    });

    const dualBtn = $("btn-dual-toggle");
    dualBtn.classList.toggle("active", studyDualMode);

    const wrap = $("study-images-wrap");
    wrap.classList.toggle("dual-mode", studyDualMode);
    wrap.innerHTML = "";

    const toShow = studyDualMode ? unit.images : [unit.images[studyPageIndex]];
    toShow.forEach((img) => {
      const card = document.createElement("div");
      card.className = "study-image-card";
      card.innerHTML = `
        <img src="${img.src}" alt="${escapeHtml(unit.title)} - ${escapeHtml(img.label)}" loading="eager" />
        <div class="study-image-caption">
          <span>${escapeHtml(img.label)}</span>
          <span>🔍 点击放大</span>
        </div>
      `;
      card.addEventListener("click", () => openLightbox(img.src, `${unit.title} · ${img.label}`));
      wrap.appendChild(card);
    });
  }

  function renderStudyWordlist(unit) {
    const listEl = $("study-wordlist");
    listEl.innerHTML = "";
    unit.words.forEach((w) => {
      const item = document.createElement("div");
      item.className = "word-row-card";
      item.innerHTML = `
        <div class="word-row-info">
          <div class="word-row-jp">
            <span>${escapeHtml(w.num)}. ${escapeHtml(w.jp)}</span>
            <span class="accent-pill">${escapeHtml(w.accent)}</span>
          </div>
          <div class="word-row-kana">${escapeHtml(w.kana)}</div>
          <div class="word-row-cn">${escapeHtml(w.cn)}${w.region ? `（${escapeHtml(w.region)}）` : ""}</div>
        </div>
        <div class="word-row-actions">
          <button class="icon-fav-btn" type="button"></button>
          <button class="icon-speak-btn" type="button" title="听日语发音">🔊</button>
        </div>
      `;
      const favBtn = item.querySelector(".icon-fav-btn");
      syncFavButton(favBtn, w.id, false);
      favBtn.addEventListener("click", () => {
        toggleFavorite(w.id);
        syncFavButton(favBtn, w.id, false);
      });
      item.querySelector(".icon-speak-btn").addEventListener("click", () => speakJapanese(w.kana));
      listEl.appendChild(item);
    });
  }

  function updateWordlistDrawerUI() {
    $("study-wordlist").classList.toggle("hidden", !wordlistExpanded);
    $("btn-toggle-wordlist").setAttribute("aria-expanded", String(wordlistExpanded));
    $("wordlist-toggle-icon").textContent = wordlistExpanded ? "收起 ▴" : "展开 ▾";
  }

  // ==================== 视图 3：练习模式 ====================
  function startUnitQuiz(unitId) {
    const unit = unitMap.get(unitId);
    if (!unit) return;
    currentUnitId = unitId;
    const words = unit.words.map((w) => wordMap.get(w.id));
    startQuizSession({
      mode: "unit",
      unitId,
      label: `${unit.code} ${unit.title}`,
      words: shuffle(words),
    });
  }

  function startMistakesQuiz() {
    const mistakeWords = Object.keys(store.mistakes)
      .map((id) => wordMap.get(id))
      .filter(Boolean);
    if (!mistakeWords.length) {
      showToast("错题本目前是空的");
      return;
    }
    startQuizSession({
      mode: "mistakes",
      unitId: null,
      label: "错题本专项练习",
      words: shuffle(mistakeWords),
    });
  }

  function startFavoritesQuiz() {
    const favWords = Object.keys(store.favorites)
      .map((id) => wordMap.get(id))
      .filter(Boolean);
    if (!favWords.length) {
      showToast("收藏夹目前是空的");
      return;
    }
    startQuizSession({
      mode: "favorites",
      unitId: null,
      label: "收藏难词专项练习",
      words: shuffle(favWords),
    });
  }

  function startQuizSession({ mode, unitId, label, words }) {
    quizState = {
      mode,
      unitId,
      label,
      questions: words,
      index: 0,
      answered: false,
      correctCount: 0,
      wrongWords: [],
      currentOptions: [],
    };

    $("quiz-card").classList.remove("hidden");
    $("quiz-summary").classList.add("hidden");
    updateQuizSettingButtons();
    renderCurrentQuestion();
    switchView("quiz");
  }

  function updateQuizSettingButtons() {
    $("btn-rate-toggle").textContent = store.settings.rate < 1 ? "语速 0.75x" : "语速 1.0x";
    $("btn-rate-toggle").classList.toggle("active", store.settings.rate < 1);
    $("btn-autoplay-toggle").textContent = store.settings.autoPlay ? "自动朗读: 开" : "自动朗读: 关";
    $("btn-autoplay-toggle").classList.toggle("active", store.settings.autoPlay);
  }

  function buildOptions(target) {
    // 优先同单元内按假名长度接近度挑选 3 个干扰项（加入随机扰动避免每次相同）
    const sameUnitPool = allWords.filter(
      (w) => w.unitId === target.unitId && w.id !== target.id && w.kana !== target.kana
    );
    const otherPool = allWords.filter(
      (w) => w.unitId !== target.unitId && w.id !== target.id && w.kana !== target.kana
    );

    const scorePool = (pool) =>
      pool
        .map((w) => ({
          word: w,
          score: Math.abs(w.kana.length - target.kana.length) + Math.random() * 2.8,
        }))
        .sort((a, b) => a.score - b.score)
        .map((x) => x.word);

    const distractors = [];
    const usedKana = new Set([target.kana]);

    for (const candidate of [...scorePool(sameUnitPool), ...scorePool(otherPool)]) {
      if (distractors.length >= 3) break;
      if (!usedKana.has(candidate.kana)) {
        usedKana.add(candidate.kana);
        distractors.push(candidate);
      }
    }

    return shuffle([target, ...distractors]);
  }

  function renderCurrentQuestion() {
    const total = quizState.questions.length;
    const word = quizState.questions[quizState.index];
    quizState.answered = false;
    quizState.currentOptions = buildOptions(word);

    $("quiz-unit-label").textContent = quizState.label;
    $("quiz-progress-text").textContent = `${quizState.index + 1} / ${total}`;
    $("quiz-progress-bar").style.width = `${Math.round((quizState.index / total) * 100)}%`;

    $("quiz-cn").textContent = word.cn;
    const regionEl = $("quiz-region");
    if (word.region) {
      regionEl.textContent = word.region;
      regionEl.classList.remove("hidden");
    } else {
      regionEl.classList.add("hidden");
    }

    $("quiz-feedback").classList.add("hidden");

    const optWrap = $("quiz-options");
    optWrap.innerHTML = "";
    quizState.currentOptions.forEach((opt, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.dataset.idx = String(idx);
      btn.innerHTML = `
        <span class="option-index">${idx + 1}</span>
        <span class="option-kana">${escapeHtml(opt.kana)}</span>
      `;
      btn.addEventListener("click", () => handleSelectOption(idx));
      optWrap.appendChild(btn);
    });
  }

  function handleSelectOption(selectedIdx) {
    if (quizState.answered) return;
    quizState.answered = true;

    const target = quizState.questions[quizState.index];
    const chosen = quizState.currentOptions[selectedIdx];
    const isCorrect = chosen.id === target.id;

    // 样式反馈
    const buttons = $("quiz-options").querySelectorAll(".option-btn");
    buttons.forEach((btn, idx) => {
      btn.disabled = true;
      const opt = quizState.currentOptions[idx];
      if (opt.id === target.id) {
        btn.classList.add("correct");
      } else if (idx === selectedIdx && !isCorrect) {
        btn.classList.add("wrong");
      } else {
        btn.classList.add("dimmed");
      }
    });

    // 记录进度与错题本（答对后自动移出错题本）
    let removedFromMistakes = false;
    if (isCorrect) {
      quizState.correctCount += 1;
      store.mastered[target.id] = true;
      if (store.mistakes[target.id]) {
        delete store.mistakes[target.id];
        removedFromMistakes = true;
      }
    } else {
      quizState.wrongWords.push(target);
      delete store.mastered[target.id];
      const prev = store.mistakes[target.id] || { wrongCount: 0 };
      store.mistakes[target.id] = {
        wrongCount: prev.wrongCount + 1,
        lastWrongAt: Date.now(),
      };
    }
    saveStore();
    updateNavBadges();

    // 渲染解析卡
    const badge = $("feedback-badge");
    if (isCorrect) {
      badge.textContent = removedFromMistakes
        ? "✓ 回答正确 · 已移出错题本"
        : "✓ 回答正确";
    } else {
      badge.textContent = "✕ 选错了，已加入错题本";
    }
    badge.className = "feedback-badge " + (isCorrect ? "is-correct" : "is-wrong");

    $("fb-jp").textContent = target.jp;
    $("fb-accent").textContent = `声调 ${target.accent}`;
    $("fb-kana").textContent = target.kana;

    syncFavButton($("btn-fav-answer"), target.id, true);

    const isLast = quizState.index === quizState.questions.length - 1;
    $("btn-next-question").textContent = isLast ? "查看本轮结果 →" : "下一题 →";

    $("quiz-feedback").classList.remove("hidden");

    if (store.settings.autoPlay) {
      speakJapanese(target.kana);
    }
  }

  function goNextQuestion() {
    if (!quizState.answered) return;
    if (quizState.index < quizState.questions.length - 1) {
      quizState.index += 1;
      renderCurrentQuestion();
    } else {
      renderQuizSummary();
    }
  }

  function renderQuizSummary() {
    const total = quizState.questions.length;
    const correct = quizState.correctCount;
    const wrong = quizState.wrongWords.length;
    const pct = total ? Math.round((correct / total) * 100) : 0;

    $("quiz-progress-bar").style.width = "100%";
    $("quiz-card").classList.add("hidden");
    $("quiz-summary").classList.remove("hidden");

    $("summary-score-ring").textContent = `${pct}%`;
    $("sum-correct").textContent = correct;
    $("sum-wrong").textContent = wrong;
    $("sum-total").textContent = total;

    if (pct === 100) {
      $("summary-subtitle").textContent = "全部答对，这一组已经牢牢记住啦！";
    } else if (pct >= 80) {
      $("summary-subtitle").textContent = "掌握得很好，把剩下的几个错题再巩固一下就稳了。";
    } else {
      $("summary-subtitle").textContent = "多刷两遍很快就能记住，可以先回顾图解或专攻错题。";
    }

    const wrongSec = $("summary-wrong-section");
    const wrongList = $("summary-wrong-list");
    const retryWrongBtn = $("btn-retry-wrong");

    if (wrong > 0) {
      wrongSec.classList.remove("hidden");
      retryWrongBtn.classList.remove("hidden");
      wrongList.innerHTML = "";
      quizState.wrongWords.forEach((w) => {
        const row = document.createElement("div");
        row.className = "word-row-card";
        row.innerHTML = `
          <div class="word-row-info">
            <div class="word-row-jp">
              <span>${escapeHtml(w.jp)}</span>
              <span class="accent-pill">${escapeHtml(w.accent)}</span>
            </div>
            <div class="word-row-kana">${escapeHtml(w.kana)}</div>
            <div class="word-row-cn">${escapeHtml(w.cn)}${w.region ? `（${escapeHtml(w.region)}）` : ""}</div>
          </div>
          <div class="word-row-actions">
            <button class="icon-fav-btn" type="button"></button>
            <button class="icon-speak-btn" type="button" title="听发音">🔊</button>
          </div>
        `;
        const favBtn = row.querySelector(".icon-fav-btn");
        syncFavButton(favBtn, w.id, false);
        favBtn.addEventListener("click", () => {
          toggleFavorite(w.id);
          syncFavButton(favBtn, w.id, false);
        });
        row.querySelector(".icon-speak-btn").addEventListener("click", () => speakJapanese(w.kana));
        wrongList.appendChild(row);
      });
    } else {
      wrongSec.classList.add("hidden");
      retryWrongBtn.classList.add("hidden");
    }

    // 返回图解按钮在错题模式下改为返回目录
    $("btn-back-study").textContent = quizState.unitId ? "返回图解复习" : "返回目录";
  }

  // ==================== 视图 4：错题本 ====================
  function renderMistakes() {
    const entries = Object.entries(store.mistakes)
      .filter(([id]) => wordMap.has(id))
      .sort((a, b) => (b[1].lastWrongAt || 0) - (a[1].lastWrongAt || 0));

    const emptyEl = $("mistakes-empty");
    const listEl = $("mistakes-list");
    const practiceBtn = $("btn-practice-mistakes");

    if (!entries.length) {
      emptyEl.classList.remove("hidden");
      listEl.innerHTML = "";
      practiceBtn.classList.add("hidden");
    } else {
      emptyEl.classList.add("hidden");
      practiceBtn.classList.remove("hidden");
      listEl.innerHTML = "";

      entries.forEach(([id, meta]) => {
        const w = wordMap.get(id);
        const card = document.createElement("div");
        card.className = "mistake-card";
        card.innerHTML = `
          <div class="word-row-info">
            <div class="word-row-jp">
              <span>${escapeHtml(w.jp)}</span>
              <span class="accent-pill">${escapeHtml(w.accent)}</span>
            </div>
            <div class="word-row-kana">${escapeHtml(w.kana)}</div>
            <div class="word-row-cn">${escapeHtml(w.cn)}${w.region ? `（${escapeHtml(w.region)}）` : ""}</div>
            <div class="mistake-meta">
              <span class="pill-muted">${escapeHtml(w.unitCode)} ${escapeHtml(w.unitTitle)}</span>
              <span class="pill-pink">答错 ${meta.wrongCount} 次</span>
            </div>
          </div>
          <div class="mistake-actions">
            <button class="icon-fav-btn" type="button"></button>
            <button class="icon-speak-btn" type="button" title="听发音">🔊</button>
            <button class="icon-remove-btn" type="button" title="标记已掌握并移出">✓</button>
          </div>
        `;
        const favBtn = card.querySelector(".icon-fav-btn");
        syncFavButton(favBtn, id, false);
        favBtn.addEventListener("click", () => {
          toggleFavorite(id);
          syncFavButton(favBtn, id, false);
        });
        card.querySelector(".icon-speak-btn").addEventListener("click", () => speakJapanese(w.kana));
        card.querySelector(".icon-remove-btn").addEventListener("click", () => {
          delete store.mistakes[id];
          store.mastered[id] = true;
          saveStore();
          showToast(`已将「${w.cn}」移出错题本`);
          renderMistakes();
          updateNavBadges();
        });
        listEl.appendChild(card);
      });
    }

    switchView("mistakes");
  }

  // ==================== 视图 5：收藏夹 ====================
  function renderFavorites() {
    const entries = Object.entries(store.favorites)
      .filter(([id]) => wordMap.has(id))
      .sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0));

    const emptyEl = $("favorites-empty");
    const listEl = $("favorites-list");
    const practiceBtn = $("btn-practice-favorites");

    if (!entries.length) {
      emptyEl.classList.remove("hidden");
      listEl.innerHTML = "";
      practiceBtn.classList.add("hidden");
    } else {
      emptyEl.classList.add("hidden");
      practiceBtn.classList.remove("hidden");
      listEl.innerHTML = "";

      entries.forEach(([id]) => {
        const w = wordMap.get(id);
        const card = document.createElement("div");
        card.className = "mistake-card";
        card.innerHTML = `
          <div class="word-row-info">
            <div class="word-row-jp">
              <span>${escapeHtml(w.jp)}</span>
              <span class="accent-pill">${escapeHtml(w.accent)}</span>
            </div>
            <div class="word-row-kana">${escapeHtml(w.kana)}</div>
            <div class="word-row-cn">${escapeHtml(w.cn)}${w.region ? `（${escapeHtml(w.region)}）` : ""}</div>
            <div class="mistake-meta">
              <span class="pill-muted">${escapeHtml(w.unitCode)} ${escapeHtml(w.unitTitle)}</span>
              ${store.mistakes[id] ? `<span class="pill-pink">在错题本中</span>` : ""}
            </div>
          </div>
          <div class="mistake-actions">
            <button class="icon-speak-btn" type="button" title="听发音">🔊</button>
            <button class="icon-fav-btn is-fav" type="button" title="取消收藏">★</button>
          </div>
        `;
        card.querySelector(".icon-speak-btn").addEventListener("click", () => speakJapanese(w.kana));
        card.querySelector(".icon-fav-btn").addEventListener("click", () => {
          toggleFavorite(id);
          renderFavorites();
        });
        listEl.appendChild(card);
      });
    }

    switchView("favorites");
  }

  // ==================== 灯箱（图片缩放查看） ====================
  let lbZoom = 100;
  function openLightbox(src, caption) {
    lbZoom = 100;
    $("lightbox-img").src = src;
    $("lightbox-caption").textContent = caption;
    applyLightboxZoom();
    $("lightbox").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    $("lightbox").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function applyLightboxZoom() {
    $("lb-zoom-level").textContent = `${lbZoom}%`;
    const img = $("lightbox-img");
    if (lbZoom === 100) {
      img.style.width = "";
      img.style.maxWidth = "100%";
    } else {
      img.style.maxWidth = "none";
      img.style.width = `${lbZoom}%`;
    }
  }

  // ==================== 工具函数 ====================
  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==================== 离线缓存（PWA）与进度备份 ====================
  const isOfflineCapable =
    typeof window !== "undefined" &&
    "caches" in window &&
    location.protocol !== "file:";

  let offlineDownloading = false;

  function getAllOfflineAssets() {
    const core = [
      "./",
      "./index.html",
      "./style.css",
      "./app.js",
      "./manifest.json",
      "./data/cat01.js",
      "./data/cat02.js",
      "./data/cat03.js",
      "./data/cat04.js",
      "./data/vocab.js",
      "./icons/icon-180.png",
      "./icons/icon-512.png",
    ];
    const imgs = [];
    for (const cat of DATA.categories) {
      for (const u of cat.subUnits) {
        for (const img of u.images || []) {
          imgs.push(img.src);
        }
      }
    }
    return Array.from(new Set([...core, ...imgs]));
  }

  async function registerServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      try {
        await navigator.serviceWorker.register("./sw.js", { scope: "./" });
      } catch {
        // 忽略注册失败
      }
    }
  }

  async function refreshOfflineStatus() {
    const assets = getAllOfflineAssets();
    const total = assets.length;
    const dot = $("offline-dot");
    const pill = $("offline-status-pill");
    const label = $("offline-progress-label");
    const numEl = $("offline-progress-num");
    const bar = $("offline-progress-bar");
    const btn = $("btn-download-offline");

    if (!isOfflineCapable) {
      dot.classList.add("ready");
      pill.className = "pill-green";
      pill.textContent = "本地文件模式";
      label.textContent = "当前为本地直接打开，天然离线可用";
      numEl.textContent = `${total} / ${total}`;
      bar.style.width = "100%";
      btn.textContent = "已在本地运行（无需下载）";
      btn.disabled = true;
      return;
    }

    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      let cachedCount = 0;
      for (const url of assets) {
        const hit = await cache.match(url, { ignoreSearch: true });
        if (hit) cachedCount += 1;
      }
      const pct = total ? Math.round((cachedCount / total) * 100) : 0;
      numEl.textContent = `${cachedCount} / ${total} (${pct}%)`;
      bar.style.width = `${pct}%`;

      if (cachedCount >= total) {
        dot.classList.add("ready");
        pill.className = "pill-green";
        pill.textContent = "✅ 已离线就绪";
        label.textContent = "全部图解与词库已缓存至本机";
        btn.textContent = "重新校验 / 更新离线包";
      } else {
        dot.classList.remove("ready");
        pill.className = "pill-muted";
        pill.textContent = `未完整缓存 (${pct}%)`;
        label.textContent = "点击下方按钮下载完整离线包";
        btn.textContent = cachedCount > 0 ? "继续下载剩余离线资源" : "一键下载全部离线包（约 31MB）";
      }
    } catch {
      pill.textContent = "缓存检测不可用";
    }
  }

  async function downloadAllOfflineAssets() {
    if (!isOfflineCapable || offlineDownloading) return;
    offlineDownloading = true;
    const btn = $("btn-download-offline");
    const label = $("offline-progress-label");
    const numEl = $("offline-progress-num");
    const bar = $("offline-progress-bar");
    const pill = $("offline-status-pill");

    btn.disabled = true;
    btn.textContent = "正在下载离线包...";
    pill.className = "pill-muted";
    pill.textContent = "下载中...";

    const assets = getAllOfflineAssets();
    const total = assets.length;
    let done = 0;
    let failed = 0;

    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const concurrency = 6;
      let cursor = 0;

      const worker = async () => {
        while (cursor < total) {
          const url = assets[cursor++];
          try {
            const hit = await cache.match(url, { ignoreSearch: true });
            if (!hit) {
              const res = await fetch(url, { cache: "no-cache" });
              if (!res.ok) throw new Error("HTTP " + res.status);
              await cache.put(url, res);
            }
          } catch {
            // 重试一次
            try {
              const res2 = await fetch(url);
              if (res2.ok) await cache.put(url, res2);
              else failed += 1;
            } catch {
              failed += 1;
            }
          }
          done += 1;
          const pct = Math.round((done / total) * 100);
          label.textContent = `正在缓存离线资源...`;
          numEl.textContent = `${done} / ${total} (${pct}%)`;
          bar.style.width = `${pct}%`;
        }
      };

      await Promise.all(Array.from({ length: concurrency }, worker));

      if (failed === 0) {
        showToast("🎉 全部 152 个文件已缓存完成，现在可完全断网使用！");
      } else {
        showToast(`缓存完成，有 ${failed} 个文件失败，请再点一次补齐`);
      }
    } catch {
      showToast("离线下载出错，请检查网络后重试");
    } finally {
      offlineDownloading = false;
      btn.disabled = false;
      await refreshOfflineStatus();
    }
  }

  function buildBackupPayload() {
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      data: store,
    });
  }

  async function copyBackupCode() {
    const payload = buildBackupPayload();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(payload);
      } else {
        const ta = document.createElement("textarea");
        ta.value = payload;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast("已复制备份码，可粘贴到备忘录或微信收藏");
    } catch {
      $("backup-input").value = payload;
      $("backup-input").select();
      showToast("已填入下方文本框，请手动全选复制");
    }
  }

  function exportBackupFile() {
    const payload = buildBackupPayload();
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `jp-vocab-backup-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("备份文件已导出");
  }

  function restoreFromText(raw) {
    const text = (raw || "").trim();
    if (!text) {
      showToast("请先粘贴备份码或选择备份文件");
      return;
    }
    try {
      const parsed = JSON.parse(text);
      const incoming = parsed.data || parsed;
      if (!incoming || typeof incoming !== "object") {
        throw new Error("invalid");
      }
      store = {
        mastered: incoming.mastered && typeof incoming.mastered === "object" ? incoming.mastered : {},
        mistakes: incoming.mistakes && typeof incoming.mistakes === "object" ? incoming.mistakes : {},
        favorites: incoming.favorites && typeof incoming.favorites === "object" ? incoming.favorites : {},
        settings: {
          rate: incoming.settings?.rate || 1.0,
          autoPlay: incoming.settings?.autoPlay !== false,
        },
      };
      saveStore();
      updateNavBadges();
      if (currentView === "home") renderHome();
      else if (currentView === "category" && currentCategoryId) openCategory(currentCategoryId);
      else if (currentView === "mistakes") renderMistakes();
      else if (currentView === "favorites") renderFavorites();
      $("backup-input").value = "";
      showToast("✓ 学习进度、错题本与收藏已恢复！");
      closeToolsModal();
    } catch {
      showToast("备份内容格式不正确，请确认完整粘贴");
    }
  }

  function openToolsModal() {
    $("tools-modal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
    refreshOfflineStatus();
  }

  function closeToolsModal() {
    $("tools-modal").classList.add("hidden");
    document.body.style.overflow = "";
  }

  // ==================== 事件绑定 ====================
  $("btn-home").addEventListener("click", renderHome);
  $("btn-favorites-nav").addEventListener("click", renderFavorites);
  $("btn-mistakes-nav").addEventListener("click", renderMistakes);
  $("btn-tools-nav").addEventListener("click", openToolsModal);
  $("btn-tools-close").addEventListener("click", closeToolsModal);
  $("tools-modal").addEventListener("click", (e) => {
    if (e.target === $("tools-modal")) closeToolsModal();
  });
  $("btn-download-offline").addEventListener("click", downloadAllOfflineAssets);
  $("btn-copy-backup").addEventListener("click", copyBackupCode);
  $("btn-export-backup").addEventListener("click", exportBackupFile);
  $("btn-restore-backup").addEventListener("click", () => restoreFromText($("backup-input").value));
  $("backup-file-input").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => restoreFromText(String(reader.result || ""));
    reader.readAsText(file, "utf-8");
    e.target.value = "";
  });

  // 大单元页事件
  $("category-back").addEventListener("click", renderHome);

  // 学习页事件
  $("study-back").addEventListener("click", () => {
    const unit = unitMap.get(currentUnitId);
    if (unit && unit.catId) {
      openCategory(unit.catId);
    } else {
      renderHome();
    }
  });
  $("btn-go-quiz").addEventListener("click", () => currentUnitId && startUnitQuiz(currentUnitId));
  $("btn-go-quiz-bottom").addEventListener("click", () => currentUnitId && startUnitQuiz(currentUnitId));
  $("btn-dual-toggle").addEventListener("click", () => {
    studyDualMode = !studyDualMode;
    const unit = unitMap.get(currentUnitId);
    if (unit) renderStudyImages(unit);
  });
  $("btn-toggle-wordlist").addEventListener("click", () => {
    wordlistExpanded = !wordlistExpanded;
    updateWordlistDrawerUI();
  });

  // 练习页事件
  $("quiz-back").addEventListener("click", () => {
    if (quizState.unitId) {
      openStudy(quizState.unitId);
    } else if (quizState.mode === "favorites") {
      renderFavorites();
    } else {
      renderMistakes();
    }
  });
  $("btn-rate-toggle").addEventListener("click", () => {
    store.settings.rate = store.settings.rate < 1 ? 1.0 : 0.75;
    saveStore();
    updateQuizSettingButtons();
    showToast(`朗读语速已切换为 ${store.settings.rate}x`);
  });
  $("btn-autoplay-toggle").addEventListener("click", () => {
    store.settings.autoPlay = !store.settings.autoPlay;
    saveStore();
    updateQuizSettingButtons();
  });
  $("btn-speak-answer").addEventListener("click", () => {
    const word = quizState.questions[quizState.index];
    if (word) speakJapanese(word.kana);
  });
  $("btn-fav-answer").addEventListener("click", () => {
    const word = quizState.questions[quizState.index];
    if (!word) return;
    toggleFavorite(word.id);
    syncFavButton($("btn-fav-answer"), word.id, true);
  });
  $("btn-next-question").addEventListener("click", goNextQuestion);

  // 结算页事件
  $("btn-retry-wrong").addEventListener("click", () => {
    if (!quizState.wrongWords.length) return;
    startQuizSession({
      mode: "retry-wrong",
      unitId: quizState.unitId,
      label: `${quizState.label} · 错题重练`,
      words: shuffle(quizState.wrongWords),
    });
  });
  $("btn-retry-all").addEventListener("click", () => {
    if (quizState.unitId) {
      startUnitQuiz(quizState.unitId);
    } else if (quizState.mode === "favorites") {
      startFavoritesQuiz();
    } else {
      startMistakesQuiz();
    }
  });
  $("btn-back-study").addEventListener("click", () => {
    if (quizState.unitId) {
      openStudy(quizState.unitId);
    } else {
      renderHome();
    }
  });

  // 错题本事件
  $("mistakes-back").addEventListener("click", renderHome);
  $("btn-empty-home").addEventListener("click", renderHome);
  $("btn-practice-mistakes").addEventListener("click", startMistakesQuiz);

  // 收藏夹事件
  $("favorites-back").addEventListener("click", renderHome);
  $("btn-fav-empty-home").addEventListener("click", renderHome);
  $("btn-practice-favorites").addEventListener("click", startFavoritesQuiz);

  // 灯箱事件
  $("lb-close").addEventListener("click", closeLightbox);
  $("lb-zoom-in").addEventListener("click", () => {
    lbZoom = Math.min(260, lbZoom + 40);
    applyLightboxZoom();
  });
  $("lb-zoom-out").addEventListener("click", () => {
    lbZoom = Math.max(100, lbZoom - 40);
    applyLightboxZoom();
  });
  $("lightbox-stage").addEventListener("click", (e) => {
    if (e.target === $("lightbox-stage")) closeLightbox();
  });

  // 键盘快捷键
  document.addEventListener("keydown", (e) => {
    if (!$("tools-modal").classList.contains("hidden")) {
      if (e.key === "Escape") closeToolsModal();
      return;
    }

    if (!$("lightbox").classList.contains("hidden")) {
      if (e.key === "Escape") closeLightbox();
      if (e.key === "+" || e.key === "=") {
        lbZoom = Math.min(260, lbZoom + 40);
        applyLightboxZoom();
      }
      if (e.key === "-") {
        lbZoom = Math.max(100, lbZoom - 40);
        applyLightboxZoom();
      }
      return;
    }

    if (currentView !== "quiz") return;
    if (!$("quiz-summary").classList.contains("hidden")) return;

    if (!quizState.answered && ["1", "2", "3", "4"].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < quizState.currentOptions.length) {
        handleSelectOption(idx);
      }
    } else if (quizState.answered && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      goNextQuestion();
    } else if (quizState.answered && (e.key === "r" || e.key === "R")) {
      const word = quizState.questions[quizState.index];
      if (word) speakJapanese(word.kana);
    } else if (quizState.answered && (e.key === "f" || e.key === "F")) {
      const word = quizState.questions[quizState.index];
      if (word) {
        toggleFavorite(word.id);
        syncFavButton($("btn-fav-answer"), word.id, true);
      }
    }
  });

  // 初始化
  registerServiceWorker();
  refreshOfflineStatus();
  renderHome();
})();
