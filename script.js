(() => {
  "use strict";

  const MODES = {
    pomodoro: { label: "Time to focus!", bg: "#ba4949", btn: "#ba4949" },
    short: { label: "Take a short break!", bg: "#38858a", btn: "#38858a" },
    long: { label: "Take a long break!", bg: "#397097", btn: "#397097" },
  };

  const DEFAULTS = {
    pomodoro: 25,
    short: 5,
    long: 15,
    interval: 4,
    autoBreak: false,
    autoPomodoro: false,
    sound: "beep",
  };

  const STORE_KEY = "pomofocus.clone.v1";

  const state = {
    mode: "pomodoro",
    settings: { ...DEFAULTS },
    remaining: DEFAULTS.pomodoro * 60,
    running: false,
    completedPomodoros: 0,
    cycleCount: 0,
    tasks: [],
    selectedTaskId: null,
    timerId: null,
    endAt: 0,
  };

  // DOM
  const body = document.body;
  const timeEl = document.getElementById("time");
  const statusEl = document.getElementById("status");
  const startBtn = document.getElementById("startBtn");
  const resetBtn = document.getElementById("resetBtn");
  const ringProgress = document.getElementById("ringProgress");
  const modesEl = document.getElementById("modes");
  const sessionCountEl = document.getElementById("sessionCount");

  const taskToggle = document.getElementById("taskToggle");
  const taskPanel = document.getElementById("taskPanel");
  const taskClose = document.getElementById("taskClose");
  const taskForm = document.getElementById("taskForm");
  const taskInput = document.getElementById("taskInput");
  const taskList = document.getElementById("taskList");
  const estTotal = document.getElementById("estTotal");
  const clearDone = document.getElementById("clearDone");

  const settingsBtn = document.getElementById("settingsBtn");
  const settingsModal = document.getElementById("settingsModal");
  const closeSettings = document.getElementById("closeSettings");
  const saveSettings = document.getElementById("saveSettings");
  const resetSettings = document.getElementById("resetSettings");
  const setPomodoro = document.getElementById("setPomodoro");
  const setShort = document.getElementById("setShort");
  const setLong = document.getElementById("setLong");
  const intervalInput = document.getElementById("setInterval");
  const autoBreak = document.getElementById("autoBreak");
  const autoPomodoro = document.getElementById("autoPomodoro");
  const soundSelect = document.getElementById("soundSelect");

  const RING_CIRC = 2 * Math.PI * 110;
  ringProgress.style.strokeDasharray = String(RING_CIRC);
  ringProgress.style.strokeDashoffset = "0";

  // ---- Persistence ----
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.settings) state.settings = { ...DEFAULTS, ...data.settings };
      if (Array.isArray(data.tasks)) state.tasks = data.tasks;
      if (typeof data.completedPomodoros === "number") state.completedPomodoros = data.completedPomodoros;
      if (typeof data.selectedTaskId === "string") state.selectedTaskId = data.selectedTaskId;
    } catch (e) {
      // ignore corrupt storage
    }
  }

  function save() {
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({
          settings: state.settings,
          tasks: state.tasks,
          completedPomodoros: state.completedPomodoros,
          selectedTaskId: state.selectedTaskId,
        })
      );
    } catch (e) {
      // ignore
    }
  }

  // ---- Timer logic ----
  function modeDuration(mode) {
    const m = state.settings[mode];
    return Math.max(1, Number(m) || DEFAULTS[mode]) * 60;
  }

  function applyMode(mode, { keepRunning = false } = {}) {
    state.mode = mode;
    state.remaining = modeDuration(mode);
    if (!keepRunning) stopTimer(false);
    paint();
  }

  function paint() {
    const m = MODES[state.mode];
    body.dataset.mode = state.mode;
    body.style.setProperty("--bg", m.bg);
    body.style.setProperty("--btn-text", m.btn);
    body.style.setProperty("--accent", m.btn);

    statusEl.textContent = m.label;

    const minutes = Math.floor(state.remaining / 60);
    const seconds = state.remaining % 60;
    const text = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    timeEl.textContent = text;
    document.title = state.running ? `${text} · ${state.mode === "pomodoro" ? "Focus" : "Break"}` : "Pomofocus";

    const total = modeDuration(state.mode);
    const fraction = total > 0 ? state.remaining / total : 0;
    ringProgress.style.strokeDashoffset = String(RING_CIRC * (1 - fraction));

    startBtn.textContent = state.running ? "Pause" : "Start";

    // active mode button
    [...modesEl.querySelectorAll(".mode-btn")].forEach((b) => {
      b.classList.toggle("is-active", b.dataset.mode === state.mode);
    });

    sessionCountEl.textContent = `#${state.completedPomodoros + 1} · ${state.completedPomodoros}/${state.settings.interval} pomodoros today`;
  }

  function tick() {
    const now = Date.now();
    state.remaining = Math.max(0, Math.round((state.endAt - now) / 1000));
    if (state.remaining <= 0) {
      complete();
      return;
    }
    paint();
  }

  function startTimer() {
    if (state.running) {
      stopTimer(false);
      return;
    }
    state.running = true;
    state.endAt = Date.now() + state.remaining * 1000;
    state.timerId = setInterval(tick, 250);
    paint();
  }

  function stopTimer(resetEnd) {
    state.running = false;
    if (state.timerId) clearInterval(state.timerId);
    state.timerId = null;
    if (resetEnd) state.endAt = 0;
    paint();
  }

  function resetTimer() {
    stopTimer(true);
    state.remaining = modeDuration(state.mode);
    paint();
  }

  function complete() {
    stopTimer(true);
    playAlarm();

    if (state.mode === "pomodoro") {
      state.completedPomodoros += 1;
      state.cycleCount += 1;
      // credit selected task
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      if (task) {
        task.doneCount = (task.doneCount || 0) + 1;
        if (task.est && task.doneCount >= task.est) task.done = true;
        save();
        renderTasks();
      }
      const nextMode = state.cycleCount % Number(state.settings.interval) === 0 ? "long" : "short";
      applyMode(nextMode);
      if (state.settings.autoBreak) startTimer();
    } else {
      applyMode("pomodoro");
      if (state.settings.autoPomodoro) startTimer();
    }
    save();
    paint();
  }

  // ---- Sound ----
  let audioCtx = null;
  function playAlarm() {
    if (state.settings.sound === "none") return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;
      [0, 0.18, 0.36].forEach((offset) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.3, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.15);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.16);
      });
    } catch (e) {
      // ignore audio errors
    }
  }

  // ---- Tasks ----
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function addTask(title) {
    state.tasks.push({
      id: uid(),
      title: title.trim(),
      est: 1,
      doneCount: 0,
      done: false,
    });
    save();
    renderTasks();
  }

  function cycleEst(id) {
    const t = state.tasks.find((t) => t.id === id);
    if (!t) return;
    t.est = t.est >= 12 ? 1 : (t.est || 1) + 1;
    save();
    renderTasks();
  }

  function toggleDone(id) {
    const t = state.tasks.find((t) => t.id === id);
    if (!t) return;
    t.done = !t.done;
    if (!t.done) t.doneCount = 0;
    save();
    renderTasks();
  }

  function deleteTask(id) {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    if (state.selectedTaskId === id) state.selectedTaskId = null;
    save();
    renderTasks();
  }

  function selectTask(id) {
    state.selectedTaskId = state.selectedTaskId === id ? null : id;
    save();
    renderTasks();
  }

  function renderTasks() {
    taskList.innerHTML = "";
    if (state.tasks.length === 0) {
      const li = document.createElement("li");
      li.className = "task-empty";
      li.textContent = "No tasks yet. Add one above to track your pomodoros.";
      taskList.appendChild(li);
    }

    state.tasks.forEach((t) => {
      const li = document.createElement("li");
      li.className = "task-item";
      if (t.done) li.classList.add("done");
      if (t.id === state.selectedTaskId) li.classList.add("selected");

      const check = document.createElement("div");
      check.className = "task-check";
      check.textContent = t.done ? "✓" : "";
      check.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleDone(t.id);
      });

      const main = document.createElement("div");
      main.className = "task-main";
      const title = document.createElement("div");
      title.className = "task-title";
      title.textContent = t.title;
      const est = document.createElement("div");
      est.className = "task-est";
      est.textContent = `🍅 ${t.doneCount || 0}/${t.est}`;
      main.appendChild(title);
      main.appendChild(est);
      main.addEventListener("click", () => selectTask(t.id));

      const actions = document.createElement("div");
      actions.className = "task-actions";
      const estBtn = document.createElement("button");
      estBtn.textContent = "est+";
      estBtn.title = "Adjust estimated pomodoros";
      estBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cycleEst(t.id);
      });
      const del = document.createElement("button");
      del.textContent = "🗑";
      del.title = "Delete task";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteTask(t.id);
      });
      actions.appendChild(estBtn);
      actions.appendChild(del);

      li.appendChild(check);
      li.appendChild(main);
      li.appendChild(actions);
      taskList.appendChild(li);
    });

    const totalEst = state.tasks.reduce((s, t) => s + Number(t.est || 0), 0);
    estTotal.textContent = `${state.tasks.length} tasks · ${totalEst} est pomodoros`;
  }

  // ---- Settings ----
  function openSettings() {
    setPomodoro.value = state.settings.pomodoro;
    setShort.value = state.settings.short;
    setLong.value = state.settings.long;
    intervalInput.value = state.settings.interval;
    autoBreak.checked = state.settings.autoBreak;
    autoPomodoro.checked = state.settings.autoPomodoro;
    soundSelect.value = state.settings.sound;
    settingsModal.hidden = false;
  }

  function closeSettingsModal() {
    settingsModal.hidden = true;
  }

  function saveSettingsFromForm() {
    state.settings.pomodoro = clamp(setPomodoro.value, 1, 180, DEFAULTS.pomodoro);
    state.settings.short = clamp(setShort.value, 1, 60, DEFAULTS.short);
    state.settings.long = clamp(setLong.value, 1, 60, DEFAULTS.long);
    state.settings.interval = clamp(intervalInput.value, 1, 12, DEFAULTS.interval);
    state.settings.autoBreak = autoBreak.checked;
    state.settings.autoPomodoro = autoPomodoro.checked;
    state.settings.sound = soundSelect.value;
    save();
    if (!state.running) resetTimer();
    else paint();
    closeSettingsModal();
  }

  function clamp(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  // ---- Events ----
  startBtn.addEventListener("click", startTimer);
  resetBtn.addEventListener("click", resetTimer);

  modesEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".mode-btn");
    if (!btn) return;
    applyMode(btn.dataset.mode);
  });

  taskToggle.addEventListener("click", () => taskPanel.classList.add("open"));
  taskClose.addEventListener("click", () => taskPanel.classList.remove("open"));

  taskForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const title = taskInput.value.trim();
    if (!title) return;
    addTask(title);
    taskInput.value = "";
  });

  clearDone.addEventListener("click", () => {
    state.tasks = state.tasks.filter((t) => !t.done);
    save();
    renderTasks();
  });

  settingsBtn.addEventListener("click", openSettings);
  closeSettings.addEventListener("click", closeSettingsModal);
  saveSettings.addEventListener("click", saveSettingsFromForm);
  resetSettings.addEventListener("click", () => {
    state.settings = { ...DEFAULTS };
    save();
    openSettings();
    if (!state.running) resetTimer();
  });
  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !settingsModal.hidden) closeSettingsModal();
    if (e.code === "Space" && document.activeElement.tagName !== "INPUT") {
      e.preventDefault();
      startTimer();
    }
  });

  // ---- Init ----
  load();
  applyMode(state.mode);
  renderTasks();
  paint();
})();
