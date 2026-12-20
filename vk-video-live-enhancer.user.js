// ==UserScript==
// @name         VK Video Live Enhancer
// @namespace    https://tampermonkey.net/
// @version      6.2
// @description  Индикатор лага и скорости в шапке чата (ЛКМ = мягкий ресинк, ПКМ = вкл/выкл авто), умный автодогон до ~1.8 с через нативный движок VK, авторелоад при лаге >10 с, максимальное качество и таймстампы ЧЧ:ММ:СС в чате на live.vkvideo.ru
// @author       you
// @match        https://live.vkvideo.ru/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const PANEL_ID = 'vk-lag-monitor-badge';
  const STYLE_ID = 'vk-lag-monitor-style';
  const STORAGE_AUTO_KEY = 'vklm_auto_enabled';

  // Потолок адекватности: выше него лаг всё равно нечитаем для человека (и во
  // время ресинка плеер иногда на мгновение отдаёт в liveLatency$ совсем дикие
  // значения вроде общего времени стрима) - в обоих случаях показываем просто
  // ">60", без разницы, 61 там на самом деле или 38000.
  const LAG_DISPLAY_CAP = 60;
  // Значения выше часа - почти наверняка артефакт ресинка (длина стрима вместо лага),
  // на них авторелоад не триггерим.
  const LAG_SANITY_MAX = 3600;

  // Параметры умного автодогона:
  // В DASH_LIVE_CMAF у VK встроенный цикл догона (DashProviderPlayer) читает
  // core.tuning.dashCmafLive.lowLatency на каждом тике. По умолчанию там 3000 мс / ±0.05.
  // Опускаем цель до 1800 мс с адаптивным подъёмом при сталлах и асимметричным
  // ускорением (1.10x–1.15x при догоне, 0.95x при просадке буфера).
  const TARGET_OFFSET_MIN_MS = 1800;
  const TARGET_OFFSET_MAX_MS = 4000;
  const TARGET_OFFSET_DEVIATION_MS = 200;
  const STALL_BUMP_MS = 400;
  const STALL_RELAX_MS = 150;
  const STALL_RELAX_INTERVAL_MS = 45000;
  const CATCHUP_SPEEDUP_NORMAL = 0.10; // 1.10x при небольшом отставании
  const CATCHUP_SPEEDUP_FAST = 0.15;   // 1.15x при лаге > 5 с
  const CATCHUP_SLOWDOWN = 0.05;       // 0.95x при просадке буфера ниже цели

  // Параметры фоллбэк-догона (если стрим не в DASH_LIVE_CMAF low-latency и нативный
  // цикл VK не работает).
  const FALLBACK_TARGET_LAG_S = 4.0;
  const FALLBACK_ENGAGE_LAG_S = 4.5;

  // Параметры авторелоада при большом отставании (>10 с).
  const AUTO_RELOAD_BASE_LAG_S = 10;
  const AUTO_RELOAD_CONFIRM_TICKS = 3; // 3 сек подряд выше порога (отсекаем разовые скачки)
  const AUTO_RELOAD_COOLDOWN_MS = 15000;

  // Максимум записей в кэше таймстампов сообщений чата.
  const CHAT_TS_CACHE_MAX = 2000;

  let autoEnabled = loadAutoEnabled();

  function loadAutoEnabled() {
    try {
      const saved = localStorage.getItem(STORAGE_AUTO_KEY);
      return saved === null ? true : saved !== '0';
    } catch (e) {
      return true;
    }
  }

  function saveAutoEnabled(val) {
    try {
      localStorage.setItem(STORAGE_AUTO_KEY, val ? '1' : '0');
    } catch (e) {}
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${PANEL_ID} {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 30px;
        padding: 0 10px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.08);
        font: 12px/1 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        color: #fff;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
        flex: none;
        opacity: 1;
        transition: opacity 0.2s ease;
      }
      #${PANEL_ID}:hover {
        background: rgba(255, 255, 255, 0.16);
      }
      #${PANEL_ID}[data-kind="floating"] {
        position: fixed;
        z-index: 2147483647;
        background: rgba(20, 20, 20, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.15);
      }
      #${PANEL_ID}.vklm-idle-hidden {
        opacity: 0;
        pointer-events: none;
      }
      #${PANEL_ID} .vklm-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        flex: none;
      }
      #${PANEL_ID} .vklm-rate {
        font-size: 11px;
        color: rgba(255, 255, 255, 0.55);
        font-variant-numeric: tabular-nums;
      }
      #${PANEL_ID} .vklm-rate.vklm-rate-fast {
        color: #4dd0e1;
        font-weight: 600;
      }
      #${PANEL_ID} .vklm-rate.vklm-rate-slow {
        color: #ffb020;
      }
      #${PANEL_ID} .vklm-rate.vklm-rate-off {
        color: rgba(255, 255, 255, 0.35);
        text-decoration: line-through;
      }
      #${PANEL_ID} .vklm-icon {
        opacity: 0.7;
        font-size: 12px;
        display: inline-block;
      }
      #${PANEL_ID}.vklm-pulse .vklm-icon {
        animation: vklm-spin 0.5s linear;
      }
      @keyframes vklm-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }

      /* Таймстампы ЧЧ:ММ:СС в сообщениях чата */
      [data-test-id="ChatMessage:root"] [class*="ChatMessage_message_"] {
        display: flex !important;
        align-items: baseline;
      }
      [data-test-id="ChatMessage:root"] [class*="ChatMessage_publishTime_"] {
        display: none !important;
      }
      [data-test-id="ChatMessage:root"] [data-role="messageMainContent"] {
        min-width: 0;
        flex: 1;
      }
      .vklm-chat-ts {
        flex: none;
        margin-right: 6px;
        font-size: 0.85em;
        line-height: 1.3;
        color: var(--vkui--color_text_secondary, rgba(160, 160, 175, 0.72));
        font-variant-numeric: tabular-nums;
        user-select: none;
        white-space: nowrap;
      }
    `;
    document.head.appendChild(style);
  }

  // Резервный способ достать video/кнопки, если внутренний API плеера недоступен -
  // они лежат во вложенных shadow DOM, обычный querySelector их не видит.
  function findDeep(root, selector) {
    const el = root.querySelector(selector);
    if (el) return el;
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) {
        const found = findDeep(node.shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  }

  // --- Таймстампы чата (00:24:30) ---
  const TS_FIELD_NAMES = [
    'createdAt', 'created_at', 'publishTime', 'publish_time',
    'timestamp', 'sentAt', 'sent_at', 'time', 'date',
  ];
  const chatTimeCache = new Map();
  let observedChatContainer = null;
  let chatObserver = null;

  function formatTimestamp(date) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function parsePossibleTimestamp(val) {
    if (val == null) return null;
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? null : val;
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      if (val > 1e12 && val < 1e13) return new Date(val);
      if (val > 1e9 && val < 1e10) return new Date(val * 1000);
      return null;
    }
    if (typeof val === 'string' && val.length >= 10) {
      if (/^\d{10,13}$/.test(val)) return parsePossibleTimestamp(Number(val));
      const parsed = Date.parse(val);
      if (!Number.isNaN(parsed) && parsed > 1e12) return new Date(parsed);
    }
    return null;
  }

  function findTimestampInObject(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 2) return null;
    for (const key of TS_FIELD_NAMES) {
      if (key in obj) {
        const dt = parsePossibleTimestamp(obj[key]);
        if (dt) return dt;
      }
    }
    if (depth < 2) {
      for (const nestedKey of ['message', 'item', 'data', 'payload', 'chatMessage']) {
        if (obj[nestedKey] && typeof obj[nestedKey] === 'object') {
          const dt = findTimestampInObject(obj[nestedKey], depth + 1);
          if (dt) return dt;
        }
      }
    }
    return null;
  }

  // Пытаемся достать точное серверное время сообщения из React Fiber (чтобы даже
  // загруженная история чата показывала реальные ЧЧ:ММ:СС, а не время открытия вкладки).
  function extractMessageDate(msgEl) {
    try {
      const keys = Object.keys(msgEl);
      const fiberKey = keys.find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (fiberKey) {
        let fiber = msgEl[fiberKey];
        for (let i = 0; i < 8 && fiber; i++) {
          const dt = findTimestampInObject(fiber.memoizedProps, 0);
          if (dt) return dt;
          fiber = fiber.return;
        }
      }
      const propsKey = keys.find((k) => k.startsWith('__reactProps$'));
      if (propsKey) {
        const dt = findTimestampInObject(msgEl[propsKey], 0);
        if (dt) return dt;
      }
    } catch (e) {}
    return null;
  }

  function getMessageTimestampText(msgEl) {
    const msgId = msgEl.getAttribute('data-message-id');
    if (msgId && chatTimeCache.has(msgId)) {
      return chatTimeCache.get(msgId);
    }

    let text = null;
    const realDate = extractMessageDate(msgEl);
    if (realDate) {
      text = formatTimestamp(realDate);
    } else {
      const now = new Date();
      const nowText = formatTimestamp(now);
      // Если в DOM уже есть нативное время VK (ЧЧ:ММ) и оно отличается от текущего
      // (старое сообщение из истории при недоступном React Fiber), не подменяем его текущим временем.
      const nativeEl = msgEl.querySelector('[class*="ChatMessage_publishTime_"]');
      const nativeText = nativeEl ? nativeEl.textContent.trim() : '';
      if (/^\d{2}:\d{2}$/.test(nativeText) && nativeText !== nowText.slice(0, 5)) {
        text = `${nativeText}:00`;
      } else {
        text = nowText;
      }
    }

    if (msgId) {
      if (chatTimeCache.size >= CHAT_TS_CACHE_MAX) {
        const oldestKey = chatTimeCache.keys().next().value;
        chatTimeCache.delete(oldestKey);
      }
      chatTimeCache.set(msgId, text);
    }
    return text;
  }

  function stampMessage(msgEl) {
    if (!msgEl || msgEl.nodeType !== 1) return;
    const msgBody = msgEl.querySelector('[class*="ChatMessage_message_"]');
    if (!msgBody || msgBody.querySelector('.vklm-chat-ts')) return;
    const mainContent = msgBody.querySelector('[data-role="messageMainContent"]');
    if (!mainContent) return;

    const tsEl = document.createElement('span');
    tsEl.className = 'vklm-chat-ts';
    tsEl.textContent = getMessageTimestampText(msgEl);
    msgBody.insertBefore(tsEl, mainContent);
  }

  function stampAllMessages(root) {
    if (!root) return;
    const list = root.querySelectorAll('[data-test-id="ChatMessage:root"]');
    for (const msg of list) stampMessage(msg);
  }

  function ensureChatObserver() {
    const container = document.querySelector('[data-test-id="chatContainer"]');
    if (!container) {
      if (chatObserver) {
        chatObserver.disconnect();
        chatObserver = null;
        observedChatContainer = null;
      }
      return;
    }
    if (container === observedChatContainer) return;

    if (chatObserver) chatObserver.disconnect();
    observedChatContainer = container;
    stampAllMessages(container);

    chatObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList && node.classList.contains('vklm-chat-ts')) continue;
          if (node.matches && node.matches('[data-test-id="ChatMessage:root"]')) {
            stampMessage(node);
          } else {
            const parentMsg = node.closest ? node.closest('[data-test-id="ChatMessage:root"]') : null;
            if (parentMsg) {
              stampMessage(parentMsg);
            } else if (node.querySelectorAll) {
              stampAllMessages(node);
            }
          }
        }
      }
    });
    chatObserver.observe(container, { childList: true, subtree: true });
  }

  // <vk-video-player> хранит реактивный стор плеера (RxJS-подобные *$ поля,
  // desiredState, tuning и готовые экшены типа switchToActiveLive) - используем
  // его напрямую, это надёжнее и не мигает UI, в отличие от кликов по DOM-меню.
  function getPlayerApi() {
    const el = document.querySelector('vk-video-player');
    if (!el || !el.store) return null;
    let player;
    try {
      player = el.store.getPlayer();
    } catch (e) {
      return null;
    }
    if (!player || !player.info) return null;
    const actions = el.store.actions && el.store.actions.internal;
    let engine = null;
    try {
      engine = player.providerContainer?.current$?.value?.provider?.player || null;
    } catch (e) {}
    return {
      el,
      player,
      info: player.info,
      actions,
      desiredState: player.desiredState,
      storeState: el.store.state || null,
      tuning: player.tuning || null,
      engine,
    };
  }

  // Состояние на экземпляр плеера (сбрасывается при смене канала/пересоздании плеера).
  let trackedPlayerEl = null;
  let qualityEnforcedForEl = null;
  let lowLatencyEnforcedForEl = null;
  let originalLlTuning = null;
  let currentTargetOffsetMs = TARGET_OFFSET_MIN_MS;
  let lastStallAt = 0;
  let lastRelaxAt = 0;
  let highLagStreak = 0;
  let lastReloadAt = 0;
  let effectiveReloadThresholdS = AUTO_RELOAD_BASE_LAG_S;
  let consecutiveHighReloads = 0;
  let pendingReloadCheckAt = 0;
  let fallbackCatchupActive = false;

  // Привязка обработчика сталлов к текущему <video>.
  let trackedVideoEl = null;
  function bindVideoListeners(video) {
    if (!video || video === trackedVideoEl) return;
    trackedVideoEl = video;
    const onStall = () => {
      if (!autoEnabled || video.paused || video.seeking) return;
      const now = Date.now();
      // Игнорируем waiting сразу после ресинка (первые 4 с) - это нормальная подкачка буфера.
      if (now - lastReloadAt < 4000) return;
      // Дебаунс: не чаще раза в 4 с, чтобы одна буферизация не улетела сразу в потолок.
      if (now - lastStallAt < 4000) return;
      lastStallAt = now;
      lastRelaxAt = now;
      if (currentTargetOffsetMs < TARGET_OFFSET_MAX_MS) {
        currentTargetOffsetMs = Math.min(TARGET_OFFSET_MAX_MS, currentTargetOffsetMs + STALL_BUMP_MS);
      }
    };
    video.addEventListener('waiting', onStall);
    video.addEventListener('stalled', onStall);
  }

  function resetPlayerState(el) {
    trackedPlayerEl = el;
    originalLlTuning = null;
    currentTargetOffsetMs = TARGET_OFFSET_MIN_MS;
    lastStallAt = 0;
    lastRelaxAt = Date.now();
    highLagStreak = 0;
    lastReloadAt = 0;
    effectiveReloadThresholdS = AUTO_RELOAD_BASE_LAG_S;
    consecutiveHighReloads = 0;
    pendingReloadCheckAt = 0;
    fallbackCatchupActive = false;
  }

  // Качество форсируем на максимум только один раз за посещение страницы - дальше
  // не мешаем, если пользователь сам вручную переключил его в настройках плеера.
  function enforceMaxQuality(api) {
    if (qualityEnforcedForEl === api.el) return;
    try {
      const tracks = api.info.availableVideoTracks$.getValue();
      if (!tracks || !tracks.length) return;
      const maxTrack = tracks.reduce((a, b) => (b.size.height > a.size.height ? b : a));
      const current = api.info.currentQuality$.getValue();
      const isAuto = api.info.isAutoQualityEnabled$.getValue();
      if (isAuto || current !== maxTrack.quality) {
        const desired = api.desiredState;
        if (
          desired &&
          desired.autoVideoTrackSwitching && typeof desired.autoVideoTrackSwitching.setState === 'function' &&
          desired.videoTrack && typeof desired.videoTrack.setState === 'function'
        ) {
          desired.autoVideoTrackSwitching.setState(false);
          desired.videoTrack.setState(maxTrack);
        } else if (api.actions && typeof api.actions.setQuality === 'function') {
          api.actions.setQuality(maxTrack.quality, false);
        }
      }
      qualityEnforcedForEl = api.el;
    } catch (e) {}
  }

  // Один раз за загрузку плеера проверяем, включён ли режим низкой задержки (Low Latency).
  function enforceLowLatencyOnce(api) {
    if (lowLatencyEnforcedForEl === api.el) return;
    try {
      const isLive = api.info.isLive$?.getValue?.();
      if (isLive === undefined) return; // плеер ещё не определил тип стрима
      if (isLive && api.desiredState?.isLowLatency?.getState?.() === false) {
        if (typeof api.player.setLiveLowLatency === 'function') {
          api.player.setLiveLowLatency(true);
        } else if (typeof api.desiredState.isLowLatency.setState === 'function') {
          api.desiredState.isLowLatency.setState(true);
        }
      }
      lowLatencyEnforcedForEl = api.el;
    } catch (e) {}
  }

  function getBufferedAhead(video) {
    if (!video || !video.buffered || !video.buffered.length) return null;
    try {
      const ct = video.currentTime;
      for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i);
        const end = video.buffered.end(i);
        if (ct >= start - 0.5 && ct <= end + 0.5) {
          return Math.max(0, end - ct);
        }
      }
      return Math.max(0, video.buffered.end(video.buffered.length - 1) - ct);
    } catch (e) {
      return null;
    }
  }

  function isUserInDvr(api) {
    try {
      // При перемотке пользователем назад по таймлайну движок VK ставит isActiveLive$ = false.
      const engineActive = api?.engine?.isActiveLive$?.getValue?.();
      if (engineActive === false) return true;
    } catch (e) {}
    return false;
  }

  function restoreNativeTuning(api) {
    const ll = api?.tuning?.dashCmafLive?.lowLatency;
    if (ll && originalLlTuning) {
      ll.maxTargetOffset = originalLlTuning.maxTargetOffset;
      ll.maxTargetOffsetDeviation = originalLlTuning.maxTargetOffsetDeviation;
      ll.playbackCatchupSpeedup = originalLlTuning.playbackCatchupSpeedup;
    }
  }

  function pulseBadge() {
    const el = document.getElementById(PANEL_ID);
    if (!el) return;
    el.classList.remove('vklm-pulse');
    void el.offsetWidth;
    el.classList.add('vklm-pulse');
  }

  function softReload(isManual) {
    const now = Date.now();
    lastReloadAt = now;
    highLagStreak = 0;
    if (isManual) {
      effectiveReloadThresholdS = AUTO_RELOAD_BASE_LAG_S;
      consecutiveHighReloads = 0;
      pendingReloadCheckAt = 0;
    } else {
      pendingReloadCheckAt = now + 4000;
    }
    pulseBadge();

    const api = getPlayerApi();
    try {
      if (api && api.actions && api.actions.switchToActiveLive) {
        api.actions.switchToActiveLive();
        return;
      }
    } catch (e) {}

    const liveBtn = findDeep(document, '[data-testid="btn-live-offset"]');
    if (liveBtn) {
      liveBtn.click();
      return;
    }

    const video = findDeep(document, 'video');
    if (video && video.seekable && video.seekable.length) {
      video.currentTime = Math.max(0, video.seekable.end(video.seekable.length - 1) - 0.5);
      if (video.paused) video.play().catch(() => {});
    }
  }

  // Умный автодогон + авторелоад при лаге > 10 с.
  function runSmartCatchup(api, video, lag, bufAhead) {
    if (!video) return;
    const ll = api?.tuning?.dashCmafLive?.lowLatency || null;
    if (ll && !originalLlTuning) {
      originalLlTuning = {
        maxTargetOffset: ll.maxTargetOffset,
        maxTargetOffsetDeviation: ll.maxTargetOffsetDeviation,
        playbackCatchupSpeedup: ll.playbackCatchupSpeedup,
      };
    }

    if (!autoEnabled) {
      restoreNativeTuning(api);
      if (fallbackCatchupActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
      }
      highLagStreak = 0;
      return;
    }

    const now = Date.now();

    // После авторелоада через 4 с проверяем, реально ли канал способен идти ниже порога.
    // Если 2 авторелоада подряд не сбили лаг (например, у стримера стандартная задержка 15 с),
    // поднимаем порог для этого канала, чтобы не зациклиться в вечных перезагрузках.
    if (pendingReloadCheckAt && now >= pendingReloadCheckAt) {
      pendingReloadCheckAt = 0;
      if (typeof lag === 'number' && lag < LAG_SANITY_MAX && lag > effectiveReloadThresholdS) {
        consecutiveHighReloads++;
        if (consecutiveHighReloads >= 2) {
          effectiveReloadThresholdS = Math.ceil(lag) + 5;
        }
      } else {
        consecutiveHighReloads = 0;
      }
    }

    // Не вмешиваемся на паузе, после окончания трансляции или если зритель отмотал в DVR.
    if (video.paused || video.ended || isUserInDvr(api)) {
      highLagStreak = 0;
      if (fallbackCatchupActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
      }
      return;
    }

    // 1) Авторелоад при лаге > порога (по умолчанию 10 с) 3 секунды подряд.
    if (typeof lag === 'number' && lag > effectiveReloadThresholdS && lag < LAG_SANITY_MAX) {
      highLagStreak++;
      if (highLagStreak >= AUTO_RELOAD_CONFIRM_TICKS && now - lastReloadAt >= AUTO_RELOAD_COOLDOWN_MS) {
        softReload(false);
        return;
      }
    } else {
      highLagStreak = 0;
    }

    // Проактивная защита от исчерпания буфера + плавный возврат цели вниз при стабильной работе.
    if (bufAhead !== null && bufAhead < 1.2 && now - lastReloadAt > 4000 && now - lastStallAt > 4000) {
      lastStallAt = now;
      lastRelaxAt = now;
      currentTargetOffsetMs = Math.min(TARGET_OFFSET_MAX_MS, currentTargetOffsetMs + 200);
    } else if (
      currentTargetOffsetMs > TARGET_OFFSET_MIN_MS &&
      now - lastStallAt >= STALL_RELAX_INTERVAL_MS &&
      now - lastRelaxAt >= STALL_RELAX_INTERVAL_MS
    ) {
      currentTargetOffsetMs = Math.max(TARGET_OFFSET_MIN_MS, currentTargetOffsetMs - STALL_RELAX_MS);
      lastRelaxAt = now;
    }

    // 2) Основной путь: нативный движок DASH_LIVE_CMAF (нулевые конфликты с VK!).
    const engine = api?.engine;
    const nativeLlActive = !!(
      ll &&
      engine?.isLowLatency$?.getValue?.() === true &&
      engine?.isActiveLive$?.getValue?.() !== false
    );

    if (nativeLlActive) {
      fallbackCatchupActive = false;
      const smoothedMs = engine?.liveBuffer?.smoothed$?.getValue?.();
      const currentBufMs = typeof smoothedMs === 'number'
        ? smoothedMs
        : (bufAhead !== null ? bufAhead * 1000 : currentTargetOffsetMs);

      ll.maxTargetOffset = currentTargetOffsetMs;
      ll.maxTargetOffsetDeviation = TARGET_OFFSET_DEVIATION_MS;
      // Асимметричная скорость: при догоне ускоряем бодрее (1.10x–1.15x),
      // а при нехватке буфера позволяем замедляться только мягко (0.95x).
      if (currentBufMs > currentTargetOffsetMs) {
        ll.playbackCatchupSpeedup = lag > 5 ? CATCHUP_SPEEDUP_FAST : CATCHUP_SPEEDUP_NORMAL;
      } else {
        ll.playbackCatchupSpeedup = CATCHUP_SLOWDOWN;
      }
      return;
    }

    // 3) Фоллбэк для стримов без активного DASH_LIVE_CMAF low-latency (обычный DASH/HLS).
    const minSafeBufS = Math.max(1.8, currentTargetOffsetMs / 1000);
    if (video.readyState < 3 || bufAhead === null) {
      if (fallbackCatchupActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
      }
      return;
    }

    if (!fallbackCatchupActive) {
      if (lag > FALLBACK_ENGAGE_LAG_S && bufAhead > minSafeBufS + 0.5) {
        video.playbackRate = lag > 7 ? 1.15 : 1.10;
        fallbackCatchupActive = true;
      }
    } else {
      if (lag <= FALLBACK_TARGET_LAG_S || bufAhead <= minSafeBufS) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
      } else {
        const desiredRate = lag > 7 ? 1.15 : 1.10;
        if (Math.abs(video.playbackRate - desiredRate) > 0.01) {
          video.playbackRate = desiredRate;
        }
      }
    }
  }

  function getLag(api, video) {
    try {
      if (api && api.info.liveLatency$) {
        const val = api.info.liveLatency$.getValue();
        if (typeof val === 'number' && !Number.isNaN(val) && val >= 0) return val;
      }
    } catch (e) {}
    if (video && video.seekable && video.seekable.length) {
      return Math.max(0, video.seekable.end(video.seekable.length - 1) - video.currentTime);
    }
    return null;
  }

  function formatRate(rate) {
    if (typeof rate !== 'number' || Number.isNaN(rate)) return '';
    const rounded = Math.round(rate * 100) / 100;
    if (Math.abs(rounded - Math.round(rounded * 10) / 10) < 0.001) {
      return `${rounded.toFixed(1)}x`;
    }
    return `${rounded.toFixed(2)}x`;
  }

  // Плеер прячет свою нижнюю панель управления, добавляя ей класс controls-hidden
  // после нескольких секунд бездействия курсора - синхронизируем с этим floating-бейдж.
  let cachedControlsWrapper = null;
  function getControlsWrapper() {
    if (cachedControlsWrapper && cachedControlsWrapper.isConnected) return cachedControlsWrapper;
    cachedControlsWrapper = findDeep(document, '[class*="wrapper-bottom"]');
    return cachedControlsWrapper;
  }
  function areControlsHidden() {
    const wrapper = getControlsWrapper();
    if (!wrapper) return false;
    return wrapper.className.toString().includes('controls-hidden');
  }

  function buildBadge() {
    const el = document.createElement('div');
    el.id = PANEL_ID;
    el.title = 'ЛКМ — мягкий ресинк к лайву | ПКМ — вкл/выкл автодогон и авторелоад';
    el.innerHTML = `
      <span class="vklm-dot"></span>
      <span class="vklm-label">—</span>
      <span class="vklm-rate"></span>
      <span class="vklm-icon">⟳</span>
    `;
    el.addEventListener('click', () => {
      softReload(true);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      autoEnabled = !autoEnabled;
      saveAutoEnabled(autoEnabled);
      updateLoop();
    });
    return el;
  }

  function getChatTopBar() {
    const bar = document.querySelector('[class*="StreamChatTopPanel_root_"]');
    if (!bar || !bar.offsetParent) return null;
    const rect = bar.getBoundingClientRect();
    if (rect.width < 60 || rect.left >= window.innerWidth || rect.right <= 0) return null;
    return bar;
  }

  function topOffsetForVideo(videoRect) {
    const banner = document.querySelector('[class*="TopMenu_root_"]');
    if (banner) {
      const bannerRect = banner.getBoundingClientRect();
      if (bannerRect.width > videoRect.width * 0.5 && bannerRect.bottom > videoRect.top) {
        return bannerRect.bottom + 8;
      }
    }
    return videoRect.top + 10;
  }

  function positionFloatingBadge(badge, video) {
    if (!video) return;
    const rect = video.getBoundingClientRect();
    const width = badge.offsetWidth || 155;
    const height = badge.offsetHeight || 30;
    let top = Math.max(8, topOffsetForVideo(rect));
    let rightEdge = rect.right - 12;

    // Когда чат свёрнут, в правом верхнем углу видео появляется круглая кнопка
    // открытия чата (ChatButton_button_*) - сдвигаем бейдж левее неё на 10 px
    // и выравниваем по вертикальному центру кнопки, чтобы не было наезда.
    const scope = document.fullscreenElement || document;
    const chatBtn = scope.querySelector('[class*="ChatButton_button_"]');
    if (chatBtn) {
      const btnRect = chatBtn.getBoundingClientRect();
      const btnVisible = btnRect.width > 0 && btnRect.height > 0 && btnRect.right <= window.innerWidth + 2;
      if (btnVisible && btnRect.left > rect.left + 100 && top < btnRect.bottom + 4 && top + height > btnRect.top - 4) {
        rightEdge = Math.min(rightEdge, btnRect.left - 10);
        top = Math.max(8, Math.round(btnRect.top + (btnRect.height - height) / 2));
      }
    }

    badge.style.top = `${top}px`;
    badge.style.left = `${Math.max(8, rightEdge - width)}px`;
  }

  function placeBadge(bar, video) {
    const kind = bar ? 'inline' : 'floating';
    let badge = document.getElementById(PANEL_ID);
    if (badge && badge.dataset.kind !== kind) {
      badge.remove();
      badge = null;
    }
    if (!badge) {
      badge = buildBadge();
      badge.dataset.kind = kind;
    }

    if (kind === 'inline') {
      const controls = bar.querySelector('[class*="StreamChatTopPanel_controls_"]');
      const nextSibling = controls || null;
      if (badge.parentElement !== bar || badge.nextElementSibling !== nextSibling) {
        if (controls) bar.insertBefore(badge, controls);
        else bar.appendChild(badge);
      }
      badge.style.top = '';
      badge.style.left = '';
      badge.classList.remove('vklm-idle-hidden');
    } else {
      const fsEl = document.fullscreenElement;
      const targetParent = fsEl || document.body;
      if (badge.parentElement !== targetParent) targetParent.appendChild(badge);
      positionFloatingBadge(badge, video);
      badge.classList.toggle('vklm-idle-hidden', areControlsHidden());
    }

    return badge;
  }

  function updateLoop() {
    injectStyles();
    ensureChatObserver();

    const api = getPlayerApi();
    if (api) {
      if (trackedPlayerEl !== api.el) resetPlayerState(api.el);
      enforceMaxQuality(api);
      enforceLowLatencyOnce(api);
    }

    const video = findDeep(document, 'video');
    if (video) bindVideoListeners(video);

    const lag = getLag(api, video);
    const bufAhead = getBufferedAhead(video);
    const bar = document.fullscreenElement ? null : getChatTopBar();

    if (typeof lag !== 'number' || Number.isNaN(lag)) {
      if (!api && !video) {
        document.getElementById(PANEL_ID)?.remove();
      }
      return;
    }

    runSmartCatchup(api, video, lag, bufAhead);

    const badge = placeBadge(bar, video);
    const displayLag = lag > LAG_DISPLAY_CAP ? `>${LAG_DISPLAY_CAP}` : lag.toFixed(1);
    badge.querySelector('.vklm-label').textContent = `${displayLag} с`;

    const rateEl = badge.querySelector('.vklm-rate');
    const rate = video ? video.playbackRate : 1.0;
    rateEl.classList.remove('vklm-rate-fast', 'vklm-rate-slow', 'vklm-rate-off');
    if (!autoEnabled) {
      rateEl.textContent = `${formatRate(rate)} (выкл)`;
      rateEl.classList.add('vklm-rate-off');
    } else {
      rateEl.textContent = formatRate(rate);
      if (rate > 1.01) rateEl.classList.add('vklm-rate-fast');
      else if (rate < 0.99) rateEl.classList.add('vklm-rate-slow');
    }

    // После обновления текста пересчитаем позицию в floating-режиме, чтобы ширина была точной.
    if (badge.dataset.kind === 'floating' && video) {
      positionFloatingBadge(badge, video);
    }

    let color = '#3fd15e';
    if (lag > effectiveReloadThresholdS) color = '#ff4d4f';
    else if (lag > 5) color = '#ffb020';
    badge.querySelector('.vklm-dot').style.background = color;

    const bufText = bufAhead !== null ? `${bufAhead.toFixed(1)} с` : '—';
    const dvrHint = isUserInDvr(api) ? ' [DVR]' : '';
    const autoStateText = autoEnabled
      ? `ВКЛ (цель ${(currentTargetOffsetMs / 1000).toFixed(1)} с, релоад >${effectiveReloadThresholdS} с)${dvrHint}`
      : 'ВЫКЛ';
    badge.title =
      `Лаг: ${lag > LAG_DISPLAY_CAP ? `>${LAG_DISPLAY_CAP}` : lag.toFixed(1)} с | ` +
      `Буфер: ${bufText} | Скорость: ${formatRate(rate)} | Авто: ${autoStateText}\n` +
      `ЛКМ — мягкий ресинк к лайву | ПКМ — вкл/выкл автодогон и авторелоад`;
  }

  let idleSyncScheduled = false;
  function syncIdleVisibility() {
    const badge = document.getElementById(PANEL_ID);
    if (!badge || badge.dataset.kind !== 'floating') return;
    badge.classList.toggle('vklm-idle-hidden', areControlsHidden());
  }
  function scheduleIdleSync() {
    if (idleSyncScheduled) return;
    idleSyncScheduled = true;
    setTimeout(() => {
      idleSyncScheduled = false;
      syncIdleVisibility();
    }, 150);
  }

  document.addEventListener('mousemove', scheduleIdleSync, { passive: true });
  document.addEventListener('fullscreenchange', updateLoop);

  setInterval(updateLoop, 1000);
  updateLoop();
})();
