(function () {
  // Boot progress must yield main-thread work, not wait for presented frames.
  // RAF may be throttled or suspended while the window is occluded.
  function yieldTask() {
    if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
      return scheduler.yield();
    }
    if (typeof MessageChannel === 'function') {
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.onmessage = null;
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(null);
      });
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  let pieEl = null;
  let textEl = null;
  let stageEl = null;
  let processEl = null;
  let historyEl = null;
  let currentPercent = 0;
  let bootStageHistory = [];
  let activeHistoryIndex = -1;

  function sanitizeBootLabel(value) {
    return typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, 96) : '?';
  }

  /**
   * @param {{ label: string, startedAt: number, endedAt?: number, ok?: boolean, failure?: string }} entry
   * @param {number} nowMs
   */
  function formatBootStageHistoryRow(entry, nowMs) {
    if (!entry || typeof entry.label !== 'string') return null;
    const terminal = Number.isFinite(entry.endedAt);
    const state = terminal ? (entry.ok === false ? 'failed' : 'done') : 'active';
    const anchor = terminal ? (entry.endedAt - entry.startedAt) : (nowMs - entry.startedAt);
    const elapsed = Number.isFinite(anchor) && anchor >= 0
      ? (anchor >= 1000 ? `${(anchor / 1000).toFixed(1)} s` : `${anchor.toFixed(0)} ms`)
      : '';
    const timing = elapsed ? ` (${elapsed})` : '';
    const fail = terminal && entry.ok === false && entry.failure ? ` — ${entry.failure}` : '';
    return `${state}: ${sanitizeBootLabel(entry.label)}${timing}${fail}`;
  }

  function formatBootStageHistory(entries, nowMs) {
    if (!Array.isArray(entries) || !entries.length) return [];
    return entries.map(entry => formatBootStageHistoryRow(entry, nowMs)).filter(Boolean);
  }

  function renderBootHistory(nowMs) {
    ensureElements();
    if (!historyEl) return;
    const lines = formatBootStageHistory(bootStageHistory, nowMs);
    historyEl.hidden = lines.length === 0;
    historyEl.textContent = lines.join('\n');
  }

  function ensureElements() {
    if (!pieEl) pieEl = document.getElementById('bootLoaderPie');
    if (!textEl) textEl = document.getElementById('bootLoaderText');
    if (!stageEl) stageEl = document.getElementById('bootLoaderStage');
    if (!processEl) processEl = document.getElementById('bootLoaderProcess');
    if (!historyEl) historyEl = document.getElementById('bootLoaderHistory');
  }

  function forcePaint() {
    ensureElements();
    if (stageEl) void stageEl.offsetHeight;
    if (textEl) void textEl.offsetHeight;
  }

  function setBootProgress(percent, stageLine, processLine) {
    ensureElements();
    if (typeof percent === 'number' && Number.isFinite(percent)) {
      currentPercent = Math.max(0, Math.min(100, Math.round(percent)));
    }
    if (pieEl) {
      pieEl.style.setProperty('--progress', String(currentPercent));
      pieEl.dataset.progress = currentPercent > 0 ? '1' : '0';
      pieEl.setAttribute('aria-valuenow', String(currentPercent));
    }
    if (textEl) {
      textEl.textContent = `${currentPercent}%`;
    }
    if (stageEl && stageLine != null) {
      stageEl.textContent = stageLine;
    }
    if (processEl && processLine != null) {
      processEl.textContent = processLine;
    }
    forcePaint();
  }

  function resetBootProgress() {
    currentPercent = 0;
    bootStageHistory = [];
    activeHistoryIndex = -1;
    setBootProgress(0, 'Boot', '');
    renderBootHistory(performance.now());
  }

  /**
   * @returns runStep function with runProcess, setPlan, reset
   */
  function createBootReporter(awaitPaint) {
    let totalPhases = 1;
    let phaseIndex = 0;
    let timer = null;
    let phaseStart = 0;
    let activeProcess = '';
    let activePhaseLabel = '';
    let activeDetail = '';
    let activePhaseIndex = 0;
    let activePhaseTotal = 0;

    function stopTimer() {
      if (timer != null) {
        clearInterval(timer);
        timer = null;
      }
    }

    function elapsedSec() {
      return phaseStart > 0 ? ((performance.now() - phaseStart) / 1000).toFixed(1) : '0.0';
    }

    function renderActive(suffix) {
      const pct = totalPhases > 0
        ? Math.min(100, Math.round((phaseIndex / totalPhases) * 100))
        : 0;
      const bootLine = `Boot phase ${phaseIndex}/${totalPhases}`;
      let processLine = '';
      if (activeProcess) {
        processLine = `${activeProcess} · step ${activePhaseIndex}/${activePhaseTotal} · ${activePhaseLabel} · ${elapsedSec()}s${suffix || ''}`;
      } else if (activePhaseLabel) {
        processLine = `${activePhaseLabel}${activeDetail ? ` · ${activeDetail}` : ''} · ${elapsedSec()}s${suffix || ''}`;
      }
      setBootProgress(pct, bootLine, processLine);
    }

    async function paint() {
      renderActive('');
      forcePaint();
      if (typeof awaitPaint === 'function') {
        await awaitPaint();
      } else {
        await yieldTask();
      }
    }

    function setPlan(total) {
      totalPhases = Math.max(1, Math.round(total));
    }

    function reset() {
      phaseIndex = 0;
      stopTimer();
      phaseStart = 0;
      activeProcess = '';
      activePhaseLabel = '';
      activeDetail = '';
      activePhaseIndex = 0;
      activePhaseTotal = 0;
      bootStageHistory = [];
      activeHistoryIndex = -1;
      renderBootHistory(performance.now());
    }

    function openHistoryPhase(phaseLabel) {
      const startedAt = performance.now();
      const label = sanitizeBootLabel(phaseLabel);
      activeHistoryIndex = bootStageHistory.push({ label, startedAt }) - 1;
      renderBootHistory(startedAt);
    }

    function closeHistoryPhase(ok, failure) {
      const index = activeHistoryIndex;
      activeHistoryIndex = -1;
      if (index < 0 || !bootStageHistory[index]) return;
      const endedAt = performance.now();
      const entry = bootStageHistory[index];
      bootStageHistory[index] = {
        label: entry.label,
        startedAt: entry.startedAt,
        endedAt,
        ok: ok !== false,
        failure: ok === false && failure ? String(failure).replace(/[\r\n\t]/g, ' ').slice(0, 120) : undefined,
      };
      renderBootHistory(endedAt);
    }

    async function beginPhase(processName, phaseNum, phaseTotal, phaseLabel) {
      phaseIndex += 1;
      activeProcess = processName || '';
      activePhaseIndex = phaseNum;
      activePhaseTotal = phaseTotal;
      activePhaseLabel = phaseLabel;
      activeDetail = '';
      phaseStart = performance.now();
      openHistoryPhase(phaseLabel);
      stopTimer();
      await paint();
      timer = setInterval(() => {
        renderActive('');
      }, 100);
    }

    async function endPhase(suffix) {
      stopTimer();
      renderActive(suffix);
      await paint();
    }

    async function runPhase(processName, phaseNum, phaseTotal, phaseLabel, work) {
      await beginPhase(processName, phaseNum, phaseTotal, phaseLabel);
      try {
        let result;
        if (typeof work === 'function') {
          result = work();
          if (result && typeof result.then === 'function') {
            result = await result;
          }
        }
        closeHistoryPhase(true);
        await endPhase(' ✓');
        return result;
      } catch (error) {
        closeHistoryPhase(false, error?.message || String(error));
        await endPhase(' ✗');
        throw error;
      }
    }

    async function runProcess(processName, phases) {
      const list = phases || [];
      for (let i = 0; i < list.length; i++) {
        const phase = list[i];
        await runPhase(processName, i + 1, list.length, phase.label, phase.work);
      }
    }

    async function runStep(label, work) {
      return runPhase('', 1, 1, label, work);
    }

    async function publishSuccess() {
      stopTimer();
      setBootProgress(100, 'Boot complete', '');
      forcePaint();
      if (typeof awaitPaint === 'function') {
        await awaitPaint();
      } else {
        await yieldTask();
      }
    }

    runStep.setPlan = setPlan;
    runStep.reset = reset;
    runStep.runProcess = runProcess;
    runStep.runPhase = runPhase;
    runStep.publishSuccess = publishSuccess;
    runStep.getStep = () => phaseIndex;
    runStep.getTotal = () => totalPhases;
    runStep.setCorePass = passId => {
      if (activePhaseLabel !== 'Pro Render · core passes') return;
      activeDetail = /^[a-zA-Z0-9]+$/.test(passId) ? passId : '';
      renderActive('');
    };
    return runStep;
  }

  const BOOT_PLAN_WEBGPU = 24;

  window.EngineBootProgress = {
    yieldTask,
    BOOT_PLAN_WEBGPU,
    setBootProgress,
    resetBootProgress,
    createBootReporter,
    formatBootStageHistoryRow,
    formatBootStageHistory,
    /** @deprecated */ createBootStepRunner: createBootReporter,
  };
})();
