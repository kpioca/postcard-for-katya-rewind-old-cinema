/* ============================================================
   СЕАНС ДЛЯ КАТЮШИ — сценарий показа
   Один аудиомастер ведёт всю открытку: главы, реплики, титры.
   ============================================================ */

(() => {
  "use strict";

  const data = window.SEANCE;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const gate = $("#gate");
  const stage = $("#stage");
  const scenesRoot = $("#scenes");
  const audio = $("#audio");
  const gateError = $("#gateError");
  const btnStart = $("#btnStart");
  const btnReadFirst = $("#btnReadFirst");
  const btnPause = $("#btnPause");
  const btnBack = $("#btnBack");
  const btnReader = $("#btnReader");
  const btnReader2 = $("#btnReader2");
  const btnReplay = $("#btnReplay");
  const pauseVeil = $("#pauseVeil");
  const btnResume = $("#btnResume");
  const reader = $("#reader");
  const btnReaderClose = $("#btnReaderClose");
  const btnReaderListen = $("#btnReaderListen");
  const barLabel = $("#barLabel");
  const barTotal = $("#barTotal");
  const barTitle = $("#barTitle");
  const railFill = $("#railFill");
  const railTicks = $("#railTicks");
  const timecode = $("#timecode");
  const liveStatus = $("#liveStatus");

  if (!data || !Array.isArray(data.scenes) || !audio || !stage || !gate) {
    if (gateError) {
      gateError.hidden = false;
      gateError.textContent = "Не получилось загрузить сценарий сеанса. Обнови страницу, пожалуйста.";
    }
    return;
  }

  const DURATION = Number(data.duration) || 192.05;
  const SCENES = data.scenes;
  const LAST = SCENES.length - 1;
  const INTERLUDE_INDEX = SCENES.findIndex((scene) => scene.kind === "interlude");
  const sceneEls = SCENES.map((scene) => document.getElementById(scene.id));

  let hasStarted = false;
  let stageVisible = false;
  let starting = false;
  let currentScene = -1;
  let currentBeatKey = "";
  let captionGroups = [];
  let rafId = 0;
  let readerOpen = false;
  let readerSource = "gate";
  let lastReaderTrigger = null;
  let readerHideTimer = 0;
  let pausedByReader = false;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------- утилиты ---------- */

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function announce(text) {
    if (!liveStatus) return;
    liveStatus.textContent = "";
    window.setTimeout(() => { liveStatus.textContent = text; }, 40);
  }

  function seededGenerator(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  /* ---------- сборка реплик по данным мастер-аудио ---------- */

  function buildCaptions() {
    $$("[data-captions]").forEach((group) => {
      const voice = Number(group.dataset.captions);
      const scene = SCENES.find((item) => Number(item.voice) === voice);
      const beats = scene && Array.isArray(scene.beats) ? scene.beats : [];
      group.replaceChildren();
      beats.forEach((beat) => {
        const line = document.createElement("p");
        line.className = "beat";
        line.textContent = beat.text;
        line.setAttribute("aria-hidden", "true");
        group.appendChild(line);
      });
    });
    captionGroups = $$("[data-captions]").map((group) => {
      const voice = Number(group.dataset.captions);
      return {
        voice,
        sceneIndex: SCENES.findIndex((item) => Number(item.voice) === voice),
        beats: $$(".beat", group),
        group,
      };
    });
  }

  function clearCaptions() {
    captionGroups.forEach((entry) => {
      entry.beats.forEach((beat) => {
        beat.classList.remove("is-active");
        beat.setAttribute("aria-hidden", "true");
      });
    });
    currentBeatKey = "";
  }

  function updateBeatForScene(sceneIndex, time) {
    const entry = captionGroups.find((item) => item.sceneIndex === sceneIndex);
    if (!entry) return;
    const scene = SCENES[sceneIndex];
    const beats = Array.isArray(scene.beats) ? scene.beats : [];
    let active = -1;
    for (let i = 0; i < beats.length; i += 1) {
      if (time + 0.04 >= beats[i].t) active = i;
      else break;
    }
    const key = `${sceneIndex}:${active}`;
    if (key === currentBeatKey) return;
    currentBeatKey = key;
    entry.beats.forEach((beat, index) => {
      const on = index === active;
      beat.classList.toggle("is-active", on);
      beat.setAttribute("aria-hidden", on ? "false" : "true");
    });
  }

  /* ---------- шкала и главы ---------- */

  function buildRail() {
    if (!railTicks) return;
    railTicks.replaceChildren();
    SCENES.forEach((scene, index) => {
      const tick = document.createElement("span");
      tick.className = "rail__tick";
      tick.style.left = `${clamp((Number(scene.start) / DURATION) * 100, 0, 100)}%`;
      tick.dataset.scene = String(index);
      railTicks.appendChild(tick);
    });
  }

  function sceneIndexAt(time) {
    let index = 0;
    for (let i = 0; i < SCENES.length; i += 1) {
      if (time >= Number(SCENES[i].start) - 0.02) index = i;
      else break;
    }
    return index;
  }

  function setScene(index, time) {
    if (index === currentScene) return;
    const previous = currentScene;
    currentScene = index;

    sceneEls.forEach((element, i) => {
      if (!element) return;
      element.classList.toggle("is-active", i === index);
      if (i !== index) element.classList.remove("is-credits");
    });

    if (previous >= 0 && sceneEls[previous]) { /* старая сцена остаётся в DOM для плавного ухода */ }
    clearCaptions();

    const scene = SCENES[index];
    if (barLabel) barLabel.textContent = scene.kind === "interlude" ? "✦" : scene.label;
    if (barTotal) barTotal.textContent = scene.kind === "interlude" ? "" : "/ 10";
    if (barTitle) barTitle.textContent = scene.title;
    document.title = `${scene.kind === "interlude" ? "Антракт" : scene.label} · ${scene.title} — Сеанс для Катюши`;
    announce(scene.kind === "interlude" ? "Антракт. Наши миры." : `Глава ${scene.label} из 10. ${scene.title}.`);

    const el = sceneEls[index];
    if (el && index === LAST && time >= Number(scene.creditsAt || Infinity)) el.classList.add("is-credits");
    if (btnBack) btnBack.disabled = index <= 0;
    updateBeatForScene(index, time);
    updateRail(index);
  }

  function updateRail(index) {
    if (railTicks) {
      $$(".rail__tick", railTicks).forEach((tick, i) => {
        tick.classList.toggle("is-passed", i < index);
        tick.classList.toggle("is-current", i === index);
      });
    }
  }

  function renderTime() {
    const time = clamp(Number(audio.currentTime) || 0, 0, DURATION);
    const index = sceneIndexAt(time);
    if (index !== currentScene) setScene(index, time);
    updateBeatForScene(index, time);

    const scene = SCENES[index];
    if (index === LAST && sceneEls[LAST]) {
      const creditsAt = Number(scene.creditsAt || 166.85);
      sceneEls[LAST].classList.toggle("is-credits", time >= creditsAt || audio.ended);
    }

    if (railFill) railFill.style.width = `${clamp((time / DURATION) * 100, 0, 100)}%`;
    if (timecode) timecode.textContent = `${formatTime(time)} / ${formatTime(DURATION)}`;
  }

  /* ---------- пауза и плавный ход ---------- */

  function syncPauseUI() {
    const paused = stageVisible && hasStarted && !audio.ended && audio.paused;
    const showVeil = paused && !readerOpen;
    if (pauseVeil) pauseVeil.hidden = !showVeil;

    if (btnPause) {
      const pausedForUser = paused && !pausedByReader;
      btnPause.disabled = !hasStarted || audio.ended;
      btnPause.setAttribute("aria-label", pausedForUser ? "Продолжить показ" : "Пауза");
      const use = $("use", btnPause);
      if (use) use.setAttribute("href", pausedForUser ? "#i-play" : "#i-pause");
      const label = $(".pill-btn__label", btnPause);
      if (label) label.textContent = pausedForUser ? "Продолжить" : "Пауза";
    }
  }

  function loop() {
    rafId = 0;
    if (!stageVisible || audio.paused || audio.ended || readerOpen) return;
    renderTime();
    rafId = window.requestAnimationFrame(loop);
  }

  function startLoop() {
    if (!rafId) rafId = window.requestAnimationFrame(loop);
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  async function playAudio() {
    try {
      await audio.play();
      return true;
    } catch (error) {
      return false;
    }
  }

  function showGateError(message) {
    if (!gateError) return;
    gateError.textContent = message;
    gateError.hidden = false;
  }

  /* ---------- вход в сеанс ---------- */

  function enterStage() {
    stageVisible = true;
    gate.hidden = true;
    stage.hidden = false;
    document.body.classList.remove("mode-gate");
    document.body.classList.add("mode-stage");
    hasStarted = true;
    syncPauseUI();
    startLoop();
  }

  async function startSession(startAt = 0) {
    if (starting) return;
    starting = true;
    if (gateError) gateError.hidden = true;
    if (btnStart) btnStart.disabled = true;

    // Пауза могла быть поставлена из-за открытого ридера — сбрасываем её.
    readerOpen = false;
    pausedByReader = false;
    if (reader) {
      reader.classList.remove("is-open");
      reader.hidden = true;
    }
    document.body.classList.remove("reader-open");

    try {
      audio.pause();
      audio.currentTime = clamp(Number(startAt) || 0, 0, Math.max(0, DURATION - 0.1));
    } catch (error) { /* аудио ещё не готово — play() начнёт с нуля */ }

    const played = await playAudio();
    if (!played) {
      starting = false;
      if (btnStart) btnStart.disabled = false;
      gate.hidden = false;
      stage.hidden = true;
      stageVisible = false;
      hasStarted = false;
      document.body.classList.add("mode-gate");
      document.body.classList.remove("mode-stage");
      showGateError("Не получилось включить звук. Нажми «Начать сеанс» ещё раз или проверь, что вкладка не в беззвучном режиме.");
      if (btnStart) btnStart.focus();
      return;
    }

    starting = false;
    currentScene = -1;
    currentBeatKey = "";
    enterStage();
    renderTime();
    if (btnPause) btnPause.focus({ preventScroll: true });
  }

  /* ---------- пауза / продолжить ---------- */

  async function pauseShow() {
    if (!stageVisible || !hasStarted || audio.paused || audio.ended || readerOpen) return;
    audio.pause();
    syncPauseUI();
    if (btnResume && !pauseVeil.hidden) btnResume.focus({ preventScroll: true });
  }

  async function resumeShow(fromButton = false) {
    if (!stageVisible || !hasStarted || !audio.paused) return;
    const played = await playAudio();
    if (!played) {
      if (gateError) showGateError("Звук не запустился. Нажми «Продолжить» ещё раз.");
      return;
    }
    syncPauseUI();
    if (fromButton && btnPause) btnPause.focus({ preventScroll: true });
  }

  function togglePause() {
    if (audio.paused) resumeShow(true);
    else pauseShow();
  }

  function seekScene(index, shouldPlay) {
    if (index < 0 || index > LAST) return;
    audio.currentTime = Number(SCENES[index].start) || 0;
    if (shouldPlay && audio.paused) playAudio().then(success => { if (!success) announce("Не удалось возобновить сеанс."); });
    renderTime();
  }

  function goBack() {
    if (currentScene <= 0) return;
    if (!pauseVeil.hidden) return;
    const wasEnded = audio.ended;
    seekScene(currentScene - 1, wasEnded);
  }

  function goNext() {
    if (currentScene >= LAST) return;
    if (!pauseVeil.hidden) return;
    const wasEnded = audio.ended;
    seekScene(currentScene + 1, wasEnded);
  }

  /* ---------- ридер ---------- */

  function updateReaderAction() {
    if (!btnReaderListen) return;
    const isFromStage = readerSource === "stage";
    const use = $("use", btnReaderListen);
    if (use) use.setAttribute("href", isFromStage ? "#i-left" : "#i-play");
    const label = $("span", btnReaderListen);
    if (label) label.textContent = isFromStage ? "Вернуться к сеансу" : "Начать сеанс со звуком";
  }

  function openReader() {
    if (readerOpen || !reader) return;
    readerSource = stageVisible ? "stage" : "gate";
    lastReaderTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pausedByReader = false;
    if (readerSource === "stage" && !audio.paused && !audio.ended) {
      pausedByReader = true;
      audio.pause();
    }
    readerOpen = true;
    window.clearTimeout(readerHideTimer);
    reader.hidden = false;
    reader.scrollTop = 0;
    document.body.classList.add("reader-open");
    syncPauseUI();
    updateReaderAction();
    window.requestAnimationFrame(() => {
      reader.classList.add("is-open");
      if (btnReaderClose) btnReaderClose.focus({ preventScroll: true });
    });
  }

  function finishReaderClose(resumeAfter) {
    readerOpen = false;
    reader.classList.remove("is-open");
    readerHideTimer = window.setTimeout(() => {
      if (!readerOpen) reader.hidden = true;
    }, 300);
    document.body.classList.remove("reader-open");
    updateReaderAction();

    if (resumeAfter && pausedByReader) {
      pausedByReader = false;
      playAudio().then(success => {
        syncPauseUI();
        if (!success) announce("Звук не запустился. Нажми «Продолжить» на экране паузы.");
      });
    } else {
      pausedByReader = false;
      syncPauseUI();
    }

    if (lastReaderTrigger && document.contains(lastReaderTrigger) && lastReaderTrigger.getClientRects().length > 0) {
      try { lastReaderTrigger.focus({ preventScroll: true }); } catch (error) { /* не критично */ }
    }
    lastReaderTrigger = null;
  }

  function closeReader(options = {}) {
    if (!readerOpen) return;
    const resumeAfter = options.resume === true;
    finishReaderClose(resumeAfter);
  }

  function readerAction() {
    if (readerSource === "gate") {
      closeReader({ resume: false });
      // Закрываем ридер немедленно, чтобы не было двойного фокуса при старте.
      if (reader) {
        window.clearTimeout(readerHideTimer);
        reader.hidden = true;
        readerOpen = false;
        reader.classList.remove("is-open");
        document.body.classList.remove("reader-open");
      }
      startSession(0);
    } else {
      closeReader({ resume: true });
    }
  }

  /* ---------- параллакс ---------- */

  const parallaxSets = $$("[data-parallax]").map((element) => ({
    element,
    soft: element.hasAttribute("data-parallax-soft"),
    layers: $$(".parallax__layer", element).map((layer) => ({
      layer,
      depth: Number(layer.dataset.depth) || 0,
    })),
    lamp: $(".parallax__lamp", element),
  }));

  // Плавное сглаживание положения курсора. Нормализованные координаты -1…1.
  const parallax = {
    targetX: 0, targetY: 0,
    x: 0, y: 0,
    frame: 0,
    idleTimer: 0,
    enabled: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };

  function applyParallax(x, y) {
    const strength = window.innerWidth <= 900 ? 7 : 21;
    parallaxSets.forEach((set) => {
      const sceneEl = set.element.closest(".scene");
      if (!sceneEl || !sceneEl.classList.contains("is-active")) return;
      const scale = set.soft ? 0.5 : 1;
      set.layers.forEach(({ layer, depth }) => {
        const dx = (-x * strength * depth * scale).toFixed(2);
        const dy = (-y * strength * depth * 0.55 * scale).toFixed(2);
        layer.style.setProperty("--px", `${dx}px`);
        layer.style.setProperty("--py", `${dy}px`);
      });
      if (set.lamp) {
        set.lamp.style.setProperty("--lamp-x", `${(-x * strength * 0.72).toFixed(2)}px`);
        set.lamp.style.setProperty("--lamp-y", `${(-y * strength * 0.45).toFixed(2)}px`);
      }
    });
  }

  function parallaxTick() {
    parallax.frame = 0;
    const ease = 0.085;
    parallax.x += (parallax.targetX - parallax.x) * ease;
    parallax.y += (parallax.targetY - parallax.y) * ease;
    applyParallax(parallax.x, parallax.y);
    if (Math.abs(parallax.targetX - parallax.x) + Math.abs(parallax.targetY - parallax.y) > 0.0025) {
      parallax.frame = window.requestAnimationFrame(parallaxTick);
    }
  }

  function requestParallax() {
    if (!parallax.enabled) return;
    if (!parallax.frame) parallax.frame = window.requestAnimationFrame(parallaxTick);
  }

  function setParallaxTarget(x, y) {
    if (!parallax.enabled || readerOpen) return;
    parallax.targetX = clamp(x, -1, 1);
    parallax.targetY = clamp(y, -1, 1);
    requestParallax();
  }

  function initParallax() {
    if (!parallax.enabled) return;
    window.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      if (!stageVisible || readerOpen) return;
      setParallaxTarget((event.clientX / window.innerWidth - 0.5) * 2, (event.clientY / window.innerHeight - 0.5) * 2);
    }, { passive: true });

    document.documentElement.addEventListener("mouseleave", () => {
      if (stageVisible && !readerOpen) setParallaxTarget(0, 0);
    });

    window.addEventListener("blur", () => {
      if (!readerOpen) setParallaxTarget(0, 0);
    });

    window.addEventListener("resize", () => {
      if (!parallax.frame) applyParallax(parallax.x, parallax.y);
    }, { passive: true });
  }

  /* ---------- снег, звёзды ---------- */

  function buildSnow() {
    if (reduceMotion.matches) return;
    $$("[data-snow]").forEach((container, setIndex) => {
      const count = Number(container.dataset.snow) || 18;
      const rand = seededGenerator(7919 + setIndex * 131);
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < count; i += 1) {
        const flake = document.createElement("i");
        const depth = rand(); // ближние хлопья крупнее и быстрее
        const size = 1.4 + depth * depth * 4.2;
        const left = rand() * 100;
        const duration = 22 - depth * 10 + rand() * 5;
        const delay = -rand() * duration;
        const opacity = 0.28 + rand() * 0.5;
        const drift = (rand() * 2 - 1) * (20 + depth * 44);
        flake.style.setProperty("--x", `${left.toFixed(1)}%`);
        flake.style.setProperty("--s", `${size.toFixed(2)}px`);
        flake.style.setProperty("--t", `${duration.toFixed(2)}s`);
        flake.style.setProperty("--d", `${delay.toFixed(2)}s`);
        flake.style.setProperty("--o", opacity.toFixed(2));
        flake.style.setProperty("--w", `${drift.toFixed(0)}px`);
        flake.style.setProperty("--b", depth > 0.8 ? `${(depth * 1.6).toFixed(1)}px` : "0px");
        fragment.appendChild(flake);
      }
      container.appendChild(fragment);
    });
  }

  function buildStars() {
    if (reduceMotion.matches) return;
    $$("[data-stars]").forEach((container) => {
      const count = Number(container.dataset.stars) || 30;
      const rand = seededGenerator(2027);
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < count; i += 1) {
        const star = document.createElement("i");
        const size = 1 + rand() * 1.8;
        star.style.setProperty("--x", `${(rand() * 100).toFixed(1)}%`);
        star.style.setProperty("--y", `${(rand() * 88).toFixed(1)}%`);
        star.style.setProperty("--s", `${size.toFixed(2)}px`);
        star.style.setProperty("--t", `${(3.2 + rand() * 4.5).toFixed(2)}s`);
        star.style.setProperty("--d", `${(-rand() * 6).toFixed(2)}s`);
        star.style.setProperty("--o", (0.35 + rand() * 0.5).toFixed(2));
        fragment.appendChild(star);
      }
      container.appendChild(fragment);
    });
  }

  // Заранее декодируем кадры скрытых сцен: тогда при смене главы фотографии
  // появляются сразу, без пустых рамок и мигания.
  function primeImages() {
    $$("img").forEach((img) => {
      if (typeof img.decode === "function") img.decode().catch(() => {});
    });
  }

  /* ---------- события ---------- */

  function bindEvents() {
    btnStart?.addEventListener("click", () => startSession(0));
    btnReadFirst?.addEventListener("click", () => openReader());
    btnReader?.addEventListener("click", () => openReader());
    btnReader2?.addEventListener("click", () => openReader());
    btnReaderClose?.addEventListener("click", () => closeReader({ resume: true }));
    btnReaderListen?.addEventListener("click", readerAction);

    btnPause?.addEventListener("click", togglePause);
    btnResume?.addEventListener("click", () => resumeShow(true));
    btnReplay?.addEventListener("click", async () => {
      if (!stageVisible) {
        const played = await playAudio();
        if (played) enterStage();
        return;
      }
      audio.currentTime = 0;
      currentScene = -1;
      currentBeatKey = "";
      pausedByReader = false;
      const played = await playAudio();
      if (played) {
        renderTime();
        if (btnPause) btnPause.focus({ preventScroll: true });
      } else {
        announce("Не получилось начать показ заново. Попробуй ещё раз.");
      }
    });

    btnBack?.addEventListener("click", goBack);

    audio.addEventListener("play", () => {
      syncPauseUI();
      startLoop();
    });
    audio.addEventListener("playing", () => {
      syncPauseUI();
      startLoop();
    });
    audio.addEventListener("pause", () => {
      stopLoop();
      renderTime();
      syncPauseUI();
    });
    audio.addEventListener("timeupdate", renderTime);
    audio.addEventListener("seeked", renderTime);
    audio.addEventListener("ended", () => {
      stopLoop();
      if (sceneEls[LAST]) sceneEls[LAST].classList.add("is-credits");
      renderTime();
      syncPauseUI();
      announce("Сеанс завершён. Спасибо, что досмотрела.");
    });
    audio.addEventListener("error", () => {
      if (!stageVisible) showGateError("Не получилось загрузить музыкальную дорожку. Обнови страницу, пожалуйста.");
    });

    document.addEventListener("keydown", (event) => {
      if (readerOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeReader({ resume: true });
          return;
        }
        if (event.key !== "Tab") return;
        const focusable = $$('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', reader)
          .filter((el) => el.getClientRects().length > 0);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === btnReaderClose || !reader.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || !reader.contains(active))) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (!stageVisible) return;
      const target = event.target;
      const isControl = target instanceof Element && target.closest("button, a, input, textarea, select, [contenteditable='true']");
      const isTextEntry = target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']");
      if (event.key === " " || event.code === "Space") {
        if (isControl) return;
        event.preventDefault();
        togglePause();
      } else if (event.key === "ArrowLeft") {
        if (isTextEntry || !pauseVeil.hidden) return;
        event.preventDefault();
        goBack();
      } else if (event.key === "ArrowRight") {
        if (isTextEntry || !pauseVeil.hidden) return;
        event.preventDefault();
        goNext();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopLoop();
      } else if (stageVisible && !audio.paused && !audio.ended && !readerOpen) {
        renderTime();
        startLoop();
      }
    });

    if (reader) {
      reader.addEventListener("pointerdown", (event) => {
        if (event.target === reader) {
          // Клик по тёмному полю вокруг текста не считаем ошибкой: просто не закрываем,
          // чтобы случайное касание не выбивало из чтения.
        }
      });
    }
  }

  /* ---------- запуск ---------- */

  function init() {
    buildCaptions();
    buildRail();
    buildSnow();
    buildStars();
    primeImages();
    initParallax();
    bindEvents();
    syncPauseUI();
    if (btnBack) btnBack.disabled = true;
    // Подготавливаем первую главу, пока билет ещё на столе.
    setScene(0, 0);
    renderTime();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
