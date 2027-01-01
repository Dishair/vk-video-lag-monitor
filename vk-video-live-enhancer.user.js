// ==UserScript==
// @name         VK Video Live Enhancer
// @namespace    https://tampermonkey.net/
// @version      6.23
// @description  VK Video Live Enhancer: подключение чата Twitch (единый ввод и ответы в мультичате для Twitch/VK + вкладка embed без белой вспышки с ЧЧ:ММ:СС), Low Latency, антилаг + анти-фриз 0.9x, авто-смена CDN, авторелоад, выбор качества, звук канала, авто-сбор баллов, таймстампы ЧЧ:ММ:СС, шрифт 14 px, зебра и фильтр шума на live.vkvideo.ru
// @author       you
// @match        https://live.vkvideo.ru/*
// @match        https://www.twitch.tv/embed/*/chat*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // --- Режим внутри встроенного iframe чата Twitch (только когда открыт внутри VK Video Live) ---
  if (location.hostname === 'www.twitch.tv') {
    if (window.self === window.top) return;

    const PARENT_ORIGIN = 'https://live.vkvideo.ru';
    const EMBED_STYLE_ID = 'vkle-tw-embed-style';
    const embedState = {
      chatTimestamps: true,
      customFontEnabled: true,
      chatFontSize: 14,
      chatZebra: true,
    };

    function getEmbedChannel() {
      const m = location.pathname.match(/\/embed\/([^/]+)\/chat/i);
      return m ? decodeURIComponent(m[1]).toLowerCase() : '';
    }

    function readCookie(name) {
      const raw = document.cookie || '';
      if (!raw) return '';
      const parts = raw.split('; ');
      for (const p of parts) {
        const eq = p.indexOf('=');
        if (eq === -1) continue;
        if (p.slice(0, eq) === name) {
          const val = p.slice(eq + 1);
          try { return decodeURIComponent(val); } catch (e) { return val; }
        }
      }
      return '';
    }

    function getTwitchSessionInfo() {
      let token = readCookie('auth-token') || '';
      let login = readCookie('login') || '';
      const twUserRaw = readCookie('twilight-user');
      if (twUserRaw) {
        try {
          const u = JSON.parse(twUserRaw);
          if (!token && u && typeof u.authToken === 'string') token = u.authToken;
          if (!login && u && typeof u.login === 'string') login = u.login;
        } catch (e) {}
      }
      const hasInput = !!document.querySelector('[data-a-target="chat-input"]');
      const hasLoginBtn = !!document.querySelector('.chat-input [data-a-target="login-button"]');
      const loggedIn = !!(token || (login && !hasLoginBtn) || (hasInput && !hasLoginBtn && !!twUserRaw));
      return {
        token,
        login: login ? login.toLowerCase() : '',
        loggedIn,
      };
    }

    function postToParent(payload) {
      try {
        window.parent.postMessage(payload, PARENT_ORIGIN);
      } catch (e) {}
    }

    function postAuthStatus() {
      const info = getTwitchSessionInfo();
      // Никогда не передаём token наружу — он остаётся строго внутри домена twitch.tv.
      postToParent({
        type: 'vkle:embed-auth',
        channel: getEmbedChannel(),
        loggedIn: info.loggedIn,
        login: info.login,
      });
    }

    function formatTs(d) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    }

    function applyEmbedSettings() {
      const root = document.documentElement;
      if (!root) return;
      root.classList.toggle('vkle-tw-ts-on', !!embedState.chatTimestamps);
      root.classList.toggle('vkle-tw-font-on', !!embedState.customFontEnabled);
      root.classList.toggle('vkle-tw-zebra-on', !!embedState.chatZebra);
      root.style.setProperty('--vkle-tw-font-size', `${embedState.chatFontSize}px`);
    }

    function injectEmbedStyles() {
      if (document.getElementById(EMBED_STYLE_ID)) return;
      const target = document.head || document.documentElement;
      if (!target) return;
      const st = document.createElement('style');
      st.id = EMBED_STYLE_ID;
      st.textContent = `
        html, body, #root {
          background: #18181b !important;
          color-scheme: dark !important;
        }
        html.vkle-tw-ts-on .chat-line__timestamp,
        html.vkle-tw-ts-on [data-a-target="chat-timestamp"],
        html.vkle-tw-ts-on .seventv-chat-message-timestamp {
          display: none !important;
        }
        html:not(.vkle-tw-ts-on) .vkle-tw-ts {
          display: none !important;
        }
        .vkle-tw-ts {
          display: inline;
          margin-right: 6px;
          font-size: 0.86em;
          color: #adadb8;
          font-variant-numeric: tabular-nums;
          user-select: none;
          white-space: nowrap;
        }
        html.vkle-tw-font-on .chat-line__message,
        html.vkle-tw-font-on .seventv-message {
          font-size: var(--vkle-tw-font-size, 14px) !important;
          line-height: 1.43 !important;
        }
        html.vkle-tw-zebra-on .chat-line__message,
        html.vkle-tw-zebra-on .seventv-message {
          border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        }
        html.vkle-tw-zebra-on .chat-line__message:nth-child(even),
        html.vkle-tw-zebra-on .seventv-message:nth-child(even) {
          background: rgba(255, 255, 255, 0.03);
        }
      `;
      target.appendChild(st);
    }

    function stampTwitchEmbedMsg(msgEl) {
      if (!msgEl || msgEl.nodeType !== 1 || msgEl.querySelector('.vkle-tw-ts')) return;
      const now = new Date();
      let tsText = formatTs(now);

      const nativeTs = msgEl.querySelector('.chat-line__timestamp, [data-a-target="chat-timestamp"], .seventv-chat-message-timestamp');
      if (nativeTs) {
        const raw = (nativeTs.textContent || '').trim();
        const m = raw.match(/(\d{1,2}):(\d{2})/);
        if (m) {
          const hhmm = `${m[1].padStart(2, '0')}:${m[2]}`;
          if (hhmm !== tsText.slice(0, 5)) tsText = `${hhmm}:00`;
        }
      }

      const span = document.createElement('span');
      span.className = 'vkle-tw-ts';
      span.textContent = tsText;

      if (nativeTs && nativeTs.parentNode) {
        nativeTs.parentNode.insertBefore(span, nativeTs);
        return;
      }
      const anchor = msgEl.querySelector(
        '.chat-line__username-container, .seventv-chat-user, .chat-line__message--badges, [data-a-target="chat-message-username"]'
      );
      if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(span, anchor);
        return;
      }
      const container = msgEl.querySelector('.chat-line__no-background, .chat-line__message-container, .seventv-chat-message-body') || msgEl;
      container.insertBefore(span, container.firstChild);
    }

    function scanEmbedMessages(root) {
      if (!root || !root.querySelectorAll) return;
      for (const el of root.querySelectorAll('.chat-line__message, [data-a-target="chat-line-message"], .seventv-message')) {
        stampTwitchEmbedMsg(el);
      }
    }

    // --- Авторизованный мост отправки сообщений в Twitch (IRC WS внутри twitch.tv + фоллбэк через Slate DOM) ---
    let authWs = null;
    let authWsReady = false;
    let authWsChannel = '';
    let authWsConnecting = null;
    let authWsIdleTimer = null;
    let pendingIrcSend = null;

    function closeAuthWs() {
      if (authWsIdleTimer) {
        clearTimeout(authWsIdleTimer);
        authWsIdleTimer = null;
      }
      if (authWs) {
        try {
          authWs.onopen = null;
          authWs.onmessage = null;
          authWs.onerror = null;
          authWs.onclose = null;
          authWs.close();
        } catch (e) {}
        authWs = null;
      }
      authWsReady = false;
      authWsChannel = '';
      authWsConnecting = null;
    }

    function bumpAuthWsIdle() {
      if (authWsIdleTimer) clearTimeout(authWsIdleTimer);
      authWsIdleTimer = setTimeout(closeAuthWs, 10 * 60 * 1000);
    }

    function ensureAuthWs(channel, token, login) {
      if (authWs && authWs.readyState === WebSocket.OPEN && authWsReady && authWsChannel === channel) {
        bumpAuthWsIdle();
        return Promise.resolve(authWs);
      }
      if (authWsConnecting && authWsChannel === channel) {
        return authWsConnecting;
      }
      closeAuthWs();
      authWsChannel = channel;

      authWsConnecting = new Promise((resolve, reject) => {
        let settled = false;
        let joined = false;
        let ws;
        try {
          ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
        } catch (e) {
          authWsConnecting = null;
          reject(new Error('Не удалось открыть WebSocket Twitch'));
          return;
        }
        authWs = ws;
        const connectTimeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            closeAuthWs();
            reject(new Error('Таймаут авторизации Twitch'));
          }
        }, 7000);

        ws.onopen = () => {
          if (authWs !== ws) return;
          ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
          ws.send(`PASS oauth:${token}`);
          ws.send(`NICK ${login || 'vkle_user'}`);
        };

        ws.onmessage = (evt) => {
          if (authWs !== ws) return;
          const lines = String(evt.data || '').split('\r\n');
          for (const line of lines) {
            if (!line) continue;
            if (line.startsWith('PING')) {
              ws.send(line.replace('PING', 'PONG'));
              continue;
            }
            if (line.includes(' NOTICE * :Login authentication failed') || line.includes(' NOTICE * :Improperly formatted auth')) {
              if (!settled) {
                settled = true;
                clearTimeout(connectTimeout);
                closeAuthWs();
                reject(new Error('AUTH_FAILED'));
              }
              return;
            }
            if (!joined && line.includes(' 001 ')) {
              joined = true;
              ws.send(`JOIN #${channel}`);
              // На всякий случай считаем соединение готовым после 001 + короткая пауза на JOIN.
              setTimeout(() => {
                if (!settled && authWs === ws && ws.readyState === WebSocket.OPEN) {
                  settled = true;
                  clearTimeout(connectTimeout);
                  authWsReady = true;
                  authWsConnecting = null;
                  bumpAuthWsIdle();
                  resolve(ws);
                }
              }, 250);
              continue;
            }
            if (!settled && joined && (line.includes(` USERSTATE #${channel}`) || line.includes(` JOIN #${channel}`))) {
              settled = true;
              clearTimeout(connectTimeout);
              authWsReady = true;
              authWsConnecting = null;
              bumpAuthWsIdle();
              resolve(ws);
              continue;
            }
            if (pendingIrcSend) {
              if (line.includes(` NOTICE #${channel} :`)) {
                const textIdx = line.indexOf(` NOTICE #${channel} :`);
                const noticeText = textIdx !== -1 ? line.slice(textIdx + ` NOTICE #${channel} :`.length) : 'Twitch отклонил сообщение';
                const p = pendingIrcSend;
                pendingIrcSend = null;
                clearTimeout(p.timer);
                p.resolve({ ok: false, error: noticeText, via: 'irc' });
              } else if (line.includes(` USERSTATE #${channel}`)) {
                const p = pendingIrcSend;
                // Даём 120 мс на случай если следом идёт NOTICE, иначе считаем доставленным.
                clearTimeout(p.timer);
                p.timer = setTimeout(() => {
                  if (pendingIrcSend === p) {
                    pendingIrcSend = null;
                    p.resolve({ ok: true, via: 'irc' });
                  }
                }, 120);
              }
            }
          }
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(connectTimeout);
            closeAuthWs();
            reject(new Error('Ошибка соединения Twitch'));
          }
        };

        ws.onclose = () => {
          if (authWs === ws) {
            authWs = null;
            authWsReady = false;
            authWsConnecting = null;
          }
          if (!settled) {
            settled = true;
            clearTimeout(connectTimeout);
            reject(new Error('Соединение Twitch закрыто'));
          }
          if (pendingIrcSend) {
            const p = pendingIrcSend;
            pendingIrcSend = null;
            clearTimeout(p.timer);
            p.resolve({ ok: false, error: 'Соединение Twitch разорвано', via: 'irc' });
          }
        };
      });

      return authWsConnecting;
    }

    async function sendViaAuthIrc(channel, text, replyMsgId) {
      const info = getTwitchSessionInfo();
      if (!info.token) return { ok: false, error: 'NO_TOKEN', via: 'irc' };

      const cleanText = String(text || '').replace(/[\r\n\0]+/g, ' ').trim();
      if (!cleanText) return { ok: false, error: 'Пустое сообщение', via: 'irc' };

      const ws = await ensureAuthWs(channel, info.token, info.login);
      bumpAuthWsIdle();

      const safeReplyId = replyMsgId && /^[a-zA-Z0-9_-]{1,64}$/.test(String(replyMsgId)) ? String(replyMsgId) : '';
      const cmd = safeReplyId
        ? `@reply-parent-msg-id=${safeReplyId} PRIVMSG #${channel} :${cleanText}`
        : `PRIVMSG #${channel} :${cleanText}`;

      return new Promise((resolve) => {
        if (pendingIrcSend) {
          clearTimeout(pendingIrcSend.timer);
          pendingIrcSend.resolve({ ok: true, via: 'irc' });
        }
        const entry = {
          resolve,
          timer: setTimeout(() => {
            if (pendingIrcSend === entry) {
              pendingIrcSend = null;
              resolve({ ok: true, via: 'irc' });
            }
          }, 550),
        };
        pendingIrcSend = entry;
        try {
          ws.send(cmd);
        } catch (e) {
          clearTimeout(entry.timer);
          pendingIrcSend = null;
          closeAuthWs();
          resolve({ ok: false, error: 'Сбой отправки в Twitch', via: 'irc' });
        }
      });
    }

    function findReactSendHandler(el) {
      if (!el) return null;
      try {
        const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
        if (!key) return null;
        let fiber = el[key];
        for (let i = 0; i < 20 && fiber; i++) {
          const props = fiber.memoizedProps;
          if (props && typeof props.onSendMessage === 'function') {
            return props.onSendMessage;
          }
          fiber = fiber.return;
        }
      } catch (e) {}
      return null;
    }

    async function sendViaSlateDom(text, replyAuthor) {
      const input = document.querySelector('[data-a-target="chat-input"]');
      const sendBtn = document.querySelector('[data-a-target="chat-send-button"]');
      if (!input || !sendBtn) {
        return { ok: false, error: 'Войдите в Twitch во вкладке Twitch', via: 'dom' };
      }
      if (document.querySelector('.chat-input [data-a-target="login-button"]')) {
        return { ok: false, error: 'Войдите в Twitch во вкладке Twitch', via: 'dom' };
      }

      const clean = String(text || '').replace(/[\r\n\0]+/g, ' ').trim();
      const finalText = replyAuthor && !clean.toLowerCase().startsWith(`@${replyAuthor.toLowerCase()}`)
        ? `@${replyAuthor} ${clean}`
        : clean;

      const onSend = findReactSendHandler(input) || findReactSendHandler(sendBtn);
      if (onSend) {
        try {
          onSend(finalText);
          return { ok: true, via: 'react' };
        } catch (e) {}
      }

      try {
        input.focus();
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(input);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        document.execCommand('insertText', false, finalText);
        if (!(input.textContent || '').includes(finalText)) {
          try {
            input.dispatchEvent(new InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: finalText,
            }));
          } catch (e) {}
        }
        await new Promise((r) => setTimeout(r, 60));
        sendBtn.click();
        return { ok: true, via: 'dom' };
      } catch (e) {
        return { ok: false, error: 'Не удалось отправить через форму Twitch', via: 'dom' };
      }
    }

    async function handleSendTwitchRequest(d) {
      const channel = (d.channel || getEmbedChannel() || '').toLowerCase();
      const text = String(d.text || '').trim();
      const replyMsgId = d.replyMsgId || '';
      const replyAuthor = d.replyAuthor || '';
      const reqId = d.reqId;

      if (!channel || !text) {
        postToParent({ type: 'vkle:send-twitch-result', reqId, ok: false, error: 'Пустое сообщение' });
        return;
      }

      try {
        const res = await sendViaAuthIrc(channel, text, replyMsgId);
        if (res.ok) {
          postToParent({ type: 'vkle:send-twitch-result', reqId, ok: true, via: res.via });
          return;
        }
        if (res.error !== 'NO_TOKEN' && res.error !== 'AUTH_FAILED') {
          postToParent({ type: 'vkle:send-twitch-result', reqId, ok: false, error: res.error, via: res.via });
          return;
        }
      } catch (e) {
        if (e && e.message !== 'AUTH_FAILED') {
          // Если IRC недоступен — пробуем фоллбэк через форму Twitch.
        }
      }

      const domRes = await sendViaSlateDom(text, replyAuthor);
      postToParent({ type: 'vkle:send-twitch-result', reqId, ok: domRes.ok, error: domRes.error, via: domRes.via });
    }

    let embedPaintedSent = false;
    function checkAndNotifyPainted() {
      if (embedPaintedSent) return;
      const root = document.documentElement;
      const isDark = root && root.classList.contains('tw-root--theme-dark');
      const hasChat = !!document.querySelector('.chat-room__content, [data-a-target="chat-scroller"], [data-a-target="chat-input"]');
      if (isDark && hasChat) {
        embedPaintedSent = true;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            postToParent({ type: 'vkle:embed-painted', channel: getEmbedChannel() });
            postAuthStatus();
          });
        });
      }
    }

    window.addEventListener('message', (e) => {
      if (e.origin !== PARENT_ORIGIN) return;
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'vkle:embed-settings') {
        if (typeof d.chatTimestamps === 'boolean') embedState.chatTimestamps = d.chatTimestamps;
        if (typeof d.customFontEnabled === 'boolean') embedState.customFontEnabled = d.customFontEnabled;
        if (typeof d.chatFontSize === 'number') embedState.chatFontSize = d.chatFontSize;
        if (typeof d.chatZebra === 'boolean') embedState.chatZebra = d.chatZebra;
        applyEmbedSettings();
      } else if (d.type === 'vkle:ping-auth') {
        postAuthStatus();
        if (embedPaintedSent) {
          postToParent({ type: 'vkle:embed-painted', channel: getEmbedChannel() });
        } else {
          checkAndNotifyPainted();
        }
      } else if (d.type === 'vkle:send-twitch') {
        handleSendTwitchRequest(d);
      }
    });

    function initEmbedDom() {
      injectEmbedStyles();
      applyEmbedSettings();
      scanEmbedMessages(document);
      checkAndNotifyPainted();
      postToParent({ type: 'vkle:embed-ready', channel: getEmbedChannel() });
      postAuthStatus();

      const obs = new MutationObserver((muts) => {
        if (!embedPaintedSent) checkAndNotifyPainted();
        for (const m of muts) {
          if (m.type === 'attributes') continue;
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.classList && node.classList.contains('vkle-tw-ts')) continue;
            if (node.matches && node.matches('.chat-line__message, [data-a-target="chat-line-message"], .seventv-message')) {
              stampTwitchEmbedMsg(node);
            } else {
              const p = node.closest ? node.closest('.chat-line__message, [data-a-target="chat-line-message"], .seventv-message') : null;
              if (p) stampTwitchEmbedMsg(p);
              else scanEmbedMessages(node);
            }
          }
        }
      });
      if (document.documentElement) {
        obs.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class'],
        });
      }

      // Страховка на случай, если Twitch изменит класс темы: через 2.5 с после DOMContentLoaded всё равно показываем.
      setTimeout(() => {
        if (!embedPaintedSent) {
          embedPaintedSent = true;
          postToParent({ type: 'vkle:embed-painted', channel: getEmbedChannel() });
        }
        postAuthStatus();
      }, 2500);
    }

    // Внедряем тёмный фон немедленно на document-start, чтобы браузер не нарисовал ни одного белого кадра.
    injectEmbedStyles();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initEmbedDom, { once: true });
    } else {
      initEmbedDom();
    }
    return;
  }

  const PANEL_ID = 'vk-lag-monitor-badge';
  const MENU_ID = 'vk-live-enhancer-menu';
  const STYLE_ID = 'vk-lag-monitor-style';
  const TWITCH_OVERLAY_ID = 'vkle-twitch-overlay';
  const STORAGE_SETTINGS_KEY = 'vkle_settings_v1';
  const STORAGE_AUDIO_KEY = 'vkle_audio_channels_v1';
  const STORAGE_TWITCH_KEY = 'vkle_twitch_channels_v1';
  const LEGACY_COMPRESSOR_KEY = 'vkle_compressor_channels_v1';
  const LEGACY_AUTO_KEY = 'vklm_auto_enabled';
  const AUDIO_CHANNELS_MAX = 300;
  const TWITCH_CHANNELS_MAX = 300;
  const MULTICHAT_MAX_MESSAGES = 250;
  const BONUS_CLAIM_COOLDOWN_MS = 5000;

  // Потолок адекватности: выше него лаг всё равно нечитаем для человека (и во
  // время ресинка плеер иногда на мгновение отдаёт в liveLatency$ совсем дикие
  // значения вроде общего времени стрима) - в обоих случаях показываем просто
  // ">60", без разницы, 61 там на самом деле или 38000.
  const LAG_DISPLAY_CAP = 60;
  // Значения выше часа - почти наверняка артефакт ресинка (длина стрима вместо лага),
  // на них авторелоад не триггерим.
  const LAG_SANITY_MAX = 3600;

  // Параметры умного автодогона:
  const TARGET_OFFSET_MIN_LIMIT_MS = 1400;
  const TARGET_OFFSET_MAX_MS = 6000;
  const TARGET_OFFSET_DEVIATION_MIN_MS = 300;
  const STALL_BUMP_MS = 500;
  const STALL_RELAX_MS = 150;
  const STALL_RELAX_BASE_MS = 45000;
  const STALL_RELAX_MAX_MS = 300000;
  // Держим ускорение строго в пределах манифеста VK (<PlaybackRate min="0.9" max="1.1"/>),
  // и включаем >0.05 только при запасе буфера > цели + deviation + 600 мс, чтобы при
  // просадке буфера между тиками движок VK никогда не сбрасывал скорость в 0.85x.
  const CATCHUP_SPEEDUP_NORMAL = 0.08; // 1.08x при небольшом отставании
  const CATCHUP_SPEEDUP_FAST = 0.10;   // 1.10x при лаге > 6 с
  const CATCHUP_SLOWDOWN = 0.05;       // 0.95x при обычной просадке буфера
  const CATCHUP_SLOWDOWN_EMERGENCY = 0.10; // 0.90x анти-фриз при критически малом буфере
  const CATCHUP_FAST_CUSHION_MS = 600;

  // Параметры авторелоада.
  const AUTO_RELOAD_CONFIRM_TICKS = 3; // 3 сек подряд выше порога (отсекаем разовые скачки)
  const AUTO_RELOAD_COOLDOWN_MS = 15000;
  const RELOAD_LIVE_PREVIEW_MS = 5000; // 5 с после релоада показываем лаг каждую секунду без 5с-холда

  // Параметры умного CDN-фейловера.
  const CDN_STALL_WINDOW_MS = 45000;      // окно подсчёта сталлов (45 с)
  const CDN_STALL_THRESHOLD = 3;          // >= 3 сталлов за окно -> смена CDN
  const CDN_STALL_DEBOUNCE_MS = 5000;     // не чаще 1 зачёта в 5 с
  const CDN_AUTO_SWITCH_COOLDOWN_MS = 60000;
  const CDN_BAD_TTL_MS = 10 * 60 * 1000;  // ЧС плохого CDN на 10 мин
  const CDN_MAX_AUTO_SWITCHES = 3;        // лимит авто-переключений (защита, если упал ингест стримера)
  const CDN_PROBE_TIMEOUT_MS = 3500;

  // Максимум записей в кэше таймстампов сообщений чата.
  const CHAT_TS_CACHE_MAX = 2000;

  const QUALITY_OPTIONS = [
    { value: 'max', label: 'Макс' },
    { value: '2160', label: '2160p' },
    { value: '1440', label: '1440p' },
    { value: '1080', label: '1080p' },
    { value: '720', label: '720p' },
    { value: '480', label: '480p' },
    { value: '360', label: '360p' },
    { value: '240', label: '240p' },
    { value: 'auto', label: 'Как на сайте' },
  ];
  const VALID_QUALITY_VALUES = new Set(QUALITY_OPTIONS.map((o) => o.value));

  const SETTINGS_SCHEMA_VERSION = 9;
  const DEFAULT_SETTINGS = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    lowLatency: true,
    antiLag: true,
    antiStutterSlowdown: true,
    targetOffsetMs: 4000,
    autoReload: true,
    reloadThresholdS: 10,
    autoSwitchCdn: true,
    preferredQuality: 'max',
    lagDisplayIntervalS: 5,
    autoClaimPoints: true,
    chatTimestamps: true,
    customFontEnabled: true,
    chatFontSize: 14,
    chatZebra: true,
    hideNoiseMaster: true,
    hideWelcome: true,
    hideNewMember: true,
    hidePinned: true,
    hideMarkedHeader: false,
  };

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function loadSettings() {
    const out = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const schema = parsed.schemaVersion || 1;
        if (typeof parsed.lowLatency === 'boolean') out.lowLatency = parsed.lowLatency;
        if (typeof parsed.antiLag === 'boolean') out.antiLag = parsed.antiLag;
        if (typeof parsed.antiStutterSlowdown === 'boolean') out.antiStutterSlowdown = parsed.antiStutterSlowdown;
        if (typeof parsed.autoReload === 'boolean') out.autoReload = parsed.autoReload;
        if (typeof parsed.autoSwitchCdn === 'boolean') out.autoSwitchCdn = parsed.autoSwitchCdn;
        if (typeof parsed.preferredQuality === 'string' && VALID_QUALITY_VALUES.has(parsed.preferredQuality)) {
          out.preferredQuality = parsed.preferredQuality;
        } else if (typeof parsed.maxQuality === 'boolean') {
          out.preferredQuality = parsed.maxQuality ? 'max' : 'auto';
        }
        if (typeof parsed.autoClaimPoints === 'boolean') out.autoClaimPoints = parsed.autoClaimPoints;
        if (typeof parsed.chatTimestamps === 'boolean') out.chatTimestamps = parsed.chatTimestamps;
        if (typeof parsed.customFontEnabled === 'boolean') out.customFontEnabled = parsed.customFontEnabled;
        if (typeof parsed.chatZebra === 'boolean') {
          out.chatZebra = schema < 4 && parsed.chatZebra === false ? true : parsed.chatZebra;
        }
        if (schema >= 5) {
          if (typeof parsed.hideNoiseMaster === 'boolean') out.hideNoiseMaster = parsed.hideNoiseMaster;
          if (typeof parsed.hideWelcome === 'boolean') out.hideWelcome = parsed.hideWelcome;
          if (typeof parsed.hideNewMember === 'boolean') out.hideNewMember = parsed.hideNewMember;
          if (typeof parsed.hidePinned === 'boolean') {
            out.hidePinned = schema < 9 && parsed.hidePinned === false ? true : parsed.hidePinned;
          }
          if (typeof parsed.hideMarkedHeader === 'boolean') out.hideMarkedHeader = parsed.hideMarkedHeader;
        } else if (parsed.hideChatNoise === true) {
          // Миграция с общего hideChatNoise (v6.7–6.8): если был включён, сохраняем все 3 пункта
          out.hideNoiseMaster = true;
          out.hideWelcome = true;
          out.hideNewMember = true;
          out.hidePinned = true;
        }
        // Миграция дефолта 1.8 с -> 4.0 с со схемы v1 (6.3), если пользователь не менял цель вручную
        const rawTarget = schema < 2 && parsed.targetOffsetMs === 1800
          ? DEFAULT_SETTINGS.targetOffsetMs
          : parsed.targetOffsetMs;
        out.targetOffsetMs = Math.round(clampNum(rawTarget, TARGET_OFFSET_MIN_LIMIT_MS, TARGET_OFFSET_MAX_MS, out.targetOffsetMs) / 100) * 100;
        out.reloadThresholdS = Math.round(clampNum(parsed.reloadThresholdS, 6, 30, out.reloadThresholdS));
        out.lagDisplayIntervalS = parsed.lagDisplayIntervalS === 1 ? 1 : 5;
        out.chatFontSize = Math.round(clampNum(parsed.chatFontSize, 11, 22, out.chatFontSize));
      } else {
        const legacy = localStorage.getItem(LEGACY_AUTO_KEY);
        if (legacy === '0') {
          out.antiLag = false;
          out.autoReload = false;
        }
      }
    } catch (e) {}
    return out;
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {}
  }

  // Постримовое (per-channel) хранение аудио-настроек (компрессор + усиление голоса).
  // По умолчанию оба выключены, мигрирует старый vkle_compressor_channels_v1.
  const DEFAULT_CHANNEL_AUDIO = {
    compressor: false,
    voiceBoost: false,
    voiceStrength: 'soft', // 'soft' | 'strong'
  };

  function getChannelKey() {
    const seg = (location.pathname || '').split('/').filter(Boolean)[0];
    return seg ? seg.toLowerCase() : null;
  }

  function normalizeChannelAudio(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_CHANNEL_AUDIO };
    return {
      compressor: !!raw.compressor,
      voiceBoost: !!raw.voiceBoost,
      voiceStrength: raw.voiceStrength === 'strong' ? 'strong' : 'soft',
    };
  }

  function loadAudioMap() {
    const result = {};
    try {
      const raw = localStorage.getItem(STORAGE_AUDIO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            result[k] = normalizeChannelAudio(v);
          }
          return result;
        }
      }
      // Плавная миграция со старого per-channel ключа компрессора (v6.7–6.11)
      const legacyRaw = localStorage.getItem(LEGACY_COMPRESSOR_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
          for (const [k, v] of Object.entries(legacy)) {
            if (v) result[k] = { ...DEFAULT_CHANNEL_AUDIO, compressor: true };
          }
        }
      }
    } catch (e) {}
    return result;
  }

  function saveAudioMap(map) {
    try {
      const keys = Object.keys(map);
      if (keys.length > AUDIO_CHANNELS_MAX) {
        const trimmed = {};
        for (const k of keys.slice(keys.length - AUDIO_CHANNELS_MAX)) trimmed[k] = map[k];
        localStorage.setItem(STORAGE_AUDIO_KEY, JSON.stringify(trimmed));
      } else {
        localStorage.setItem(STORAGE_AUDIO_KEY, JSON.stringify(map));
      }
    } catch (e) {}
  }

  let channelAudioMap = loadAudioMap();

  function getChannelAudio() {
    const ch = getChannelKey();
    if (!ch || !channelAudioMap[ch]) return { ...DEFAULT_CHANNEL_AUDIO };
    return normalizeChannelAudio(channelAudioMap[ch]);
  }

  function updateChannelAudio(patch) {
    const ch = getChannelKey();
    if (!ch) return;
    const next = normalizeChannelAudio({ ...getChannelAudio(), ...patch });
    delete channelAudioMap[ch];
    if (next.compressor || next.voiceBoost || next.voiceStrength !== 'soft') {
      channelAudioMap[ch] = next;
    }
    saveAudioMap(channelAudioMap);
  }

  // Постримовое (per-channel) хранение привязки чата Twitch: { channel: 'chipaev13', mode: 'off' | 'merged' | 'embed' }
  const DEFAULT_CHANNEL_TWITCH = {
    channel: '',
    mode: 'off', // 'off' | 'merged' | 'embed'
  };
  const VALID_TWITCH_MODES = new Set(['off', 'merged', 'embed']);

  function normalizeTwitchChannel(input) {
    if (!input) return '';
    let s = String(input).trim();
    const urlMatch = s.match(/(?:twitch\.tv\/)([a-zA-Z0-9_]{1,25})/i);
    if (urlMatch) s = urlMatch[1];
    s = s.replace(/^[@#]+/, '').trim().toLowerCase();
    return /^[a-z0-9_]{1,25}$/.test(s) ? s : '';
  }

  function normalizeChannelTwitch(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_CHANNEL_TWITCH };
    const channel = normalizeTwitchChannel(raw.channel);
    const mode = VALID_TWITCH_MODES.has(raw.mode) ? raw.mode : 'off';
    return { channel, mode: channel ? mode : 'off' };
  }

  function loadTwitchMap() {
    const result = {};
    try {
      const raw = localStorage.getItem(STORAGE_TWITCH_KEY);
      if (!raw) return result;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          const norm = normalizeChannelTwitch(v);
          if (norm.channel) result[k] = norm;
        }
      }
    } catch (e) {}
    return result;
  }

  function saveTwitchMap(map) {
    try {
      const keys = Object.keys(map);
      if (keys.length > TWITCH_CHANNELS_MAX) {
        const trimmed = {};
        for (const k of keys.slice(keys.length - TWITCH_CHANNELS_MAX)) trimmed[k] = map[k];
        localStorage.setItem(STORAGE_TWITCH_KEY, JSON.stringify(trimmed));
      } else {
        localStorage.setItem(STORAGE_TWITCH_KEY, JSON.stringify(map));
      }
    } catch (e) {}
  }

  let channelTwitchMap = loadTwitchMap();

  function getChannelTwitch() {
    const ch = getChannelKey();
    if (!ch || !channelTwitchMap[ch]) return { ...DEFAULT_CHANNEL_TWITCH };
    return normalizeChannelTwitch(channelTwitchMap[ch]);
  }

  function updateChannelTwitch(patch) {
    const ch = getChannelKey();
    if (!ch) return;
    const prev = getChannelTwitch();
    const next = normalizeChannelTwitch({ ...prev, ...patch });
    delete channelTwitchMap[ch];
    if (next.channel) {
      channelTwitchMap[ch] = next;
    }
    saveTwitchMap(channelTwitchMap);
  }

  function getSuggestedTwitchName() {
    const ch = getChannelKey();
    if (!ch || /^channel\d+$/i.test(ch)) return '';
    return normalizeTwitchChannel(ch);
  }

  let settings = loadSettings();

  function applyDocumentSettings() {
    const root = document.documentElement;
    const noiseOn = !!settings.hideNoiseMaster;
    root.classList.toggle('vklm-ts-enabled', !!settings.chatTimestamps);
    root.classList.toggle('vklm-custom-font', !!settings.customFontEnabled);
    root.classList.toggle('vklm-chat-zebra', !!settings.chatZebra);
    root.classList.toggle('vklm-hide-welcome', noiseOn && !!settings.hideWelcome);
    root.classList.toggle('vklm-hide-new-member', noiseOn && !!settings.hideNewMember);
    root.classList.toggle('vklm-hide-pinned', noiseOn && !!settings.hidePinned);
    root.classList.toggle('vklm-hide-marked-header', noiseOn && !!settings.hideMarkedHeader);
    root.style.setProperty('--vklm-chat-font-size', `${settings.chatFontSize}px`);
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${PANEL_ID} {
        display: inline-flex;
        align-items: center;
        height: 30px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.08);
        font: 12px/1 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        color: #fff;
        user-select: none;
        white-space: nowrap;
        flex: none;
        opacity: 1;
        transition: opacity 0.2s ease;
        overflow: hidden;
      }
      #${PANEL_ID}[data-kind="floating"] {
        position: fixed;
        z-index: 2147483646;
        background: rgba(20, 20, 20, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.15);
      }
      #${PANEL_ID}.vklm-idle-hidden {
        opacity: 0;
        pointer-events: none;
      }
      #${PANEL_ID} .vklm-main {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 100%;
        padding: 0 8px 0 10px;
        cursor: pointer;
      }
      #${PANEL_ID} .vklm-main:hover,
      #${PANEL_ID} .vklm-gear:hover,
      #${PANEL_ID} .vklm-gear.vklm-gear-open {
        background: rgba(255, 255, 255, 0.14);
      }
      #${PANEL_ID} .vklm-gear {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 100%;
        padding: 0 7px;
        border-left: 1px solid rgba(255, 255, 255, 0.1);
        cursor: pointer;
        opacity: 0.78;
        font-size: 13px;
      }
      #${PANEL_ID} .vklm-gear:hover,
      #${PANEL_ID} .vklm-gear.vklm-gear-open {
        opacity: 1;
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
        color: rgba(255, 255, 255, 0.32);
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

      /* Поповер настроек VK Video Live Enhancer */
      #${MENU_ID} {
        position: fixed;
        z-index: 2147483647;
        width: 284px;
        max-height: calc(100vh - 24px);
        overflow-y: auto;
        padding: 12px;
        border-radius: 10px;
        background: #1d1e22;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
        font: 13px/1.35 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        color: #f0f2f5;
        user-select: none;
        box-sizing: border-box;
      }
      #${MENU_ID} .vkle-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 8px;
        margin-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      #${MENU_ID} .vkle-title {
        font-weight: 600;
        font-size: 13px;
        color: #fff;
      }
      #${MENU_ID} .vkle-reset {
        background: none;
        border: none;
        color: rgba(255, 255, 255, 0.5);
        font-size: 11px;
        cursor: pointer;
        padding: 2px 5px;
        border-radius: 4px;
      }
      #${MENU_ID} .vkle-reset:hover {
        color: #fff;
        background: rgba(255, 255, 255, 0.08);
      }
      #${MENU_ID} .vkle-section-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 2px;
        margin-top: 2px;
        cursor: pointer;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.52);
        border-radius: 4px;
      }
      #${MENU_ID} .vkle-section-head:hover {
        color: rgba(255, 255, 255, 0.85);
        background: rgba(255, 255, 255, 0.04);
      }
      #${MENU_ID} .vkle-section-body {
        padding: 2px 0 4px 0;
      }
      #${MENU_ID} .vkle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 5px 0;
      }
      #${MENU_ID} .vkle-group-toggle {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        cursor: pointer;
        flex: 1;
        min-width: 0;
      }
      #${MENU_ID} .vkle-group-toggle:hover {
        color: #fff;
      }
      #${MENU_ID} .vkle-caret {
        display: inline-block;
        width: 11px;
        font-size: 10px;
        opacity: 0.65;
        text-align: center;
        flex: none;
      }
      #${MENU_ID} .vkle-count {
        font-size: 10px;
        padding: 1px 5px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.1);
        color: rgba(255, 255, 255, 0.72);
        font-variant-numeric: tabular-nums;
      }
      #${MENU_ID} .vkle-tree {
        margin: 1px 0 4px 5px;
        padding-left: 10px;
        border-left: 1px solid rgba(255, 255, 255, 0.12);
      }
      #${MENU_ID} .vkle-tree.vkle-disabled {
        opacity: 0.42;
        pointer-events: none;
      }
      #${MENU_ID} .vkle-subrow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 3px 0;
        font-size: 12px;
        color: rgba(255, 255, 255, 0.75);
      }
      #${MENU_ID} .vkle-subrow.vkle-disabled {
        opacity: 0.4;
        pointer-events: none;
      }
      #${MENU_ID} .vkle-sep {
        height: 1px;
        background: rgba(255, 255, 255, 0.08);
        margin: 6px 0;
      }
      #${MENU_ID} .vkle-switch {
        position: relative;
        width: 34px;
        height: 19px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.18);
        cursor: pointer;
        flex: none;
        transition: background 0.15s ease;
        border: none;
        padding: 0;
      }
      #${MENU_ID} .vkle-switch::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        background: #fff;
        transition: transform 0.15s ease;
      }
      #${MENU_ID} .vkle-switch[aria-checked="true"] {
        background: #3d8bfd;
      }
      #${MENU_ID} .vkle-switch[aria-checked="true"]::after {
        transform: translateX(15px);
      }
      #${MENU_ID} .vkle-stepper {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #${MENU_ID} .vkle-step-btn {
        width: 24px;
        height: 22px;
        border-radius: 5px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #fff;
        font-size: 13px;
        line-height: 1;
        cursor: pointer;
        padding: 0;
      }
      #${MENU_ID} .vkle-step-btn:hover {
        background: rgba(255, 255, 255, 0.16);
      }
      #${MENU_ID} .vkle-step-val {
        min-width: 44px;
        text-align: center;
        font-variant-numeric: tabular-nums;
        color: #fff;
        font-weight: 500;
      }
      #${MENU_ID} .vkle-seg {
        display: inline-flex;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.08);
        padding: 2px;
        gap: 2px;
      }
      #${MENU_ID} .vkle-seg-btn {
        border: none;
        background: transparent;
        color: rgba(255, 255, 255, 0.65);
        font-size: 11px;
        padding: 3px 8px;
        border-radius: 4px;
        cursor: pointer;
      }
      #${MENU_ID} .vkle-seg-btn.vkle-seg-active {
        background: #3d8bfd;
        color: #fff;
        font-weight: 600;
      }
      #${MENU_ID} .vkle-select {
        background: #2a2c32;
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 6px;
        padding: 3px 6px;
        font: 12px/1.2 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        cursor: pointer;
        outline: none;
      }
      #${MENU_ID} .vkle-select:hover,
      #${MENU_ID} .vkle-select:focus {
        border-color: #3d8bfd;
      }
      #${MENU_ID} .vkle-select option {
        background: #1d1e22;
        color: #fff;
      }
      #${MENU_ID} .vkle-action-btn {
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.08);
        color: #fff;
        font-size: 11px;
        line-height: 1.2;
        padding: 4px 8px;
        border-radius: 6px;
        cursor: pointer;
        flex: none;
        white-space: nowrap;
      }
      #${MENU_ID} .vkle-action-btn:hover:not(:disabled) {
        background: #3d8bfd;
        border-color: #3d8bfd;
      }
      #${MENU_ID} .vkle-action-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }
      #${MENU_ID} .vkle-cdn-info {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      #${MENU_ID} .vkle-input-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 0 5px 0;
      }
      #${MENU_ID} .vkle-input {
        flex: 1;
        min-width: 0;
        height: 26px;
        padding: 0 8px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #2a2c32;
        color: #fff;
        font: 12px/1 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        outline: none;
        box-sizing: border-box;
      }
      #${MENU_ID} .vkle-input:focus {
        border-color: #9146ff;
      }
      #${MENU_ID} .vkle-tw-status {
        font-size: 11px;
        color: rgba(255, 255, 255, 0.56);
        padding: 2px 0 4px 0;
        display: flex;
        align-items: center;
        gap: 5px;
      }
      #${MENU_ID} .vkle-tw-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        flex: none;
        background: #777;
      }
      #${MENU_ID} .vkle-tw-dot.ok { background: #3fd15e; }
      #${MENU_ID} .vkle-tw-dot.warn { background: #ffb020; }
      #${MENU_ID} .vkle-tw-dot.err { background: #ff4d4f; }
      #${MENU_ID} .vkle-status {
        margin-top: 8px;
        padding-top: 7px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 11px;
        color: rgba(255, 255, 255, 0.52);
        font-variant-numeric: tabular-nums;
      }

      /* Inline-таймстампы ЧЧ:ММ:СС: перенос второй строки идёт от левого края под временем */
      html.vklm-ts-enabled [data-test-id="ChatMessage:root"] [class*="ChatMessage_publishTime_"] {
        display: none !important;
      }
      html:not(.vklm-ts-enabled) .vklm-chat-ts {
        display: none !important;
      }
      .vklm-chat-ts {
        display: inline;
        margin-right: 6px;
        font-size: 0.86em;
        color: #adadb8;
        font-variant-numeric: tabular-nums;
        user-select: none;
        white-space: nowrap;
      }

      /* Единый стиль чата VK в духе Twitch (фон #18181b, шрифт Inter/Roobert, жирные ники, плотные строки) */
      [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"] {
        background: #18181b !important;
        font-family: Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif !important;
        color: #efeff1 !important;
      }
      [data-test-id="chatContainer"] [data-test-id="ChatMessage:root"] {
        padding: 5px 14px !important;
        transition: background 0.1s ease;
      }
      [data-test-id="chatContainer"] [data-test-id="ChatMessage:root"]:hover {
        background: rgba(255, 255, 255, 0.05) !important;
      }
      [data-test-id="chatContainer"] [data-test-id="ChatMessage:root"] [class*="ChatMessage_message_"] {
        padding: 0 !important;
      }
      [data-test-id="chatContainer"] [data-test-id="ChatMessage:root"] [class*="ChatMessageAuthorPanel_name_"] {
        font-weight: 700 !important;
      }
      [data-test-id="chatContainer"] [data-test-id="ChatMessage:root"] [class*="BlockRenderer_markup_"] {
        color: #efeff1 !important;
        font-weight: 400 !important;
      }
      [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"]::-webkit-scrollbar,
      #${TWITCH_OVERLAY_ID} .vkle-mc-list::-webkit-scrollbar {
        width: 6px;
      }
      [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"]::-webkit-scrollbar-thumb,
      #${TWITCH_OVERLAY_ID} .vkle-mc-list::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.18);
        border-radius: 3px;
      }

      /* Оверрайд размера шрифта чата (перекрывает встроенное меню 12/13/15/17/20 сайта) */
      html.vklm-custom-font [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"] {
        font-size: var(--vklm-chat-font-size, 14px) !important;
      }
      html.vklm-custom-font [data-test-id="ChatMessage:root"],
      html.vklm-custom-font [data-test-id="ChatMessage:root"] [data-role="messageMainContent"],
      html.vklm-custom-font [data-test-id="ChatMessage:root"] [class*="ChatMessageAuthorPanel_name_"],
      html.vklm-custom-font [data-test-id="ChatMessage:root"] [class*="BlockRenderer_markup_"],
      html.vklm-custom-font [data-test-id="ChatMessage:root"] [class*="ChatMessage_newMemberTitle_"],
      html.vklm-custom-font [data-test-id="chatContainer"] [class*="ChatSystemMessage_root_"] {
        font-size: var(--vklm-chat-font-size, 14px) !important;
        line-height: 1.43 !important;
      }
      html.vklm-custom-font [data-test-id="ChatMessage:root"] .vklm-chat-ts {
        font-size: 0.86em !important;
        line-height: 1.43 !important;
      }

      /* Гранулярный фильтр шума в чате */
      html.vklm-hide-welcome [data-test-id="chatContainer"] [class*="ChatSystemMessage_root_"],
      html.vklm-hide-welcome [data-test-id="chatContainer"] [class*="MessagesList_infoMessage_"] {
        display: none !important;
      }
      html.vklm-hide-new-member [data-test-id="chatContainer"] [class*="ChatMessage_newMemberTitle_"] {
        display: none !important;
      }
      html.vklm-hide-pinned [data-test-id="chatContainer"] [class*="ChatPinned_root_"] {
        display: none !important;
      }
      html.vklm-hide-marked-header [data-test-id="chatContainer"] [class*="ChatMessage_markedMessage_"] {
        display: none !important;
      }

      /* «Зебра» + тонкий разделитель сообщений чата */
      html.vklm-chat-zebra [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"] > div > div:has([data-test-id="ChatMessage:root"]) {
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      }
      html.vklm-chat-zebra [data-test-id="chatContainer"] [class*="ChatBoxBase_root_"] > div > div:nth-child(even) [data-test-id="ChatMessage:root"] {
        background: rgba(255, 255, 255, 0.03);
      }

      /* Интеграция чата Twitch (единый стиль Twitch + свой акцентный цвет на каждую вкладку) */
      [data-test-id="chatContainer"].vkle-has-twitch {
        position: relative !important;
      }
      #${TWITCH_OVERLAY_ID} {
        position: absolute;
        inset: 0;
        z-index: 25;
        pointer-events: none;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-bar {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: 30px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 0 8px;
        background: #18181b;
        border-bottom: 2px solid #9146ff;
        font: 11px/1 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        color: #adadb8;
        pointer-events: auto;
        box-sizing: border-box;
        z-index: 3;
        transition: border-color 0.15s ease;
      }
      #${TWITCH_OVERLAY_ID}[data-active-view="embed"] .vkle-chat-bar {
        border-bottom-color: #9146ff;
      }
      #${TWITCH_OVERLAY_ID}[data-active-view="merged"] .vkle-chat-bar {
        border-bottom-color: #1b7a40;
      }
      #${TWITCH_OVERLAY_ID}[data-active-view="vk"] .vkle-chat-bar {
        border-bottom-color: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tabs {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab {
        border: none;
        background: transparent;
        color: #adadb8;
        font: 11px/1 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        padding: 4px 8px;
        border-radius: 5px;
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab:hover {
        color: #efeff1;
        background: rgba(255, 255, 255, 0.08);
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab.active {
        color: #fff;
        font-weight: 600;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab[data-view="merged"].active {
        background: #156534;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab[data-view="embed"].active {
        background: #9146ff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-chat-tab[data-view="vk"].active {
        background: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-bar-meta {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        color: #adadb8;
      }
      #${TWITCH_OVERLAY_ID} .vkle-bar-chan {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 110px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-tw-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        flex: none;
        background: #777;
      }
      #${TWITCH_OVERLAY_ID} .vkle-tw-dot.ok { background: #3fd15e; }
      #${TWITCH_OVERLAY_ID} .vkle-tw-dot.warn { background: #ffb020; }
      #${TWITCH_OVERLAY_ID} .vkle-tw-dot.err { background: #ff4d4f; }
      #${TWITCH_OVERLAY_ID} .vkle-multichat-wrap {
        position: absolute;
        top: 30px;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 2;
        background: #18181b;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-list-wrap {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-list {
        flex: 1;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 4px 0;
        font-family: Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        font-size: 13px;
        line-height: 1.43;
        color: #efeff1;
        word-break: break-word;
      }
      html.vklm-custom-font #${TWITCH_OVERLAY_ID} .vkle-mc-list {
        font-size: var(--vklm-chat-font-size, 14px) !important;
        line-height: 1.43 !important;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-row {
        position: relative;
        padding: 5px 32px 5px 14px;
        transition: background 0.1s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-row:hover {
        background: rgba(255, 255, 255, 0.05) !important;
      }
      html.vklm-chat-zebra #${TWITCH_OVERLAY_ID} .vkle-mc-row {
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      }
      html.vklm-chat-zebra #${TWITCH_OVERLAY_ID} .vkle-mc-row:nth-child(even) {
        background: rgba(255, 255, 255, 0.03);
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-row.vkle-mc-sys {
        font-size: 11px;
        color: #adadb8;
        padding: 4px 14px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-row.vkle-mc-action .vkle-mc-body {
        font-style: italic;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-ref {
        font-size: 0.82em;
        line-height: 1.3;
        color: #9e9ea8;
        margin-bottom: 2px;
        padding-left: 6px;
        border-left: 2px solid rgba(255, 255, 255, 0.22);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-btn {
        position: absolute;
        top: 50%;
        right: 6px;
        transform: translateY(-50%);
        width: 24px;
        height: 24px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 5px;
        background: rgba(31, 31, 35, 0.94);
        color: #c8c8d0;
        cursor: pointer;
        opacity: 0;
        pointer-events: none;
        padding: 0;
        transition: opacity 0.1s ease, background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-row:hover .vkle-mc-reply-btn,
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-btn:focus-visible {
        opacity: 1;
        pointer-events: auto;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.28);
        color: #fff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-plat-ico {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        vertical-align: -2px;
        margin-right: 4px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-tw-badge {
        display: inline-block;
        font-size: 9px;
        font-weight: 700;
        line-height: 1;
        padding: 2px 3px;
        border-radius: 3px;
        margin-right: 4px;
        vertical-align: 1px;
        color: #fff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-tw-badge.b-broadcaster { background: #e91916; }
      #${TWITCH_OVERLAY_ID} .vkle-tw-badge.b-mod { background: #00ad03; }
      #${TWITCH_OVERLAY_ID} .vkle-tw-badge.b-vip { background: #e005b9; }
      #${TWITCH_OVERLAY_ID} .vkle-tw-badge.b-sub { background: #772ce8; }
      #${TWITCH_OVERLAY_ID} .vkle-mc-author {
        font-weight: 700;
        margin-right: 4px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-body {
        color: #efeff1;
        font-weight: 400;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-author [class*="ChatBadge_root_"] {
        display: inline-flex;
        vertical-align: -2px;
        margin-right: 3px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-tw-emote {
        height: 1.55em;
        width: auto;
        vertical-align: middle;
        margin: -3px 1px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-pause-btn {
        position: absolute;
        left: 50%;
        bottom: 10px;
        transform: translateX(-50%);
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(24, 24, 27, 0.94);
        color: #efeff1;
        font-size: 11px;
        padding: 5px 11px;
        border-radius: 14px;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
        display: none;
        z-index: 2;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-pause-btn.show {
        display: inline-block;
      }

      /* Единое поле ввода мультичата */
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer {
        flex: none;
        padding: 8px 10px 9px 10px;
        background: #18181b;
        border-top: 1px solid rgba(255, 255, 255, 0.09);
        font-family: Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-bar {
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 8px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
        border-left: 3px solid #9146ff;
        font-size: 11px;
        line-height: 1.3;
        color: #d8d8e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-bar.show {
        display: flex;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-bar[data-platform="vk"] {
        border-left-color: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-bar[data-platform="twitch"] {
        border-left-color: #9146ff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-text {
        min-width: 0;
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-close {
        border: none;
        background: transparent;
        color: #adadb8;
        font-size: 14px;
        line-height: 1;
        padding: 2px 4px;
        border-radius: 4px;
        cursor: pointer;
        flex: none;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-reply-close:hover {
        color: #fff;
        background: rgba(255, 255, 255, 0.1);
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-notice {
        display: none;
        font-size: 11px;
        line-height: 1.3;
        padding: 4px 8px;
        border-radius: 5px;
        background: rgba(255, 77, 79, 0.16);
        border: 1px solid rgba(255, 77, 79, 0.35);
        color: #ffb3b4;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-notice.show {
        display: block;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-notice.info {
        background: rgba(255, 176, 32, 0.14);
        border-color: rgba(255, 176, 32, 0.35);
        color: #ffd685;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-input-row {
        display: flex;
        align-items: flex-end;
        gap: 6px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-input {
        flex: 1;
        min-width: 0;
        min-height: 34px;
        max-height: 76px;
        padding: 7px 10px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #232328;
        color: #efeff1;
        font: 13px/1.35 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        resize: none;
        outline: none;
        box-sizing: border-box;
        overflow-y: auto;
        transition: border-color 0.14s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-input::placeholder {
        color: #848494;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="twitch"] .vkle-mc-input:focus {
        border-color: #9146ff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="vk"] .vkle-mc-input:focus {
        border-color: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-send-btn {
        height: 34px;
        min-width: 34px;
        padding: 0 10px;
        border: none;
        border-radius: 6px;
        color: #fff;
        font: 600 12px/1 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        cursor: pointer;
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.14s ease, opacity 0.14s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="twitch"] .vkle-mc-send-btn {
        background: #9146ff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="twitch"] .vkle-mc-send-btn:hover:not(:disabled) {
        background: #772ce8;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="vk"] .vkle-mc-send-btn {
        background: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-composer[data-target="vk"] .vkle-mc-send-btn:hover:not(:disabled) {
        background: #216ec7;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-send-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-targets {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-target-btn {
        border: none;
        background: transparent;
        color: #adadb8;
        font: 11px/1 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        padding: 4px 8px;
        border-radius: 4px;
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-target-btn:hover {
        color: #efeff1;
        background: rgba(255, 255, 255, 0.08);
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-target-btn.active {
        color: #fff;
        font-weight: 600;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-target-btn[data-target="twitch"].active {
        background: #9146ff;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-target-btn[data-target="vk"].active {
        background: #2d81e0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-auth {
        font-size: 11px;
        color: #8c8c9c;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 130px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-auth-link {
        border: none;
        background: transparent;
        color: #a970ff;
        font: 11px/1 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 4px;
      }
      #${TWITCH_OVERLAY_ID} .vkle-mc-auth-link:hover {
        color: #c59eff;
        text-decoration: underline;
      }

      /* Вкладка Twitch embed — тёмный фон + плавное появление только после отрисовки тёмной темы */
      #${TWITCH_OVERLAY_ID} .vkle-embed-wrap {
        position: absolute;
        top: 30px;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 2;
        background: #18181b;
        pointer-events: auto;
        overflow: hidden;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-wrap.vkle-embed-hidden {
        visibility: hidden;
        opacity: 0;
        pointer-events: none;
        z-index: 0;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-loader {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        background: #18181b;
        color: #adadb8;
        font: 12px/1.3 Inter, Roobert, "Helvetica Neue", Helvetica, Arial, sans-serif;
        z-index: 1;
        transition: opacity 0.18s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-loader.hidden {
        opacity: 0;
        pointer-events: none;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-spinner {
        width: 22px;
        height: 22px;
        border: 2px solid rgba(145, 70, 255, 0.28);
        border-top-color: #9146ff;
        border-radius: 50%;
        animation: vklm-spin 0.8s linear infinite;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-iframe {
        position: relative;
        z-index: 2;
        width: 100%;
        height: 100%;
        border: 0;
        display: block;
        background: #18181b;
        color-scheme: dark;
        opacity: 0;
        transition: opacity 0.18s ease;
      }
      #${TWITCH_OVERLAY_ID} .vkle-embed-iframe.vkle-embed-loaded {
        opacity: 1;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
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

  // --- Inline-таймстампы чата (00:30:43) ---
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

  // Вставляем время внутрь [data-role="messageMainContent"] первым inline-узлом перед ником,
  // чтобы длинное сообщение переносилось обратно к левому краю (под таймстамп), как на Twitch/7TV.
  function stampMessage(msgEl) {
    if (!msgEl || msgEl.nodeType !== 1) return;
    const mainContent = msgEl.querySelector('[data-role="messageMainContent"]');
    if (!mainContent) return;
    if (!mainContent.querySelector('.vklm-chat-ts')) {
      const tsEl = document.createElement('span');
      tsEl.className = 'vklm-chat-ts';
      tsEl.textContent = getMessageTimestampText(msgEl);
      mainContent.insertBefore(tsEl, mainContent.firstChild);
    }
    mirrorVkMessageToMultichat(msgEl);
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

  // --- Интеграция чата Twitch (анонимный IRC WebSocket + 7TV эмоуты + Embed iframe) ---
  const TWITCH_DEFAULT_COLORS = [
    '#ff6b6b', '#4dabf7', '#51cf66', '#ffd43b', '#cc5de8',
    '#ff922b', '#20c997', '#74c0fc', '#f06595', '#a9e34b',
    '#66d9e8', '#ffa94d', '#b197fc', '#63e6be', '#f783ac',
  ];
  const TWITCH_ICON_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="#9146ff" d="M3.1 1L1 3.8v9.8h3.4V15h1.9l1.8-1.4h2.8L15 9.8V1H3.1zm10.4 8.1l-2.1 2.1H8.2l-1.9 1.5v-1.5H3.9V2.4h9.6v6.7z"/><path fill="#9146ff" d="M10.7 4.4h1.3v3.8h-1.3zm-3.4 0h1.3v3.8H7.3z"/></svg>';
  const VK_ICON_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect width="16" height="16" rx="4" fill="#0077ff"/><path fill="#fff" d="M8.6 11.4c-3.3 0-5.2-2.2-5.3-5.9h1.7c.1 2.7 1.3 3.9 2.2 4.1V5.5h1.6v2.3c.9-.1 1.9-1.1 2.2-2.3h1.6c-.2 1.5-1.2 2.6-1.9 3 .7.3 1.8 1.3 2.2 2.9h-1.8c-.4-1.2-1.3-2.1-2.3-2.2v2.2h-.2z"/></svg>';
  const REPLY_ICON_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M6.8 3.2L2.2 7.5l4.6 4.3V9.1c3.1 0 5.3 1 6.8 3.2-.5-3.4-2.5-6.2-6.8-6.7V3.2z"/></svg>';
  const SEND_ICON_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M1.8 2.2l12.6 5.8-12.6 5.8 1.8-4.7 6.8-1.1-6.8-1.1-1.8-4.7z"/></svg>';

  let twitchWs = null;
  let twitchWsChannel = '';
  let twitchWsNick = '';
  let twitchWsState = 'off'; // 'off' | 'connecting' | 'connected' | 'reconnecting'
  let twitchReconnectTimer = null;
  let twitchReconnectDelay = 2000;
  let twitchConnectedAt = 0;
  let twitchAnnouncedChannel = '';
  let twitchViewOverride = null; // null | 'vk' (в режиме embed/merged можно временно переключиться на вкладку VK без выгрузки iframe)
  let twitchActiveChannelKey = null;
  let multichatAutoScroll = true;
  const seenVkMcIds = new Set();

  // Состояние единого ввода и ответов в мультичате.
  let mcSendTarget = 'twitch'; // 'twitch' | 'vk'
  let mcTargetBeforeReply = null;
  let mcReplyState = null; // null | { platform: 'twitch' | 'vk', msgId, author, login, preview }
  let mcSending = false;
  let mcNoticeTimer = null;
  let twitchEmbedAuth = { channel: '', loggedIn: null, login: '' }; // loggedIn: null (unknown) | true | false
  let twitchSendSeq = 0;
  const pendingTwitchSendReqs = new Map(); // reqId -> { resolve, timer }

  // Кэш 7TV-эмоутов (глобальные + по Twitch room-id).
  let sevenTvGlobalMap = null;
  let sevenTvGlobalLoading = false;
  const sevenTvChannelMaps = new Map(); // roomId -> Map(name -> url)
  const sevenTvLoadingRooms = new Set();

  function pickTwitchColor(nick) {
    let h = 0;
    for (let i = 0; i < nick.length; i++) h = (h * 31 + nick.charCodeAt(i)) | 0;
    return TWITCH_DEFAULT_COLORS[Math.abs(h) % TWITCH_DEFAULT_COLORS.length];
  }

  function extract7tvUrl(emote) {
    const host = emote?.data?.host;
    if (!host || !host.url || !Array.isArray(host.files) || !host.files.length) return '';
    const pref = host.files.find((f) => f.name === '2x.webp') ||
      host.files.find((f) => f.name === '1x.webp') ||
      host.files.find((f) => f.format === 'WEBP') ||
      host.files[0];
    const base = host.url.startsWith('//') ? `https:${host.url}` : host.url;
    return `${base}/${pref.name}`;
  }

  function load7tvGlobal() {
    if (sevenTvGlobalMap || sevenTvGlobalLoading) return;
    sevenTvGlobalLoading = true;
    fetch('https://7tv.io/v3/emote-sets/global')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const map = new Map();
        for (const em of data?.emotes || []) {
          const url = extract7tvUrl(em);
          if (em?.name && url) map.set(em.name, url);
        }
        sevenTvGlobalMap = map;
      })
      .catch(() => {})
      .finally(() => { sevenTvGlobalLoading = false; });
  }

  function load7tvChannel(roomId) {
    if (!roomId || sevenTvChannelMaps.has(roomId) || sevenTvLoadingRooms.has(roomId)) return;
    sevenTvLoadingRooms.add(roomId);
    load7tvGlobal();
    fetch(`https://7tv.io/v3/users/twitch/${encodeURIComponent(roomId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const map = new Map();
        for (const em of data?.emote_set?.emotes || []) {
          const url = extract7tvUrl(em);
          if (em?.name && url) map.set(em.name, url);
        }
        sevenTvChannelMaps.set(roomId, map);
        updateTwitchStatusUi();
      })
      .catch(() => {
        sevenTvChannelMaps.set(roomId, new Map());
      })
      .finally(() => { sevenTvLoadingRooms.delete(roomId); });
  }

  function parseIrcTags(rawTagStr) {
    const tags = {};
    if (!rawTagStr) return tags;
    for (const pair of rawTagStr.split(';')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const k = pair.slice(0, idx);
      const v = pair.slice(idx + 1)
        .replace(/\\s/g, ' ')
        .replace(/\\:/g, ';')
        .replace(/\\r/g, '\r')
        .replace(/\\n/g, '\n')
        .replace(/\\\\/g, '\\');
      tags[k] = v;
    }
    return tags;
  }

  function parseTwitchEmoteRanges(emotesTag) {
    const ranges = [];
    if (!emotesTag) return ranges;
    for (const part of emotesTag.split('/')) {
      const colon = part.indexOf(':');
      if (colon === -1) continue;
      const id = part.slice(0, colon);
      const posList = part.slice(colon + 1).split(',');
      for (const pos of posList) {
        const [s, e] = pos.split('-').map(Number);
        if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
          ranges.push({ id, start: s, end: e });
        }
      }
    }
    ranges.sort((a, b) => a.start - b.start);
    return ranges;
  }

  function parseIrcPrivmsg(line) {
    let rest = line;
    let tags = {};
    if (rest.startsWith('@')) {
      const sp = rest.indexOf(' ');
      if (sp === -1) return null;
      tags = parseIrcTags(rest.slice(1, sp));
      rest = rest.slice(sp + 1);
    }
    const privIdx = rest.indexOf(' PRIVMSG #');
    if (privIdx === -1) {
      if (rest.includes(' ROOMSTATE #') && tags['room-id']) {
        return { type: 'roomstate', roomId: tags['room-id'] };
      }
      return null;
    }
    const prefix = rest.slice(0, privIdx);
    const loginMatch = prefix.match(/^:([^!]+)!/);
    const login = loginMatch ? loginMatch[1] : '';
    const msgColon = rest.indexOf(' :', privIdx);
    if (msgColon === -1) return null;
    let text = rest.slice(msgColon + 2);
    let isAction = false;
    if (text.startsWith('\u0001ACTION ') && text.endsWith('\u0001')) {
      isAction = true;
      text = text.slice(8, -1);
    }
    return {
      type: 'privmsg',
      tags,
      login,
      displayName: tags['display-name'] || login || 'TwitchUser',
      color: tags.color || pickTwitchColor(login || tags['display-name'] || 'tw'),
      roomId: tags['room-id'] || '',
      text,
      isAction,
      emotes: parseTwitchEmoteRanges(tags.emotes),
    };
  }

  function appendTextWith7tvEmotes(parent, textSegment, roomId) {
    if (!textSegment) return;
    const chMap = roomId ? sevenTvChannelMaps.get(roomId) : null;
    if ((!chMap || !chMap.size) && (!sevenTvGlobalMap || !sevenTvGlobalMap.size)) {
      parent.appendChild(document.createTextNode(textSegment));
      return;
    }
    const tokens = textSegment.split(/(\s+)/);
    for (const tok of tokens) {
      if (!tok) continue;
      const url = (chMap && chMap.get(tok)) || (sevenTvGlobalMap && sevenTvGlobalMap.get(tok));
      if (url) {
        const img = document.createElement('img');
        img.className = 'vkle-tw-emote';
        img.src = url;
        img.alt = tok;
        img.title = tok;
        img.loading = 'lazy';
        parent.appendChild(img);
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
    }
  }

  function buildTwitchMessageBody(text, emotes, roomId) {
    const frag = document.createDocumentFragment();
    const chars = Array.from(text); // Twitch emote offsets are Unicode codepoint indices!
    if (!emotes || !emotes.length) {
      appendTextWith7tvEmotes(frag, text, roomId);
      return frag;
    }
    let cursor = 0;
    for (const em of emotes) {
      if (em.start > cursor) {
        appendTextWith7tvEmotes(frag, chars.slice(cursor, em.start).join(''), roomId);
      }
      const code = chars.slice(em.start, em.end + 1).join('');
      const img = document.createElement('img');
      img.className = 'vkle-tw-emote';
      img.src = `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(em.id)}/default/dark/1.0`;
      img.alt = code;
      img.title = code;
      img.loading = 'lazy';
      frag.appendChild(img);
      cursor = em.end + 1;
    }
    if (cursor < chars.length) {
      appendTextWith7tvEmotes(frag, chars.slice(cursor).join(''), roomId);
    }
    return frag;
  }

  function buildTwitchBadgesFragment(badgesTag) {
    const frag = document.createDocumentFragment();
    if (!badgesTag) return frag;
    const defs = [
      ['broadcaster', 'b-broadcaster', '★', 'Стример'],
      ['moderator', 'b-mod', 'M', 'Модератор'],
      ['vip', 'b-vip', 'VIP', 'VIP'],
      ['subscriber', 'b-sub', 'SUB', 'Подписчик'],
    ];
    for (const [key, cls, label, title] of defs) {
      if (badgesTag.includes(`${key}/`)) {
        const b = document.createElement('span');
        b.className = `vkle-tw-badge ${cls}`;
        b.textContent = label;
        b.title = title;
        frag.appendChild(b);
      }
    }
    return frag;
  }

  function getMultichatListEl() {
    return document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-mc-list`);
  }

  function trimAndScrollMultichat(listEl) {
    if (!listEl) return;
    while (listEl.children.length > MULTICHAT_MAX_MESSAGES) {
      listEl.removeChild(listEl.firstElementChild);
    }
    const pauseBtn = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-mc-pause-btn`);
    if (multichatAutoScroll) {
      listEl.scrollTop = listEl.scrollHeight;
      pauseBtn?.classList.remove('show');
    } else {
      pauseBtn?.classList.add('show');
    }
  }

  function appendMultichatSystemNote(text) {
    const listEl = getMultichatListEl();
    if (!listEl) return;
    const row = document.createElement('div');
    row.className = 'vkle-mc-row vkle-mc-sys';
    row.textContent = text;
    listEl.appendChild(row);
    trimAndScrollMultichat(listEl);
  }

  function createMultichatReplyButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vkle-mc-reply-btn';
    btn.title = 'Ответить';
    btn.setAttribute('aria-label', 'Ответить');
    btn.innerHTML = REPLY_ICON_SVG;
    return btn;
  }

  function appendTwitchMessageToMultichat(parsed) {
    const listEl = getMultichatListEl();
    if (!listEl) return;
    const row = document.createElement('div');
    row.className = `vkle-mc-row${parsed.isAction ? ' vkle-mc-action' : ''}`;
    row.dataset.platform = 'twitch';
    row.dataset.msgId = parsed.tags.id || '';
    row.dataset.author = parsed.displayName || parsed.login || '';
    row.dataset.login = parsed.login || '';
    row.dataset.preview = String(parsed.text || '').slice(0, 120);

    const parentNick = parsed.tags['reply-parent-display-name'] || parsed.tags['reply-parent-user-login'] || '';
    const parentBody = parsed.tags['reply-parent-msg-body'] || '';
    if (parentNick) {
      const ref = document.createElement('div');
      ref.className = 'vkle-mc-reply-ref';
      ref.textContent = parentBody ? `↩ @${parentNick}: ${parentBody}` : `↩ @${parentNick}`;
      row.appendChild(ref);
    }

    const ts = document.createElement('span');
    ts.className = 'vklm-chat-ts';
    ts.textContent = formatTimestamp(new Date());
    row.appendChild(ts);

    const ico = document.createElement('span');
    ico.className = 'vkle-plat-ico';
    ico.title = 'Twitch';
    ico.innerHTML = TWITCH_ICON_SVG;
    row.appendChild(ico);

    row.appendChild(buildTwitchBadgesFragment(parsed.tags.badges));

    const author = document.createElement('span');
    author.className = 'vkle-mc-author';
    author.style.color = parsed.color;
    author.textContent = parsed.isAction ? parsed.displayName : `${parsed.displayName}:`;
    row.appendChild(author);

    const body = document.createElement('span');
    body.className = 'vkle-mc-body';
    if (parsed.isAction) body.style.color = parsed.color;
    body.appendChild(buildTwitchMessageBody(parsed.text, parsed.emotes, parsed.roomId));
    row.appendChild(body);

    row.appendChild(createMultichatReplyButton());

    listEl.appendChild(row);
    trimAndScrollMultichat(listEl);
  }

  function mirrorVkMessageToMultichat(msgEl) {
    const cfg = getChannelTwitch();
    if (cfg.mode !== 'merged' || !cfg.channel) return;
    const listEl = getMultichatListEl();
    if (!listEl || !msgEl) return;

    const msgId = msgEl.getAttribute('data-message-id');
    if (msgId) {
      if (seenVkMcIds.has(msgId)) return;
      seenVkMcIds.add(msgId);
      if (seenVkMcIds.size > 1000) {
        const first = seenVkMcIds.values().next().value;
        seenVkMcIds.delete(first);
      }
    }

    const mainContent = msgEl.querySelector('[data-role="messageMainContent"]');
    if (!mainContent) return;

    const row = document.createElement('div');
    row.className = 'vkle-mc-row';
    row.dataset.platform = 'vk';
    row.dataset.msgId = msgId || '';

    // Если в VK-сообщении есть цитата ответа, аккуратно переносим её в том же стиле, что и у Twitch.
    const vkReplyEl = msgEl.querySelector('[class*="Reply_"], [class*="replyMessage"], [data-role="replyMessage"]');
    if (vkReplyEl && !mainContent.contains(vkReplyEl)) {
      const refText = (vkReplyEl.textContent || '').replace(/\s+/g, ' ').trim();
      if (refText) {
        const ref = document.createElement('div');
        ref.className = 'vkle-mc-reply-ref';
        ref.textContent = `↩ ${refText.slice(0, 120)}`;
        row.appendChild(ref);
      }
    }

    const ts = document.createElement('span');
    ts.className = 'vklm-chat-ts';
    ts.textContent = getMessageTimestampText(msgEl);
    row.appendChild(ts);

    const ico = document.createElement('span');
    ico.className = 'vkle-plat-ico';
    ico.title = 'VK Video Live';
    ico.innerHTML = VK_ICON_SVG;
    row.appendChild(ico);

    let authorPlain = '';
    const authorEl = mainContent.querySelector('[data-role="messageAuthor"]');
    if (authorEl) {
      const aWrap = document.createElement('span');
      aWrap.className = 'vkle-mc-author';
      for (const badge of authorEl.querySelectorAll('[class*="ChatBadge_root_"]')) {
        aWrap.appendChild(badge.cloneNode(true));
      }
      const nameEl = authorEl.querySelector('[class*="ChatMessageAuthorPanel_name_"]');
      if (nameEl) {
        const nameSpan = document.createElement('span');
        nameSpan.style.color = nameEl.style.color || '#b8aaff';
        nameSpan.textContent = nameEl.textContent;
        authorPlain = (nameEl.textContent || '').replace(/:\s*$/, '').trim();
        aWrap.appendChild(nameSpan);
      }
      row.appendChild(aWrap);
    }

    let previewPlain = '';
    const markupEl = mainContent.querySelector('[data-role="markup"]');
    if (markupEl) {
      const clone = markupEl.cloneNode(true);
      clone.classList.add('vkle-mc-body');
      previewPlain = (markupEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      row.appendChild(clone);
    }

    row.dataset.author = authorPlain;
    row.dataset.login = authorPlain;
    row.dataset.preview = previewPlain;
    row.appendChild(createMultichatReplyButton());

    listEl.appendChild(row);
    trimAndScrollMultichat(listEl);
  }

  function seedVkMessagesIntoMultichat(chatContainer) {
    if (!chatContainer) return;
    const msgs = Array.from(chatContainer.querySelectorAll('[data-test-id="ChatMessage:root"]'));
    for (const m of msgs.slice(-30)) {
      mirrorVkMessageToMultichat(m);
    }
  }

  function disconnectTwitchWs() {
    if (twitchReconnectTimer) {
      clearTimeout(twitchReconnectTimer);
      twitchReconnectTimer = null;
    }
    if (twitchWs) {
      try {
        twitchWs.onclose = null;
        twitchWs.onerror = null;
        twitchWs.onmessage = null;
        twitchWs.close();
      } catch (e) {}
      twitchWs = null;
    }
    twitchWsChannel = '';
    twitchWsNick = '';
    twitchWsState = 'off';
    updateTwitchStatusUi();
  }

  function connectTwitchWs(channel) {
    if (!channel) {
      disconnectTwitchWs();
      return;
    }
    if (twitchWs && twitchWsChannel === channel && (twitchWsState === 'connected' || twitchWsState === 'connecting')) {
      return;
    }
    disconnectTwitchWs();
    twitchWsChannel = channel;
    twitchWsNick = `justinfan${10000 + Math.floor(Math.random() * 89999)}`;
    twitchWsState = 'connecting';
    updateTwitchStatusUi();
    load7tvGlobal();

    let ws;
    try {
      ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    } catch (e) {
      twitchWsState = 'reconnecting';
      updateTwitchStatusUi();
      return;
    }
    twitchWs = ws;
    const myNick = twitchWsNick;

    ws.onopen = () => {
      if (twitchWs !== ws) return;
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send('PASS SCHMOOPIIE');
      ws.send(`NICK ${myNick}`);
      ws.send(`JOIN #${channel}`);
    };

    ws.onmessage = (evt) => {
      if (twitchWs !== ws) return;
      const lines = String(evt.data || '').split('\r\n');
      for (const line of lines) {
        if (!line) continue;
        if (line.startsWith('PING')) {
          ws.send(line.replace('PING', 'PONG'));
          continue;
        }
        // Срабатываем только на наш собственный JOIN (иначе на небольших каналах Twitch
        // присылает JOIN других зрителей и сообщение «подключён» дублировалось бы).
        if (line.startsWith(`:${myNick}!`) && line.includes(` JOIN #${channel}`)) {
          twitchWsState = 'connected';
          twitchConnectedAt = Date.now();
          updateTwitchStatusUi();
          if (twitchAnnouncedChannel !== channel) {
            twitchAnnouncedChannel = channel;
            appendMultichatSystemNote(`Twitch: подключён к #${channel}`);
          }
          continue;
        }
        const parsed = parseIrcPrivmsg(line);
        if (!parsed) continue;
        if (parsed.roomId) load7tvChannel(parsed.roomId);
        if (parsed.type === 'privmsg') {
          if (twitchWsState !== 'connected') {
            twitchWsState = 'connected';
            twitchConnectedAt = Date.now();
            updateTwitchStatusUi();
          }
          twitchReconnectDelay = 2000;
          appendTwitchMessageToMultichat(parsed);
        }
      }
    };

    ws.onerror = () => {
      if (twitchWs !== ws) return;
      try { ws.close(); } catch (e) {}
    };

    ws.onclose = () => {
      if (twitchWs !== ws) return;
      twitchWs = null;
      if (twitchConnectedAt && Date.now() - twitchConnectedAt > 15000) {
        twitchReconnectDelay = 2000;
      }
      const cfg = getChannelTwitch();
      if (cfg.mode !== 'merged' || cfg.channel !== channel) {
        twitchWsState = 'off';
        updateTwitchStatusUi();
        return;
      }
      twitchWsState = 'reconnecting';
      updateTwitchStatusUi();
      twitchReconnectTimer = setTimeout(() => {
        twitchReconnectTimer = null;
        const latest = getChannelTwitch();
        if (latest.mode === 'merged' && latest.channel === channel) {
          connectTwitchWs(channel);
        }
      }, twitchReconnectDelay);
      twitchReconnectDelay = Math.min(15000, twitchReconnectDelay * 2);
    };
  }

  function getTwitchStatusMeta() {
    const cfg = getChannelTwitch();
    if (!cfg.channel || cfg.mode === 'off') return { cls: '', text: 'Выкл' };
    if (cfg.mode === 'embed') return { cls: 'ok', text: `Вкладка #${cfg.channel}` };
    if (twitchWsState === 'connected') return { cls: 'ok', text: `Подключён к #${cfg.channel}` };
    if (twitchWsState === 'connecting') return { cls: 'warn', text: `Подключение к #${cfg.channel}...` };
    if (twitchWsState === 'reconnecting') return { cls: 'err', text: `Переподключение к #${cfg.channel}...` };
    return { cls: '', text: `#${cfg.channel}` };
  }

  function updateTwitchStatusUi() {
    const meta = getTwitchStatusMeta();
    const overlayDot = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-tw-dot`);
    if (overlayDot) overlayDot.className = `vkle-tw-dot ${meta.cls}`;
    const menuStatus = document.querySelector(`#${MENU_ID} .vkle-tw-status`);
    if (menuStatus) {
      menuStatus.innerHTML = `<span class="vkle-tw-dot ${meta.cls}"></span><span>${meta.text}</span>`;
    }
  }

  function removeTwitchOverlay() {
    const existing = document.getElementById(TWITCH_OVERLAY_ID);
    if (existing) {
      existing.parentElement?.classList.remove('vkle-has-twitch');
      existing.remove();
    }
    twitchAnnouncedChannel = '';
    seenVkMcIds.clear();
    mcReplyState = null;
    mcTargetBeforeReply = null;
    twitchEmbedAuth = { channel: '', loggedIn: null, login: '' };
    for (const [, entry] of pendingTwitchSendReqs) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: 'Чат переключён' });
    }
    pendingTwitchSendReqs.clear();
  }

  function pushSettingsToTwitchEmbed() {
    const iframe = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-embed-iframe`);
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage({
        type: 'vkle:embed-settings',
        chatTimestamps: !!settings.chatTimestamps,
        customFontEnabled: !!settings.customFontEnabled,
        chatFontSize: settings.chatFontSize,
        chatZebra: !!settings.chatZebra,
      }, 'https://www.twitch.tv');
    } catch (e) {}
  }

  function pingTwitchEmbedAuth() {
    const iframe = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-embed-iframe`);
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage({ type: 'vkle:ping-auth' }, 'https://www.twitch.tv');
    } catch (e) {}
  }

  function revealTwitchEmbedIframe(overlay) {
    const root = overlay || document.getElementById(TWITCH_OVERLAY_ID);
    if (!root) return;
    const iframe = root.querySelector('.vkle-embed-iframe');
    const loader = root.querySelector('.vkle-embed-loader');
    if (iframe) iframe.classList.add('vkle-embed-loaded');
    if (loader) loader.classList.add('hidden');
  }

  function showMultichatNotice(text, isInfo) {
    const el = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-mc-notice`);
    if (!el) return;
    if (mcNoticeTimer) clearTimeout(mcNoticeTimer);
    if (!text) {
      el.classList.remove('show', 'info');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.classList.toggle('info', !!isInfo);
    el.classList.add('show');
    mcNoticeTimer = setTimeout(() => {
      mcNoticeTimer = null;
      el.classList.remove('show', 'info');
    }, 4500);
  }

  function updateMultichatComposerUi() {
    const overlay = document.getElementById(TWITCH_OVERLAY_ID);
    if (!overlay) return;
    const composer = overlay.querySelector('.vkle-mc-composer');
    if (!composer) return;

    composer.dataset.target = mcSendTarget;
    for (const btn of composer.querySelectorAll('.vkle-mc-target-btn')) {
      btn.classList.toggle('active', btn.dataset.target === mcSendTarget);
    }

    const input = composer.querySelector('.vkle-mc-input');
    const cfg = getChannelTwitch();
    if (input) {
      if (mcSendTarget === 'twitch') {
        input.placeholder = twitchEmbedAuth.loggedIn === false
          ? 'Войдите в Twitch во вкладке Twitch'
          : `Написать в Twitch #${cfg.channel}...`;
      } else {
        input.placeholder = 'Написать в VK...';
      }
    }

    const replyBar = composer.querySelector('.vkle-mc-reply-bar');
    if (replyBar) {
      if (mcReplyState) {
        replyBar.dataset.platform = mcReplyState.platform;
        replyBar.classList.add('show');
        const txt = replyBar.querySelector('.vkle-mc-reply-text');
        if (txt) {
          const badge = mcReplyState.platform === 'twitch' ? 'Twitch' : 'VK';
          const prev = mcReplyState.preview ? `: ${mcReplyState.preview}` : '';
          txt.textContent = `↩ ${badge} @${mcReplyState.author}${prev}`;
        }
      } else {
        replyBar.classList.remove('show');
      }
    }

    const authEl = composer.querySelector('.vkle-mc-auth');
    if (authEl) {
      const authSig = `${twitchEmbedAuth.loggedIn}:${twitchEmbedAuth.login}`;
      if (authEl.dataset.sig !== authSig) {
        authEl.dataset.sig = authSig;
        if (twitchEmbedAuth.loggedIn === true) {
          authEl.innerHTML = '';
          authEl.textContent = twitchEmbedAuth.login ? `Twitch: @${twitchEmbedAuth.login}` : 'Twitch: вход ок';
          authEl.title = 'Отправка в Twitch использует твою активную сессию браузера';
        } else if (twitchEmbedAuth.loggedIn === false) {
          authEl.innerHTML = '<button type="button" class="vkle-mc-auth-link" data-action="gotoTwitchLogin">Войти в Twitch</button>';
          authEl.title = 'Открыть вкладку Twitch для входа в аккаунт';
        } else {
          authEl.innerHTML = '';
          authEl.textContent = 'Twitch: проверка...';
        }
      }
    }

    const sendBtn = composer.querySelector('.vkle-mc-send-btn');
    if (sendBtn) sendBtn.disabled = mcSending;
  }

  function clearMultichatReply(restoreTarget) {
    mcReplyState = null;
    if (restoreTarget && mcTargetBeforeReply) {
      mcSendTarget = mcTargetBeforeReply;
    }
    mcTargetBeforeReply = null;
    updateMultichatComposerUi();
  }

  function startMultichatReply(row) {
    const platform = row.dataset.platform;
    const author = row.dataset.author || '';
    if (!platform || !author) return;
    mcReplyState = {
      platform,
      msgId: row.dataset.msgId || '',
      author,
      login: row.dataset.login || author,
      preview: row.dataset.preview || '',
    };
    if (!mcTargetBeforeReply && mcSendTarget !== platform) {
      mcTargetBeforeReply = mcSendTarget;
    }
    mcSendTarget = platform;
    updateMultichatComposerUi();
    const input = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-mc-input`);
    if (input) input.focus();
  }

  function sendToTwitchBridge(channel, text, reply) {
    return new Promise((resolve) => {
      const iframe = document.querySelector(`#${TWITCH_OVERLAY_ID} .vkle-embed-iframe`);
      if (!iframe || !iframe.contentWindow) {
        resolve({ ok: false, error: 'Мост Twitch ещё загружается' });
        return;
      }
      if (twitchEmbedAuth.loggedIn === false) {
        resolve({ ok: false, error: 'Войдите в Twitch во вкладке Twitch' });
        return;
      }

      const reqId = `tw_${++twitchSendSeq}_${Date.now()}`;
      const timer = setTimeout(() => {
        if (pendingTwitchSendReqs.has(reqId)) {
          pendingTwitchSendReqs.delete(reqId);
          resolve({ ok: false, error: 'Twitch не ответил (проверьте вход во вкладке Twitch)' });
        }
      }, 9000);
      pendingTwitchSendReqs.set(reqId, { resolve, timer });

      const isTwitchReply = reply && reply.platform === 'twitch';
      const payloadText = reply && reply.platform === 'vk' && reply.author && !text.toLowerCase().startsWith(`@${reply.author.toLowerCase()}`)
        ? `@${reply.author} ${text}`
        : text;

      try {
        iframe.contentWindow.postMessage({
          type: 'vkle:send-twitch',
          reqId,
          channel,
          text: payloadText,
          replyMsgId: isTwitchReply ? (reply.msgId || '') : '',
          replyAuthor: isTwitchReply ? (reply.login || reply.author || '') : '',
        }, 'https://www.twitch.tv');
      } catch (e) {
        clearTimeout(timer);
        pendingTwitchSendReqs.delete(reqId);
        resolve({ ok: false, error: 'Ошибка связи с iframe Twitch' });
      }
    });
  }

  function cancelNativeVkReply(chatContainer) {
    const pub = chatContainer?.querySelector('[class*="ChatPublisher_root_"]');
    if (!pub) return;
    const closeBtn = pub.querySelector(
      '[class*="Reply"] button, [class*="reply"] button, [data-test-id*="reply" i] button'
    );
    if (closeBtn) {
      try { closeBtn.click(); } catch (e) {}
    }
  }

  async function tryActivateNativeVkReply(chatContainer, msgId) {
    if (!chatContainer || !msgId) return false;
    let origMsg = null;
    try {
      origMsg = chatContainer.querySelector(`[data-test-id="ChatMessage:root"][data-message-id="${CSS.escape(msgId)}"]`);
    } catch (e) {
      origMsg = null;
    }
    if (!origMsg) return false;

    try {
      const rect = origMsg.getBoundingClientRect();
      const evOpts = { bubbles: true, cancelable: true, clientX: rect.left + 12, clientY: rect.top + 8 };
      origMsg.dispatchEvent(new PointerEvent('pointerenter', evOpts));
      origMsg.dispatchEvent(new MouseEvent('mouseenter', evOpts));
      origMsg.dispatchEvent(new MouseEvent('mouseover', evOpts));
      origMsg.dispatchEvent(new MouseEvent('mousemove', evOpts));
      const propsKey = Object.keys(origMsg).find((k) => k.startsWith('__reactProps$'));
      if (propsKey && origMsg[propsKey]) {
        if (typeof origMsg[propsKey].onMouseEnter === 'function') origMsg[propsKey].onMouseEnter({ currentTarget: origMsg, target: origMsg });
        if (typeof origMsg[propsKey].onMouseOver === 'function') origMsg[propsKey].onMouseOver({ currentTarget: origMsg, target: origMsg });
      }
    } catch (e) {}

    await new Promise((r) => setTimeout(r, 50));
    const replyBtn = chatContainer.querySelector('[class*="ChatBoxBase_hoverElements"] [data-role="replyButton"], [data-role="replyButton"]');
    if (!replyBtn) return false;
    try { replyBtn.click(); } catch (e) { return false; }

    await new Promise((r) => setTimeout(r, 50));
    const pub = chatContainer.querySelector('[class*="ChatPublisher_root_"]');
    if (!pub) return false;
    const hasReplyQuote = !!pub.querySelector('[class*="Reply"], [class*="reply"], [data-test-id*="reply" i]');
    const input = pub.querySelector('[data-test-id="Publisher:input"]');
    const inputHasMention = !!(input && (input.textContent || '').trim().length > 0);
    return hasReplyQuote || inputHasMention;
  }

  async function sendToVkChat(text, reply) {
    const chatContainer = document.querySelector('[data-test-id="chatContainer"]');
    if (!chatContainer) return { ok: false, error: 'Контейнер чата VK не найден' };
    const input = chatContainer.querySelector('[data-test-id="Publisher:input"]');
    const submitBtn = chatContainer.querySelector('[data-test-id="publisherSubmitButton"]');
    if (!input) return { ok: false, error: 'VK: войдите в аккаунт для отправки' };
    if (input.getAttribute('aria-disabled') === 'true') {
      return { ok: false, error: 'VK: отправка сообщений недоступна' };
    }

    let finalText = text;
    let nativeReplyActivated = false;

    if (reply && reply.platform === 'vk') {
      cancelNativeVkReply(chatContainer);
      nativeReplyActivated = await tryActivateNativeVkReply(chatContainer, reply.msgId);
      if (!nativeReplyActivated && reply.author && !finalText.toLowerCase().startsWith(`@${reply.author.toLowerCase()}`)) {
        finalText = `@${reply.author}, ${finalText}`;
      }
    } else {
      cancelNativeVkReply(chatContainer);
      if (reply && reply.platform === 'twitch' && reply.author && !finalText.toLowerCase().startsWith(`@${reply.author.toLowerCase()}`)) {
        finalText = `@${reply.author}, ${finalText}`;
      }
    }

    try {
      input.focus();
      const existing = (input.textContent || '').trim();
      if (!(nativeReplyActivated && existing.length > 0)) {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(input);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        document.execCommand('delete', false);
      } else {
        // Если нативный ответ VK сам вставил обращение в начало поля, ставим курсор в конец.
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(input);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (!/\s$/.test(input.textContent || '')) finalText = ` ${finalText}`;
      }

      document.execCommand('insertText', false, finalText);
      if ((input.textContent || '').trim().length === 0) {
        input.textContent = finalText;
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: finalText }));
      }

      await new Promise((r) => setTimeout(r, 60));

      if (submitBtn && !submitBtn.disabled) {
        submitBtn.click();
      } else {
        input.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        }));
      }

      await new Promise((r) => setTimeout(r, 60));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: 'VK: не удалось отправить сообщение' };
    }
  }

  async function handleMultichatSend() {
    if (mcSending) return;
    const overlay = document.getElementById(TWITCH_OVERLAY_ID);
    const input = overlay?.querySelector('.vkle-mc-input');
    if (!input) return;

    const text = input.value.replace(/\r/g, '').trim();
    if (!text) return;

    const cfg = getChannelTwitch();
    const target = mcSendTarget;
    const replySnapshot = mcReplyState ? { ...mcReplyState } : null;

    mcSending = true;
    input.value = '';
    input.style.height = 'auto';
    clearMultichatReply(true);
    showMultichatNotice('');
    updateMultichatComposerUi();

    const res = target === 'vk'
      ? await sendToVkChat(text, replySnapshot)
      : await sendToTwitchBridge(cfg.channel, text, replySnapshot);

    mcSending = false;
    updateMultichatComposerUi();

    if (!res.ok) {
      showMultichatNotice(res.error || 'Не удалось отправить сообщение', false);
      if (!input.value) {
        input.value = text;
        input.style.height = 'auto';
        input.style.height = `${Math.min(76, input.scrollHeight)}px`;
      }
    }

    if (document.body.contains(input) && overlay.dataset.activeView === 'merged') {
      input.focus();
    }
  }

  window.addEventListener('message', (e) => {
    if (e.origin !== 'https://www.twitch.tv') return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'vkle:embed-ready') {
      pushSettingsToTwitchEmbed();
      pingTwitchEmbedAuth();
    } else if (d.type === 'vkle:embed-painted') {
      revealTwitchEmbedIframe();
    } else if (d.type === 'vkle:embed-auth') {
      twitchEmbedAuth = {
        channel: String(d.channel || '').toLowerCase(),
        loggedIn: !!d.loggedIn,
        login: String(d.login || ''),
      };
      updateMultichatComposerUi();
    } else if (d.type === 'vkle:send-twitch-result' && d.reqId) {
      const entry = pendingTwitchSendReqs.get(d.reqId);
      if (entry) {
        pendingTwitchSendReqs.delete(d.reqId);
        clearTimeout(entry.timer);
        entry.resolve({ ok: !!d.ok, error: d.error || '', via: d.via || '' });
      }
    }
  });

  function ensureTwitchEmbedIframe(overlay, channel) {
    const embedWrap = overlay.querySelector('.vkle-embed-wrap');
    if (!embedWrap || !channel) return;
    const targetSrc = `https://www.twitch.tv/embed/${encodeURIComponent(channel)}/chat?parent=${encodeURIComponent(location.hostname)}&darkpopout`;
    let iframe = embedWrap.querySelector('iframe');
    if (!iframe || iframe.dataset.src !== targetSrc) {
      twitchEmbedAuth = { channel, loggedIn: null, login: '' };
      embedWrap.innerHTML = `
        <div class="vkle-embed-loader">
          <div class="vkle-embed-spinner"></div>
          <span>Загрузка чата Twitch...</span>
        </div>
      `;
      iframe = document.createElement('iframe');
      iframe.className = 'vkle-embed-iframe';
      iframe.dataset.src = targetSrc;
      iframe.src = targetSrc;
      iframe.setAttribute('allow', 'clipboard-write');
      iframe.addEventListener('load', () => {
        pushSettingsToTwitchEmbed();
        pingTwitchEmbedAuth();
        // Страховка на случай, если внутри iframe не пришло vkle:embed-painted.
        setTimeout(() => revealTwitchEmbedIframe(overlay), 4500);
      });
      embedWrap.appendChild(iframe);
    } else {
      pushSettingsToTwitchEmbed();
    }
  }

  function syncTwitchChatUi() {
    const curVkChan = getChannelKey();
    if (curVkChan !== twitchActiveChannelKey) {
      twitchActiveChannelKey = curVkChan;
      twitchViewOverride = null;
      disconnectTwitchWs();
      removeTwitchOverlay();
    }

    const cfg = getChannelTwitch();
    const chatContainer = document.querySelector('[data-test-id="chatContainer"]');

    if (!cfg.channel || cfg.mode === 'off' || !chatContainer) {
      disconnectTwitchWs();
      removeTwitchOverlay();
      return;
    }

    chatContainer.classList.add('vkle-has-twitch');
    let overlay = document.getElementById(TWITCH_OVERLAY_ID);
    if (overlay && (overlay.parentElement !== chatContainer || overlay.dataset.channel !== cfg.channel)) {
      removeTwitchOverlay();
      overlay = null;
    }

    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = TWITCH_OVERLAY_ID;
      overlay.dataset.channel = cfg.channel;
      overlay.innerHTML = `
        <div class="vkle-chat-bar">
          <div class="vkle-chat-tabs">
            <button type="button" class="vkle-chat-tab" data-view="merged">Мульти</button>
            <button type="button" class="vkle-chat-tab" data-view="embed">Twitch</button>
            <button type="button" class="vkle-chat-tab" data-view="vk">VK</button>
          </div>
          <span class="vkle-bar-meta">
            <span class="vkle-tw-dot"></span>
            <span class="vkle-bar-chan">#${cfg.channel}</span>
          </span>
        </div>
        <div class="vkle-multichat-wrap" style="display:none;">
          <div class="vkle-mc-list-wrap">
            <div class="vkle-mc-list"></div>
            <button type="button" class="vkle-mc-pause-btn">↓ Новые сообщения</button>
          </div>
          <div class="vkle-mc-composer" data-target="twitch">
            <div class="vkle-mc-reply-bar">
              <span class="vkle-mc-reply-text"></span>
              <button type="button" class="vkle-mc-reply-close" title="Отменить ответ" aria-label="Отменить ответ">×</button>
            </div>
            <div class="vkle-mc-notice"></div>
            <div class="vkle-mc-input-row">
              <textarea class="vkle-mc-input" rows="1" maxlength="500" placeholder="Написать в Twitch..."></textarea>
              <button type="button" class="vkle-mc-send-btn" title="Отправить (Enter)" aria-label="Отправить">${SEND_ICON_SVG}</button>
            </div>
            <div class="vkle-mc-footer">
              <div class="vkle-mc-targets">
                <button type="button" class="vkle-mc-target-btn active" data-target="twitch">Twitch</button>
                <button type="button" class="vkle-mc-target-btn" data-target="vk">VK</button>
              </div>
              <span class="vkle-mc-auth"></span>
            </div>
          </div>
        </div>
        <div class="vkle-embed-wrap vkle-embed-hidden"></div>
      `;

      const mcList = overlay.querySelector('.vkle-mc-list');
      const pauseBtn = overlay.querySelector('.vkle-mc-pause-btn');
      const mcInput = overlay.querySelector('.vkle-mc-input');
      const mcSendBtn = overlay.querySelector('.vkle-mc-send-btn');
      const mcReplyClose = overlay.querySelector('.vkle-mc-reply-close');
      const mcComposer = overlay.querySelector('.vkle-mc-composer');

      mcList.addEventListener('scroll', () => {
        const nearBottom = mcList.scrollHeight - mcList.scrollTop - mcList.clientHeight < 48;
        multichatAutoScroll = nearBottom;
        if (nearBottom) pauseBtn.classList.remove('show');
      });
      mcList.addEventListener('click', (e) => {
        const replyBtn = e.target.closest('.vkle-mc-reply-btn');
        if (!replyBtn) return;
        e.stopPropagation();
        const row = replyBtn.closest('.vkle-mc-row');
        if (row) startMultichatReply(row);
      });
      pauseBtn.addEventListener('click', () => {
        multichatAutoScroll = true;
        mcList.scrollTop = mcList.scrollHeight;
        pauseBtn.classList.remove('show');
      });

      // Защищаем набор текста от горячих клавиш плеера VK (Пробел, F, M, K и т.д.).
      for (const evtName of ['keydown', 'keyup', 'keypress']) {
        mcInput.addEventListener(evtName, (e) => {
          if (evtName === 'keydown') {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              handleMultichatSend();
              return;
            }
            if (e.key === 'Escape' && mcReplyState) {
              e.preventDefault();
              e.stopPropagation();
              clearMultichatReply(true);
              return;
            }
          }
          e.stopPropagation();
        });
      }
      mcInput.addEventListener('input', () => {
        mcInput.style.height = 'auto';
        mcInput.style.height = `${Math.min(76, mcInput.scrollHeight)}px`;
      });
      mcSendBtn.addEventListener('click', () => handleMultichatSend());
      mcReplyClose.addEventListener('click', () => clearMultichatReply(true));

      mcComposer.addEventListener('click', (e) => {
        const targetBtn = e.target.closest('.vkle-mc-target-btn');
        if (targetBtn) {
          const nextTarget = targetBtn.dataset.target;
          if (nextTarget === 'twitch' || nextTarget === 'vk') {
            mcSendTarget = nextTarget;
            mcTargetBeforeReply = null;
            updateMultichatComposerUi();
            mcInput.focus();
          }
          return;
        }
        if (e.target.closest('[data-action="gotoTwitchLogin"]')) {
          twitchViewOverride = null;
          updateChannelTwitch({ mode: 'embed' });
          syncTwitchChatUi();
          const menu = document.getElementById(MENU_ID);
          if (menu) renderSettingsMenuContent(menu);
        }
      });

      overlay.querySelector('.vkle-chat-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('.vkle-chat-tab');
        if (!btn) return;
        const view = btn.dataset.view;
        if (view === 'vk') {
          twitchViewOverride = 'vk';
        } else if (view === 'merged' || view === 'embed') {
          twitchViewOverride = null;
          updateChannelTwitch({ mode: view });
        }
        syncTwitchChatUi();
        const menu = document.getElementById(MENU_ID);
        if (menu) renderSettingsMenuContent(menu);
      });

      chatContainer.appendChild(overlay);
      updateMultichatComposerUi();
    }

    const activeView = twitchViewOverride === 'vk' ? 'vk' : cfg.mode;
      const prevView = overlay.dataset.activeView;
      overlay.dataset.activeView = activeView;
      for (const tab of overlay.querySelectorAll('.vkle-chat-tab')) {
        tab.classList.toggle('active', tab.dataset.view === activeView);
      }

      const mcWrap = overlay.querySelector('.vkle-multichat-wrap');
      const embedWrap = overlay.querySelector('.vkle-embed-wrap');

      // Держим embed iframe смонтированным и для «Twitch», и в фоне для «Мульти» —
      // это даёт мгновенное переключение вкладок без белой вспышки и авторизованный мост отправки в Twitch.
      ensureTwitchEmbedIframe(overlay, cfg.channel);

      if (activeView === 'merged') {
        mcWrap.style.display = 'flex';
        embedWrap.classList.add('vkle-embed-hidden');
        if (mcWrap.dataset.seeded !== '1') {
          mcWrap.dataset.seeded = '1';
          multichatAutoScroll = true;
          seenVkMcIds.clear();
          seedVkMessagesIntoMultichat(chatContainer);
        }
        connectTwitchWs(cfg.channel);
        if (prevView !== 'merged' || twitchEmbedAuth.loggedIn === null) {
          pingTwitchEmbedAuth();
          updateMultichatComposerUi();
        }
      } else if (activeView === 'embed') {
        mcWrap.style.display = 'none';
        embedWrap.classList.remove('vkle-embed-hidden');
        disconnectTwitchWs();
        if (prevView !== 'embed') pushSettingsToTwitchEmbed();
      } else {
        // Временный просмотр чистого VK-чата (вкладка VK на панели быстрого переключения)
        mcWrap.style.display = 'none';
        embedWrap.classList.add('vkle-embed-hidden');
        if (cfg.mode !== 'merged') disconnectTwitchWs();
      }

    updateTwitchStatusUi();
  }

  // --- Аудио-движок (Web Audio API): постримовые Компрессор + Усиление голоса ---
  // Не перехватываем <video>, пока оба режима выключены — нативный звук остаётся
  // полностью нетронутым. После первого включения переключаем граф без щелчков:
  // bypass (gain 1.0) | voiceEQ -> limiter | compressor -> makeup -> limiter | оба вместе.
  const videoAudioGraphs = new WeakMap();

  const VOICE_PRESETS = {
    soft: {
      hpFreq: 100,
      presenceFreq: 2500,
      presenceQ: 0.9,
      presenceGain: 4.5,
      clarityFreq: 4500,
      clarityQ: 1.1,
      clarityGain: 1.5,
      deEssGain: -1.5,
      voiceGain: 1.15,
    },
    strong: {
      hpFreq: 130,
      presenceFreq: 2400,
      presenceQ: 0.85,
      presenceGain: 7.5,
      clarityFreq: 4200,
      clarityQ: 1.0,
      clarityGain: 3.0,
      deEssGain: -3.0,
      voiceGain: 1.32,
    },
  };

  function getOrCreateAudioGraph(video) {
    let graph = videoAudioGraphs.get(video);
    if (graph) return graph;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(video);

      // Цепочка голосового эквалайзера (срез гула + подъём речи + смягчение сибилянтов).
      const hpFilter = ctx.createBiquadFilter();
      hpFilter.type = 'highpass';
      hpFilter.Q.value = 0.7;

      const presenceFilter = ctx.createBiquadFilter();
      presenceFilter.type = 'peaking';

      const clarityFilter = ctx.createBiquadFilter();
      clarityFilter.type = 'peaking';

      const deEssFilter = ctx.createBiquadFilter();
      deEssFilter.type = 'highshelf';
      deEssFilter.frequency.value = 8500;

      const voiceGain = ctx.createGain();

      hpFilter.connect(presenceFilter);
      presenceFilter.connect(clarityFilter);
      clarityFilter.connect(deEssFilter);
      deEssFilter.connect(voiceGain);

      // Цепочка компрессора.
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.2;

      const makeup = ctx.createGain();
      makeup.gain.value = 1.55;
      compressor.connect(makeup);

      // Защитный выходной лимитер (не даёт клиппинга даже при сильном усилении голоса).
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.05;
      limiter.connect(ctx.destination);

      const bypass = ctx.createGain();
      bypass.gain.value = 1.0;
      bypass.connect(ctx.destination);

      graph = {
        ctx,
        source,
        hpFilter,
        presenceFilter,
        clarityFilter,
        deEssFilter,
        voiceGain,
        compressor,
        makeup,
        limiter,
        bypass,
        routeSig: '',
      };
      videoAudioGraphs.set(video, graph);
      return graph;
    } catch (e) {
      return null;
    }
  }

  function syncAudioProcessing(video) {
    if (!video) return;
    const audio = getChannelAudio();
    const anyEnabled = audio.compressor || audio.voiceBoost;
    const existing = videoAudioGraphs.get(video);
    if (!anyEnabled && !existing) return;

    const graph = existing || getOrCreateAudioGraph(video);
    if (!graph) return;
    if (graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }

    const sig = `${audio.compressor ? 1 : 0}:${audio.voiceBoost ? audio.voiceStrength : 0}`;
    if (graph.routeSig === sig) return;

    // Применяем параметры голосового пресета.
    const preset = VOICE_PRESETS[audio.voiceStrength] || VOICE_PRESETS.soft;
    graph.hpFilter.frequency.value = preset.hpFreq;
    graph.presenceFilter.frequency.value = preset.presenceFreq;
    graph.presenceFilter.Q.value = preset.presenceQ;
    graph.presenceFilter.gain.value = preset.presenceGain;
    graph.clarityFilter.frequency.value = preset.clarityFreq;
    graph.clarityFilter.Q.value = preset.clarityQ;
    graph.clarityFilter.gain.value = preset.clarityGain;
    graph.deEssFilter.gain.value = preset.deEssGain;
    graph.voiceGain.gain.value = preset.voiceGain;
    // Когда включены оба сразу, чуть снижаем makeup компрессора, чтобы не пережимать лимитер.
    graph.makeup.gain.value = audio.voiceBoost ? 1.35 : 1.55;

    try { graph.source.disconnect(); } catch (e) {}
    try { graph.voiceGain.disconnect(); } catch (e) {}
    try { graph.makeup.disconnect(); } catch (e) {}

    if (audio.voiceBoost && audio.compressor) {
      graph.source.connect(graph.hpFilter);
      graph.voiceGain.connect(graph.compressor);
      graph.makeup.connect(graph.limiter);
    } else if (audio.voiceBoost) {
      graph.source.connect(graph.hpFilter);
      graph.voiceGain.connect(graph.limiter);
    } else if (audio.compressor) {
      graph.source.connect(graph.compressor);
      graph.makeup.connect(graph.limiter);
    } else {
      graph.source.connect(graph.bypass);
    }
    graph.routeSig = sig;
  }

  // --- Авто-сбор баллов канала (сундучки / бонусные дропы в чате) ---
  let lastBonusClaimAt = 0;
  let claimedBonusesCount = 0;

  const BONUS_DIRECT_SELECTORS = [
    '[class*="BonusBox_"] button',
    'button[class*="BonusBox_"]',
    '[class*="DropBox_"] button',
    'button[class*="DropBox_"]',
    '[class*="PointActions_bonus"]',
    '[class*="BonusButton_"]',
    '[class*="ClaimBonus_"]',
    '[class*="ChannelPointsBonus_"]',
    '[data-test-id*="bonus" i]',
    '[data-test-id*="claim" i]',
    '[data-test-id*="chest" i]',
  ];

  function isElementVisible(el) {
    if (!el || el.disabled) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth;
  }

  function isExcludedBonusButton(el) {
    if (!el) return true;
    // Никогда не кликаем по балансу баллов (открывает магазин наград), по самим карточкам
    // внутри магазина (чтобы не потратить баллы!), по прогнозам, закрепам и кнопкам ввода.
    if (el.closest('[class*="Shop_root_"], [class*="ChatRewards_modal_"], [class*="PredictionPopup"], [class*="ChatPinned_"], [class*="DonateButton_"], [class*="ChatPublisher_"]')) {
      return true;
    }
    const testId = (el.getAttribute('data-test-id') || '').toLowerCase();
    if (/pointactionsbutton|settings|smile|send|submit|pin|donate|sub/.test(testId)) return true;
    const cls = (el.className || '').toString().toLowerCase();
    if (/buttonpoints|settings|smile|send|donate|subscribe|prediction|cancel|close/.test(cls)) return true;
    return false;
  }

  function tryAutoClaimPoints() {
    if (!settings.autoClaimPoints) return;
    const now = Date.now();
    if (now - lastBonusClaimAt < BONUS_CLAIM_COOLDOWN_MS) return;

    const chatRoot = document.querySelector('[data-test-id="chatContainer"]') ||
      document.querySelector('[class*="Chat_root_"]');
    if (!chatRoot) return;

    let candidate = null;

    // 1) Основной путь: в PointActions_root_* обычно только одна кнопка баланса
    // (pointActionsButton / PointActions_buttonPoints_*), а при появлении бонуса
    // рядом рендерится кнопка сбора сундука/баллов.
    const pointActions = chatRoot.querySelector('[class*="PointActions_root_"]');
    if (pointActions) {
      const paButtons = pointActions.querySelectorAll('button, [role="button"]');
      for (const btn of paButtons) {
        if (!isExcludedBonusButton(btn) && isElementVisible(btn)) {
          candidate = btn;
          break;
        }
      }
    }

    // 2) Прямые селекторы бонусных кнопок в области чата.
    if (!candidate) {
      for (const sel of BONUS_DIRECT_SELECTORS) {
        const list = chatRoot.querySelectorAll(sel);
        for (const el of list) {
          if (!isExcludedBonusButton(el) && isElementVisible(el)) {
            candidate = el;
            break;
          }
        }
        if (candidate) break;
      }
    }

    // 3) Фоллбэк по тексту/иконке внутри ChatBottomPanel_root_*.
    if (!candidate) {
      const bottomPanel = chatRoot.querySelector('[class*="ChatBottomPanel_root_"]') || chatRoot;
      const buttons = bottomPanel.querySelectorAll('button, [role="button"]');
      for (const btn of buttons) {
        if (isExcludedBonusButton(btn) || !isElementVisible(btn)) continue;
        const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''} ${btn.textContent || ''}`.trim();
        if (/забрать|получить бонус|бонус\s*\+|claim/i.test(label)) {
          candidate = btn;
          break;
        }
        const useEl = btn.querySelector('svg use');
        const href = (useEl && (useEl.getAttribute('href') || useEl.getAttribute('xlink:href'))) || '';
        if (/(chest|box|gift|present|bonus|drop)/i.test(href) && !/coin|settings|smile|send|pin/i.test(href)) {
          candidate = btn;
          break;
        }
      }
    }

    if (candidate) {
      lastBonusClaimAt = now;
      claimedBonusesCount++;
      candidate.click();
    }
  }

  // --- API плеера ---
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

  // Состояние на экземпляр плеера.
  let trackedPlayerEl = null;
  let qualityEnforcedForEl = null;
  let lowLatencyEnforcedForEl = null;
  let originalLlTuning = null;
  let currentTargetOffsetMs = settings.targetOffsetMs;
  let lastStallAt = 0;
  let lastRelaxAt = 0;
  let stallCount = 0;
  let highLagStreak = 0;
  let lastReloadAt = 0;
  let lastHardReloadAt = 0;
  let reloadLivePreviewUntil = 0;
  let effectiveReloadThresholdS = settings.reloadThresholdS;
  let consecutiveHighReloads = 0;
  let pendingReloadCheckAt = 0;
  let userInDvr = false;
  let lastKnownVideoTime = null;
  let fallbackCatchupActive = false;
  let fallbackSlowdownActive = false;
  let antiStutterActive = false;
  let lastStatusInfo = { bufAhead: null, mode: '—', quality: '—', cdnHost: '', rttMs: null };
  let displayedLag = null;
  let lastLagDisplayAt = 0;
  let lagWindowSamples = [];

  // Состояние детектора и свитчера CDN.
  const badCdnMap = new Map(); // hostname -> expireTs
  let playerInitAt = Date.now();
  let cdnStallTimestamps = [];
  let lastCdnStallRecordedAt = 0;
  let lastCdnSwitchAt = 0;
  let autoCdnSwitchesCount = 0;
  let cdnSwitching = false;
  let cdnFeedbackText = '';
  let cdnFeedbackUntil = 0;

  function shortHostName(host) {
    if (!host) return '—';
    return String(host).replace(/\.okcdn\.ru$/i, '');
  }

  function isHostBad(host) {
    if (!host) return false;
    const exp = badCdnMap.get(host);
    if (!exp) return false;
    if (Date.now() > exp) {
      badCdnMap.delete(host);
      return false;
    }
    return true;
  }

  function markHostBad(host) {
    if (!host) return;
    badCdnMap.set(host, Date.now() + CDN_BAD_TTL_MS);
  }

  function getStreamSlotInfo() {
    const segs = (location.pathname || '').split('/').filter(Boolean);
    if (!segs.length) return null;
    const channel = segs[0];
    if (segs[1] === 'record' || segs[1] === 'video' || segs[1] === 'clip') return null;
    const slot = segs[1] === 'stream' && segs[2] ? segs[2] : 'default';
    return { channel, slot };
  }

  function extractHostFromUrl(url) {
    try {
      return new URL(url).hostname;
    } catch (e) {
      return '';
    }
  }

  function getCurrentCdnHost(api) {
    try {
      const h = api?.info?.hostname$?.getValue?.();
      if (typeof h === 'string' && h.length) return h;
    } catch (e) {}
    try {
      const m = api?.engine?.manifestUrlString;
      if (typeof m === 'string' && m.length) return extractHostFromUrl(m);
    } catch (e) {}
    return '';
  }

  function setCdnFeedback(msg, durationMs) {
    cdnFeedbackText = msg;
    cdnFeedbackUntil = Date.now() + (durationMs || 5000);
    const menu = document.getElementById(MENU_ID);
    if (menu) renderSettingsMenuContent(menu);
  }

  async function probeManifestUrl(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CDN_PROBE_TIMEOUT_MS);
    const t0 = performance.now();
    try {
      const resp = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
      if (!resp.ok) return { ok: false, rttMs: Infinity };
      const text = await resp.text();
      const rttMs = Math.round(performance.now() - t0);
      return { ok: text.includes('<MPD') || text.includes('#EXTM3U'), rttMs };
    } catch (e) {
      return { ok: false, rttMs: Infinity };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchStreamPlayerData(channel, slot) {
    const apiUrl = `https://api.live.vkvideo.ru/v8/channel/${encodeURIComponent(channel)}/stream/slot/${encodeURIComponent(slot)}`;
    const resp = await fetch(apiUrl, { credentials: 'include', cache: 'no-store' });
    if (!resp.ok) return null;
    const json = await resp.json();
    const stream = json?.data?.stream || json?.data;
    if (!stream || !stream.playerData || !stream.playerData.urls) return null;
    return {
      playerData: stream.playerData,
      sharedPlayerData: stream.sharedPlayerData || null,
    };
  }

  async function findHealthyCdnCandidate(channel, slot, avoidHost) {
    const candidatesByHost = new Map();
    const maxAttempts = 4;

    for (let i = 0; i < maxAttempts; i++) {
      let data;
      try {
        data = await fetchStreamPlayerData(channel, slot);
      } catch (e) {
        data = null;
      }
      if (!data) continue;

      const sets = [data.playerData, data.sharedPlayerData].filter((s) => s && s.urls && s.urls.liveCMAF);
      for (const s of sets) {
        const mpd = s.urls.liveCMAF;
        const host = extractHostFromUrl(mpd);
        if (!host || host === avoidHost || candidatesByHost.has(host)) continue;
        candidatesByHost.set(host, { host, mpd, urls: s.urls, failoverHost: s.failoverHost || '' });
      }

      // Если уже нашли хотя бы одного кандидата не из чёрного списка — можно проверять.
      const cleanList = [...candidatesByHost.values()].filter((c) => !isHostBad(c.host));
      if (cleanList.length >= 2 || (cleanList.length >= 1 && i >= 1)) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const all = [...candidatesByHost.values()];
    if (!all.length) return null;
    // Сначала пробуем хосты не из ЧС, и только если все в ЧС — остальные отличные от текущего.
    const ordered = [
      ...all.filter((c) => !isHostBad(c.host)),
      ...all.filter((c) => isHostBad(c.host)),
    ];

    let best = null;
    for (const cand of ordered) {
      const probe = await probeManifestUrl(cand.mpd);
      if (probe.ok) {
        if (!best || probe.rttMs < best.rttMs) {
          best = { ...cand, rttMs: probe.rttMs };
        }
        // Если отклик быстрый (< 250 мс) и хост не в ЧС — берём сразу без лишнего ожидания.
        if (probe.rttMs < 250 && !isHostBad(cand.host)) break;
      } else {
        markHostBad(cand.host);
      }
    }
    return best;
  }

  async function applyCdnCandidate(api, oldHost, candidate) {
    const engine = api?.engine;
    let switched = false;

    // 1) Основной горячий путь: подменяем manifestUrlString (и связанные строковые URL-поля
    // на старом хосте) в DashProviderPlayer и дёргаем seekLive(0). Сохраняет <video>,
    // аудио-компрессор, громкость, качество и fullscreen без перезагрузки страницы и чата.
    if (engine && typeof engine.seekLive === 'function') {
      try {
        let patched = false;
        for (const key of Object.keys(engine)) {
          const val = engine[key];
          if (typeof val === 'string' && oldHost && val.includes(oldHost) && val.includes('.mpd')) {
            engine[key] = candidate.mpd;
            patched = true;
          }
        }
        if (!patched && typeof engine.manifestUrlString === 'string') {
          engine.manifestUrlString = candidate.mpd;
          patched = true;
        }
        if (patched) {
          lastReloadAt = Date.now();
          reloadLivePreviewUntil = lastReloadAt + RELOAD_LIVE_PREVIEW_MS;
          await engine.seekLive(0);
          switched = true;
        }
      } catch (e) {}
    }

    // Проверяем через 1.2 с, реально ли плеер перешёл на новый хост.
    if (switched) {
      await new Promise((r) => setTimeout(r, 1200));
      const nowHost = getCurrentCdnHost(getPlayerApi());
      if (nowHost === candidate.host) return true;
    }

    // 2) Резервный горячий путь: обновляем конфиг плеера через updatePlayer() с новыми urls.
    try {
      const el = api?.el;
      if (el && el.videoConfig && typeof el.updatePlayer === 'function') {
        const nextCfg = { ...el.videoConfig };
        if (nextCfg.urls && typeof nextCfg.urls === 'object') {
          nextCfg.urls = { ...nextCfg.urls, ...candidate.urls };
        }
        if (candidate.failoverHost && 'failoverHost' in nextCfg) {
          nextCfg.failoverHost = candidate.failoverHost;
        }
        lastReloadAt = Date.now();
        reloadLivePreviewUntil = lastReloadAt + RELOAD_LIVE_PREVIEW_MS;
        qualityEnforcedForEl = null;
        el.updatePlayer(nextCfg);
        await new Promise((r) => setTimeout(r, 1400));
        const nowHost = getCurrentCdnHost(getPlayerApi());
        if (nowHost === candidate.host || (oldHost && nowHost && nowHost !== oldHost)) return true;
      }
    } catch (e) {}

    return switched;
  }

  async function switchCdnServer(isManual) {
    if (cdnSwitching) return;
    const api = getPlayerApi();
    if (!api) return;
    try {
      if (api.info.isLive$?.getValue?.() === false) {
        if (isManual) setCdnFeedback('Только для лайва', 3000);
        return;
      }
    } catch (e) {}

    const slotInfo = getStreamSlotInfo();
    if (!slotInfo) {
      if (isManual) setCdnFeedback('Канал не найден', 3000);
      return;
    }

    const oldHost = getCurrentCdnHost(api);
    if (oldHost) markHostBad(oldHost);
    if (isManual) autoCdnSwitchesCount = 0;

    cdnSwitching = true;
    lastCdnSwitchAt = Date.now();
    cdnStallTimestamps = [];
    setCdnFeedback('Ищу быстрый CDN...', 10000);

    try {
      const candidate = await findHealthyCdnCandidate(slotInfo.channel, slotInfo.slot, oldHost);
      if (!candidate) {
        setCdnFeedback('Другой CDN не найден', 4000);
        return;
      }
      setCdnFeedback(`→ ${shortHostName(candidate.host)} (${candidate.rttMs} мс)...`, 8000);
      const ok = await applyCdnCandidate(api, oldHost, candidate);
      if (ok) {
        lastStatusInfo.cdnHost = candidate.host;
        pulseBadge();
        setCdnFeedback(`✓ ${shortHostName(candidate.host)} (${candidate.rttMs} мс)`, 6000);
      } else {
        setCdnFeedback('Плеер не сменил CDN', 4000);
      }
    } catch (e) {
      setCdnFeedback('Ошибка смены CDN', 4000);
    } finally {
      cdnSwitching = false;
      const menu = document.getElementById(MENU_ID);
      if (menu) renderSettingsMenuContent(menu);
    }
  }

  function recordCdnStall(video) {
    if (!video || video.paused || video.ended || video.seeking) return;
    if (navigator.onLine === false) return;
    const now = Date.now();
    if (now - playerInitAt < 10000) return;
    if (now - lastReloadAt < 8000) return;
    if (now - lastCdnSwitchAt < 10000) return;
    if (now - lastCdnStallRecordedAt < CDN_STALL_DEBOUNCE_MS) return;

    lastCdnStallRecordedAt = now;
    cdnStallTimestamps.push(now);
    cdnStallTimestamps = cdnStallTimestamps.filter((ts) => now - ts <= CDN_STALL_WINDOW_MS);

    if (
      settings.autoSwitchCdn &&
      !cdnSwitching &&
      cdnStallTimestamps.length >= CDN_STALL_THRESHOLD &&
      autoCdnSwitchesCount < CDN_MAX_AUTO_SWITCHES &&
      now - lastCdnSwitchAt >= CDN_AUTO_SWITCH_COOLDOWN_MS
    ) {
      const api = getPlayerApi();
      if (api && !isUserInDvr(api)) {
        autoCdnSwitchesCount++;
        switchCdnServer(false);
      }
    }
  }

  let trackedVideoEl = null;
  function bindVideoListeners(video) {
    if (!video || video === trackedVideoEl) return;
    trackedVideoEl = video;
    const onStall = () => {
      if (video.paused || video.seeking) return;
      recordCdnStall(video);
      if (!settings.antiLag) return;
      const now = Date.now();
      if (now - lastReloadAt < 5000) return;
      if (now - lastStallAt < 4000) return;
      lastStallAt = now;
      lastRelaxAt = now;
      stallCount = Math.min(8, stallCount + 1);
      if (currentTargetOffsetMs < TARGET_OFFSET_MAX_MS) {
        currentTargetOffsetMs = Math.min(TARGET_OFFSET_MAX_MS, currentTargetOffsetMs + STALL_BUMP_MS);
      }
    };
    video.addEventListener('waiting', onStall);
    video.addEventListener('stalled', onStall);
    video.addEventListener('timeupdate', () => {
      if (!video.seeking && Number.isFinite(video.currentTime)) {
        lastKnownVideoTime = video.currentTime;
      }
    });
    video.addEventListener('seeking', () => {
      const now = Date.now();
      if (now - lastReloadAt < 3500 || now - lastHardReloadAt < 4000 || now - lastCdnSwitchAt < 3500) return;
      if (lastKnownVideoTime !== null && Number.isFinite(video.currentTime)) {
        if (video.currentTime < lastKnownVideoTime - 3) {
          userInDvr = true;
        } else if (video.currentTime > lastKnownVideoTime + 3 && video.seekable && video.seekable.length) {
          const sEnd = video.seekable.end(video.seekable.length - 1);
          if (sEnd - video.currentTime < 6) userInDvr = false;
        }
      }
    });
  }

  function resetPlayerState(el) {
    trackedPlayerEl = el;
    playerInitAt = Date.now();
    originalLlTuning = null;
    currentTargetOffsetMs = settings.targetOffsetMs;
    lastStallAt = 0;
    lastRelaxAt = Date.now();
    stallCount = 0;
    highLagStreak = 0;
    lastReloadAt = 0;
    lastHardReloadAt = 0;
    reloadLivePreviewUntil = 0;
    effectiveReloadThresholdS = settings.reloadThresholdS;
    consecutiveHighReloads = 0;
    pendingReloadCheckAt = 0;
    userInDvr = false;
    lastKnownVideoTime = null;
    fallbackCatchupActive = false;
    fallbackSlowdownActive = false;
    antiStutterActive = false;
    displayedLag = null;
    lastLagDisplayAt = 0;
    lagWindowSamples = [];
    cdnStallTimestamps = [];
    lastCdnStallRecordedAt = 0;
    autoCdnSwitchesCount = 0;
    cdnFeedbackText = '';
    cdnFeedbackUntil = 0;
  }

  function getTrackHeight(track) {
    if (track?.size && typeof track.size.height === 'number' && track.size.height > 0) {
      return track.size.height;
    }
    const q = String(track?.quality || '');
    const m = q.match(/(\d{3,4})/);
    return m ? Number(m[1]) : 0;
  }

  function getTrackFpsOrBitrate(track) {
    const fps = typeof track?.fps === 'number' ? track.fps : 0;
    const br = typeof track?.bitrate === 'number' ? track.bitrate : 0;
    return fps * 1e9 + br;
  }

  // Подбирает нужный трек под preferredQuality:
  // - 'max' -> максимальная высота (при равной высоте — выше FPS/битрейт)
  // - '1440'/'1080'/'720'/... -> ближайший по высоте (например 640p при выборе 720p);
  //   при равной дистанции предпочитаем <= цели, при равной высоте — выше FPS/битрейт.
  function pickVideoTrack(tracks, pref) {
    const valid = tracks.filter((t) => getTrackHeight(t) > 0);
    if (!valid.length) return tracks[tracks.length - 1];

    if (pref === 'max') {
      return valid.reduce((best, cur) => {
        const bh = getTrackHeight(best);
        const ch = getTrackHeight(cur);
        if (ch !== bh) return ch > bh ? cur : best;
        return getTrackFpsOrBitrate(cur) > getTrackFpsOrBitrate(best) ? cur : best;
      });
    }

    const targetH = Number(pref);
    if (!Number.isFinite(targetH) || targetH <= 0) return valid[valid.length - 1];

    return valid.reduce((best, cur) => {
      const bh = getTrackHeight(best);
      const ch = getTrackHeight(cur);
      const bd = Math.abs(bh - targetH);
      const cd = Math.abs(ch - targetH);
      if (cd !== bd) return cd < bd ? cur : best;
      if (ch !== bh) {
        // При равной дистанции (например 640p vs 800p для 720p) берём не превышающий цель
        const curFits = ch <= targetH;
        const bestFits = bh <= targetH;
        if (curFits !== bestFits) return curFits ? cur : best;
        return ch > bh ? cur : best;
      }
      return getTrackFpsOrBitrate(cur) > getTrackFpsOrBitrate(best) ? cur : best;
    });
  }

  function enforcePreferredQuality(api) {
    if (settings.preferredQuality === 'auto') return;
    if (qualityEnforcedForEl === api.el) return;
    try {
      const tracks = api.info.availableVideoTracks$.getValue();
      if (!tracks || !tracks.length) return;
      const targetTrack = pickVideoTrack(tracks, settings.preferredQuality);
      if (!targetTrack) return;
      const currentTrack = api.info.currentVideoTrack$?.getValue?.();
      const current = api.info.currentQuality$.getValue();
      const isAuto = api.info.isAutoQualityEnabled$.getValue();
      const sameTrack = currentTrack ? currentTrack === targetTrack : current === targetTrack.quality;
      if (isAuto || !sameTrack) {
        const desired = api.desiredState;
        if (
          desired &&
          desired.autoVideoTrackSwitching && typeof desired.autoVideoTrackSwitching.setState === 'function' &&
          desired.videoTrack && typeof desired.videoTrack.setState === 'function'
        ) {
          desired.autoVideoTrackSwitching.setState(false);
          desired.videoTrack.setState(targetTrack);
        } else if (api.actions && typeof api.actions.setQuality === 'function') {
          api.actions.setQuality(targetTrack.quality, false);
        }
      }
      qualityEnforcedForEl = api.el;
    } catch (e) {}
  }

  function enforceLowLatencyOnce(api) {
    if (lowLatencyEnforcedForEl === api.el) return;
    try {
      const isLive = api.info.isLive$?.getValue?.();
      if (isLive === undefined) return;
      if (isLive) {
        const want = !!settings.lowLatency;
        const current = api.desiredState?.isLowLatency?.getState?.();
        if (current !== want) {
          if (typeof api.player.setLiveLowLatency === 'function') {
            api.player.setLiveLowLatency(want);
          } else if (typeof api.desiredState?.isLowLatency?.setState === 'function') {
            api.desiredState.isLowLatency.setState(want);
          } else if (typeof api.el?.setLiveLowLatency === 'function') {
            api.el.setLiveLowLatency(want);
          }
        }
      }
      lowLatencyEnforcedForEl = api.el;
    } catch (e) {}
  }

  function getBufferedAhead(video, api) {
    let mediaBuf = null;
    if (video && video.buffered && video.buffered.length) {
      try {
        const ct = video.currentTime;
        for (let i = 0; i < video.buffered.length; i++) {
          const start = video.buffered.start(i);
          const end = video.buffered.end(i);
          if (ct >= start - 0.5 && ct <= end + 0.5) {
            mediaBuf = Math.max(0, end - ct);
            break;
          }
        }
        if (mediaBuf === null) {
          mediaBuf = Math.max(0, video.buffered.end(video.buffered.length - 1) - ct);
        }
      } catch (e) {}
    }
    // На проблемных CDN аудио-буфер может быть огромным, пока видео-буфер падает <1 с -
    // учитываем также нативный видео-буфер плеера, если он доступен.
    let nativeVideoBuf = null;
    try {
      const nv = api?.info?.currentNativeVideoBuffer$?.getValue?.();
      if (typeof nv === 'number' && Number.isFinite(nv) && nv >= 0) {
        nativeVideoBuf = nv > 100 ? nv / 1000 : nv;
      }
    } catch (e) {}
    if (mediaBuf !== null && nativeVideoBuf !== null) return Math.min(mediaBuf, nativeVideoBuf);
    return mediaBuf !== null ? mediaBuf : nativeVideoBuf;
  }

  // Определяем реальный DVR (когда зритель сам отмотал назад), не путая его с естественным
  // отставанием стрима (при сталлах/0.9x VK сам переводит engine.isActiveLive$ в false, что
  // раньше ошибочно отключало авторелоад при большом лаге).
  function isUserInDvr(api, lag) {
    if (!userInDvr) return false;
    try {
      if (api?.engine?.isActiveLive$?.getValue?.() === true) {
        userInDvr = false;
        return false;
      }
    } catch (e) {}
    if (typeof lag === 'number' && lag < 5) {
      userInDvr = false;
      return false;
    }
    return true;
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
    // 5 секунд после ресинка показываем живой лаг каждую секунду, чтобы не
    // "замораживать" старую цифру до завершения асинхронного seekLive(0).
    reloadLivePreviewUntil = now + RELOAD_LIVE_PREVIEW_MS;
    highLagStreak = 0;
    lastLagDisplayAt = 0;
    lagWindowSamples = [];
    userInDvr = false;
    if (isManual) {
      effectiveReloadThresholdS = settings.reloadThresholdS;
      consecutiveHighReloads = 0;
      pendingReloadCheckAt = 0;
    } else {
      pendingReloadCheckAt = now + 6000;
    }
    pulseBadge();

    const api = getPlayerApi();
    const video = findDeep(document, 'video');
    const prevTime = video ? video.currentTime : null;
    const lagBefore = getLag(api, video);

    try {
      if (api && api.actions && api.actions.switchToActiveLive) {
        api.actions.switchToActiveLive();
        // Если стрим уже был на position=0 (atLiveEdge), switchToActiveLive() часто
        // ничего не делает в desiredState.seekState — проверяем через 200 мс (и для ручного,
        // и для авторелоада) и напрямую дёргаем engine.seekLive(0) для реального обновления MPD.
        if (api.engine && typeof api.engine.seekLive === 'function') {
          setTimeout(() => {
            try {
              const curLag = getLag(getPlayerApi(), video);
              const stillSame = video && prevTime !== null && !video.seeking && Math.abs(video.currentTime - prevTime) < 0.8;
              const stillLagging = typeof curLag === 'number' && curLag > Math.max(settings.reloadThresholdS, 8);
              if (stillSame || stillLagging) {
                const res = api.engine.seekLive(0);
                if (res && typeof res.catch === 'function') res.catch(() => {});
              }
            } catch (e) {}
          }, 200);
        }
        // Через 1.4 с проверяем, реально ли упал лаг. Если ни switchToActiveLive(), ни seekLive(0)
        // не сбросили отставание (типично при зависшем MPD/таймлайне на 18–35 с), прыгаем в край
        // seekable или делаем горячий реконнект плеера через updatePlayer() без перезагрузки страницы и чата.
        setTimeout(() => {
          try {
            const curApi = getPlayerApi();
            const curVideo = findDeep(document, 'video');
            if (!curVideo || !curVideo.isConnected || curVideo.paused) return;
            const curLag = getLag(curApi, curVideo);
            const threshold = Math.max(settings.reloadThresholdS, 8);
            const stillHigh = typeof curLag === 'number' && curLag < LAG_SANITY_MAX && curLag > threshold;
            const didDrop = typeof lagBefore === 'number' && typeof curLag === 'number' && (lagBefore - curLag) >= 4;
            if (!stillHigh || didDrop) return;

            if (curVideo.seekable && curVideo.seekable.length) {
              const sEnd = curVideo.seekable.end(curVideo.seekable.length - 1);
              if (sEnd - curVideo.currentTime > 4) {
                curVideo.currentTime = Math.max(0, sEnd - 1.5);
                return;
              }
            }

            const el = curApi?.el;
            if (el && el.videoConfig && typeof el.updatePlayer === 'function') {
              const t = Date.now();
              if (isManual || t - lastHardReloadAt >= 25000) {
                lastHardReloadAt = t;
                lastReloadAt = t;
                reloadLivePreviewUntil = t + RELOAD_LIVE_PREVIEW_MS;
                if (!isManual) pendingReloadCheckAt = t + 6500;
                qualityEnforcedForEl = null;
                lowLatencyEnforcedForEl = null;
                el.updatePlayer({ ...el.videoConfig });
              }
            }
          } catch (e) {}
        }, 1400);
        return;
      }
    } catch (e) {}

    const liveBtn = findDeep(document, '[data-testid="btn-live-offset"], [data-testid="btn-live"]');
    if (liveBtn && !liveBtn.disabled) {
      liveBtn.click();
      return;
    }

    if (video && video.seekable && video.seekable.length) {
      video.currentTime = Math.max(0, video.seekable.end(video.seekable.length - 1) - 0.5);
      if (video.paused) video.play().catch(() => {});
    }
  }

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

    const now = Date.now();
    const minTargetMs = settings.targetOffsetMs;
    if (currentTargetOffsetMs < minTargetMs) {
      currentTargetOffsetMs = minTargetMs;
    }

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

    const pausedOrDvr = video.paused || video.ended || isUserInDvr(api, lag);

    // 1) Авторелоад (независимый переключатель).
    // Не блокируем по bufAhead: у лайв-плеера VK буфер вперёд ограничен ~2-5 с даже
    // когда стрим отстал на 18–35 с. От бесконечных релоадов на каналах с высокой
    // базовой задержкой защищает адаптивный порог (consecutiveHighReloads >= 2).
    if (!settings.autoReload || pausedOrDvr || navigator.onLine === false) {
      highLagStreak = 0;
    } else if (typeof lag === 'number' && lag > effectiveReloadThresholdS && lag < LAG_SANITY_MAX) {
      highLagStreak++;
      if (highLagStreak >= AUTO_RELOAD_CONFIRM_TICKS && now - lastReloadAt >= AUTO_RELOAD_COOLDOWN_MS) {
        softReload(false);
        return;
      }
    } else {
      highLagStreak = 0;
    }

    // 2) Умный антилаг / автодогон (независимый переключатель).
    if (!settings.antiLag) {
      restoreNativeTuning(api);
      antiStutterActive = false;
      if (fallbackCatchupActive || fallbackSlowdownActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
        fallbackSlowdownActive = false;
      }
      lastStatusInfo = { ...lastStatusInfo, bufAhead, mode: 'выкл' };
      return;
    }

    if (pausedOrDvr) {
      antiStutterActive = false;
      if (fallbackCatchupActive || fallbackSlowdownActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
        fallbackSlowdownActive = false;
      }
      lastStatusInfo = { ...lastStatusInfo, bufAhead, mode: isUserInDvr(api, lag) ? 'DVR' : 'пауза' };
      return;
    }

    // Анти-фриз замедление до 0.90x при критически малом буфере (с гистерезисом):
    // при цели 4.0 с включается ниже 1.8 с и отпускает на >= 2.4 с; при низких целях
    // адаптируется как 55% от цели. Выключаем при лаге выше порога релоада (берем именно
    // пользовательский порог, а не задранный), чтобы замедление никогда не раздувало лаг.
    const targetSec = currentTargetOffsetMs / 1000;
    const stutterEngageS = Math.min(1.8, Math.max(0.9, targetSec * 0.55));
    const stutterReleaseS = Math.min(targetSec, stutterEngageS + 0.6);
    const lagTooHighForSlowdown = typeof lag === 'number' && lag > settings.reloadThresholdS;
    if (settings.antiStutterSlowdown && !lagTooHighForSlowdown && bufAhead !== null && now - lastReloadAt > 3000) {
      if (!antiStutterActive && bufAhead < stutterEngageS) {
        antiStutterActive = true;
      } else if (antiStutterActive && bufAhead >= stutterReleaseS) {
        antiStutterActive = false;
      }
    } else {
      antiStutterActive = false;
    }

    // Не позволяем плееру VK самому тормозить стрим до 0.9x, когда лаг уже выше порога релоада.
    if (lagTooHighForSlowdown && video.readyState >= 3 && video.playbackRate < 0.99) {
      video.playbackRate = 1.0;
    }

    // Адаптивная защита от голодания буфера + backoff интервала возврата цели вниз
    // на нестабильных CDN (чтобы не душить буфер каждые 45 с при частых сталлах).
    const relaxIntervalMs = Math.min(STALL_RELAX_MAX_MS, STALL_RELAX_BASE_MS * Math.max(1, stallCount));
    if (bufAhead !== null && bufAhead < 1.3 && now - lastReloadAt > 5000 && now - lastStallAt > 4000) {
      lastStallAt = now;
      lastRelaxAt = now;
      stallCount = Math.min(8, stallCount + 1);
      currentTargetOffsetMs = Math.min(TARGET_OFFSET_MAX_MS, currentTargetOffsetMs + 300);
    } else if (
      currentTargetOffsetMs > minTargetMs &&
      now - lastStallAt >= relaxIntervalMs &&
      now - lastRelaxAt >= relaxIntervalMs
    ) {
      currentTargetOffsetMs = Math.max(minTargetMs, currentTargetOffsetMs - STALL_RELAX_MS);
      if (stallCount > 0) stallCount--;
      lastRelaxAt = now;
    }

    const engine = api?.engine;
    const nativeLlActive = !!(
      ll &&
      engine?.isLowLatency$?.getValue?.() === true &&
      engine?.isActiveLive$?.getValue?.() !== false
    );

    if (nativeLlActive) {
      fallbackCatchupActive = false;
      fallbackSlowdownActive = false;
      lastStatusInfo = { ...lastStatusInfo, bufAhead, mode: antiStutterActive ? 'LL 0.9x' : 'LL-CMAF' };
      const smoothedMs = engine?.liveBuffer?.smoothed$?.getValue?.();
      const currentBufMs = typeof smoothedMs === 'number'
        ? smoothedMs
        : (bufAhead !== null ? bufAhead * 1000 : currentTargetOffsetMs);

      // Зона нечувствительности пропорциональна длине сегмента (на 2-секундных сегментах
      // даём ±500 мс вместо ±200 мс, чтобы скорость не дёргалась туда-сюда на каждом чанке).
      let segLenMs = 1000;
      try {
        const sl = api.info.currentVideoSegmentLength$?.getValue?.();
        if (typeof sl === 'number' && sl >= 0.5 && sl <= 10) segLenMs = sl * 1000;
      } catch (e) {}
      const deviationMs = Math.max(TARGET_OFFSET_DEVIATION_MIN_MS, Math.min(600, Math.round(segLenMs * 0.25)));

      if (lagTooHighForSlowdown) {
        // При лаге > порога не просим плеер копить 4–6 с буфера (что включает 0.9x внутри VK),
        // а поджимаем цель до минимума, чтобы он только ускорялся до момента релоада.
        ll.maxTargetOffset = TARGET_OFFSET_MIN_LIMIT_MS;
        ll.maxTargetOffsetDeviation = deviationMs;
        ll.playbackCatchupSpeedup = CATCHUP_SPEEDUP_FAST;
      } else {
        ll.maxTargetOffset = currentTargetOffsetMs;
        ll.maxTargetOffsetDeviation = deviationMs;
        if (antiStutterActive && currentBufMs < currentTargetOffsetMs) {
          // Аварийное замедление 0.90x (в рамках манифеста min="0.9") — буфер отрастает в 2 раза быстрее.
          ll.playbackCatchupSpeedup = CATCHUP_SLOWDOWN_EMERGENCY;
        } else if (currentBufMs > currentTargetOffsetMs + deviationMs + CATCHUP_FAST_CUSHION_MS) {
          // Включаем 1.08x–1.10x только когда буфер уверенно выше цели + deviation + 600 мс.
          ll.playbackCatchupSpeedup = lag > 6 ? CATCHUP_SPEEDUP_FAST : CATCHUP_SPEEDUP_NORMAL;
        } else {
          ll.playbackCatchupSpeedup = CATCHUP_SLOWDOWN;
        }
      }
      return;
    }

    // Фоллбэк для стримов без активного DASH_LIVE_CMAF low-latency.
    lastStatusInfo = { ...lastStatusInfo, bufAhead, mode: antiStutterActive ? '0.9x' : 'fallback' };
    const targetS = Math.max(1.8, currentTargetOffsetMs / 1000);
    if (video.readyState < 3 || bufAhead === null) {
      if (fallbackCatchupActive || fallbackSlowdownActive) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
        fallbackSlowdownActive = false;
      }
      return;
    }

    if (antiStutterActive) {
      fallbackCatchupActive = false;
      fallbackSlowdownActive = true;
      if (Math.abs(video.playbackRate - 0.9) > 0.01) video.playbackRate = 0.9;
      return;
    }
    if (fallbackSlowdownActive) {
      video.playbackRate = 1.0;
      fallbackSlowdownActive = false;
    }

    if (!fallbackCatchupActive) {
      if (lag > targetS + 0.8 && bufAhead > targetS + 0.8) {
        video.playbackRate = lag > targetS + 3 ? 1.10 : 1.06;
        fallbackCatchupActive = true;
      }
    } else {
      if (lag <= targetS + 0.2 || bufAhead <= targetS) {
        video.playbackRate = 1.0;
        fallbackCatchupActive = false;
      } else {
        const desiredRate = lag > targetS + 3 ? 1.10 : 1.06;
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

  // --- Поповер настроек (иерархическое меню) ---
  const uiExpanded = {
    player: true,
    audio: false,
    chat: true,
    twitch: true,
    noise: false,
  };

  function isMenuOpen() {
    return !!document.getElementById(MENU_ID);
  }

  function closeSettingsMenu() {
    document.getElementById(MENU_ID)?.remove();
    document.querySelector(`#${PANEL_ID} .vklm-gear`)?.classList.remove('vklm-gear-open');
  }

  function positionSettingsMenu(menu, badge) {
    if (!menu || !badge) return;
    const bRect = badge.getBoundingClientRect();
    const mWidth = menu.offsetWidth || 284;
    const mHeight = menu.offsetHeight || 320;
    let left = bRect.right - mWidth;
    if (left < 8) left = 8;
    if (left + mWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mWidth - 8);
    let top = bRect.bottom + 8;
    if (top + mHeight > window.innerHeight - 8) {
      top = Math.max(8, bRect.top - mHeight - 8);
    }
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function renderSettingsMenuContent(menu) {
    const bufText = lastStatusInfo.bufAhead !== null ? `${lastStatusInfo.bufAhead.toFixed(1)} с` : '—';
    const curTargetText = `${(currentTargetOffsetMs / 1000).toFixed(1)} с`;
    const chKey = getChannelKey();
    const chAudio = getChannelAudio();
    const audioActiveCount = (chAudio.compressor ? 1 : 0) + (chAudio.voiceBoost ? 1 : 0);
    const audioTitle = chKey ? `Звук (${chKey})` : 'Звук канала';
    const chTwitch = getChannelTwitch();
    const suggestedTw = getSuggestedTwitchName();
    const twBadgeText = chTwitch.mode === 'off'
      ? 'выкл'
      : (chTwitch.mode === 'merged' ? 'мульти' : 'вкладка');
    const twMeta = getTwitchStatusMeta();
    const bonusSuffix = claimedBonusesCount > 0 ? ` · Бонусов: ${claimedBonusesCount}` : '';
    const rttSuffix = typeof lastStatusInfo.rttMs === 'number' ? ` · ${lastStatusInfo.rttMs} мс` : '';
    const cdnLine = (cdnFeedbackText && Date.now() < cdnFeedbackUntil)
      ? cdnFeedbackText
      : `${shortHostName(lastStatusInfo.cdnHost)}${rttSuffix}`;
    const noiseActiveCount = [
      settings.hideWelcome,
      settings.hideNewMember,
      settings.hidePinned,
      settings.hideMarkedHeader,
    ].filter(Boolean).length;
    const qualityOptsHtml = QUALITY_OPTIONS.map(
      (opt) => `<option value="${opt.value}"${settings.preferredQuality === opt.value ? ' selected' : ''}>${opt.label}</option>`
    ).join('');

    menu.innerHTML = `
      <div class="vkle-header">
        <span class="vkle-title">VK Video Live Enhancer</span>
        <button type="button" class="vkle-reset" data-action="reset" title="Сбросить настройки по умолчанию">Сброс</button>
      </div>

      <div class="vkle-section-head" data-collapse="player">
        <span>Плеер</span>
        <span class="vkle-caret">${uiExpanded.player ? '▾' : '▸'}</span>
      </div>
      ${uiExpanded.player ? `
        <div class="vkle-section-body">
          <div class="vkle-row">
            <span title="Режим низкой задержки плеера VK (DASH LL-CMAF). Выключение переводит на обычные сегменты — помогает при обрывах на проблемных CDN">Низкая задержка (LL)</span>
            <button type="button" class="vkle-switch" data-key="lowLatency" role="switch" aria-checked="${settings.lowLatency}"></button>
          </div>

          <div class="vkle-row">
            <span>Умный антилаг</span>
            <button type="button" class="vkle-switch" data-key="antiLag" role="switch" aria-checked="${settings.antiLag}"></button>
          </div>
          ${settings.antiLag ? `
            <div class="vkle-tree">
              <div class="vkle-subrow">
                <span>Целевой буфер</span>
                <div class="vkle-stepper">
                  <button type="button" class="vkle-step-btn" data-step="targetOffsetMs" data-delta="-200">−</button>
                  <span class="vkle-step-val">${(settings.targetOffsetMs / 1000).toFixed(1)} с</span>
                  <button type="button" class="vkle-step-btn" data-step="targetOffsetMs" data-delta="200">+</button>
                </div>
              </div>
              <div class="vkle-subrow">
                <span title="При падении буфера <1.8 с (или <55% цели) замедляет видео до 0.90x до восстановления, чтобы убрать заикания">Анти-фриз (0.9x)</span>
                <button type="button" class="vkle-switch" data-key="antiStutterSlowdown" role="switch" aria-checked="${settings.antiStutterSlowdown}"></button>
              </div>
            </div>
          ` : ''}

          <div class="vkle-row">
            <span>Авторелоад при лаге</span>
            <button type="button" class="vkle-switch" data-key="autoReload" role="switch" aria-checked="${settings.autoReload}"></button>
          </div>
          ${settings.autoReload ? `
            <div class="vkle-tree">
              <div class="vkle-subrow">
                <span>Порог релоада</span>
                <div class="vkle-stepper">
                  <button type="button" class="vkle-step-btn" data-step="reloadThresholdS" data-delta="-2">−</button>
                  <span class="vkle-step-val">${settings.reloadThresholdS} с</span>
                  <button type="button" class="vkle-step-btn" data-step="reloadThresholdS" data-delta="2">+</button>
                </div>
              </div>
            </div>
          ` : ''}

          <div class="vkle-row">
            <span>Авто-смена плохого CDN</span>
            <button type="button" class="vkle-switch" data-key="autoSwitchCdn" role="switch" aria-checked="${settings.autoSwitchCdn}"></button>
          </div>
          <div class="vkle-tree">
            <div class="vkle-subrow">
              <span class="vkle-cdn-info" title="${lastStatusInfo.cdnHost || 'CDN не определён'}">${cdnLine}</span>
              <button type="button" class="vkle-action-btn" data-action="switchCdn"${cdnSwitching ? ' disabled' : ''}>${cdnSwitching ? 'Поиск...' : 'Сменить CDN'}</button>
            </div>
          </div>

          <div class="vkle-row">
            <span>Качество видео</span>
            <select class="vkle-select" data-select="preferredQuality">${qualityOptsHtml}</select>
          </div>

          <div class="vkle-row">
            <span>Обновление таймера</span>
            <div class="vkle-seg">
              <button type="button" class="vkle-seg-btn ${settings.lagDisplayIntervalS === 1 ? 'vkle-seg-active' : ''}" data-seg="lagDisplayIntervalS" data-val="1">1 с</button>
              <button type="button" class="vkle-seg-btn ${settings.lagDisplayIntervalS === 5 ? 'vkle-seg-active' : ''}" data-seg="lagDisplayIntervalS" data-val="5">5 с</button>
            </div>
          </div>

          <div class="vkle-row">
            <span class="vkle-group-toggle" data-collapse="audio" title="Настройки звука сохраняются отдельно для каждого канала">
              <span class="vkle-caret">${uiExpanded.audio ? '▾' : '▸'}</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${audioTitle}</span>
              <span class="vkle-count">${audioActiveCount}/2</span>
            </span>
          </div>
          ${uiExpanded.audio ? `
            <div class="vkle-tree">
              <div class="vkle-subrow">
                <span title="Выравнивание тихих и громких звуков через Web Audio API">Компрессор</span>
                <button type="button" class="vkle-switch" data-channel-key="compressor" role="switch" aria-checked="${chAudio.compressor}"></button>
              </div>
              <div class="vkle-subrow">
                <span title="Частотный акцент речи (срез гула + подъём 2.4 кГц + лимитер)">Усиление голоса</span>
                <button type="button" class="vkle-switch" data-channel-key="voiceBoost" role="switch" aria-checked="${chAudio.voiceBoost}"></button>
              </div>
              ${chAudio.voiceBoost ? `
                <div class="vkle-tree">
                  <div class="vkle-subrow">
                    <span>Сила</span>
                    <div class="vkle-seg">
                      <button type="button" class="vkle-seg-btn ${chAudio.voiceStrength === 'soft' ? 'vkle-seg-active' : ''}" data-channel-seg="voiceStrength" data-val="soft">Мягкое</button>
                      <button type="button" class="vkle-seg-btn ${chAudio.voiceStrength === 'strong' ? 'vkle-seg-active' : ''}" data-channel-seg="voiceStrength" data-val="strong">Сильное</button>
                    </div>
                  </div>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      ` : ''}

      <div class="vkle-sep"></div>

      <div class="vkle-section-head" data-collapse="chat">
        <span>Чат</span>
        <span class="vkle-caret">${uiExpanded.chat ? '▾' : '▸'}</span>
      </div>
      ${uiExpanded.chat ? `
        <div class="vkle-section-body">
          <div class="vkle-row">
            <span class="vkle-group-toggle" data-collapse="twitch" title="Подключение чата Twitch для этого канала (мультичат или отдельная вкладка)">
              <span class="vkle-caret">${uiExpanded.twitch ? '▾' : '▸'}</span>
              <span>Twitch-чат</span>
              <span class="vkle-count">${twBadgeText}</span>
            </span>
          </div>
          ${uiExpanded.twitch ? `
            <div class="vkle-tree">
              <div class="vkle-input-row">
                <input type="text" class="vkle-input" data-input="twitchChannel" placeholder="${suggestedTw ? `ник (напр. ${suggestedTw})` : 'ник или ссылка Twitch'}" value="${chTwitch.channel}">
                <button type="button" class="vkle-action-btn" data-action="applyTwitch">OK</button>
              </div>
              <div class="vkle-subrow">
                <span>Режим</span>
                <div class="vkle-seg">
                  <button type="button" class="vkle-seg-btn ${chTwitch.mode === 'embed' ? 'vkle-seg-active' : ''}" data-tw-mode="embed">Вкладка</button>
                  <button type="button" class="vkle-seg-btn ${chTwitch.mode === 'merged' ? 'vkle-seg-active' : ''}" data-tw-mode="merged">Мульти</button>
                  <button type="button" class="vkle-seg-btn ${chTwitch.mode === 'off' ? 'vkle-seg-active' : ''}" data-tw-mode="off">Выкл</button>
                </div>
              </div>
              <div class="vkle-tw-status"><span class="vkle-tw-dot ${twMeta.cls}"></span><span>${twMeta.text}</span></div>
            </div>
          ` : ''}

          <div class="vkle-row">
            <span>Авто-сбор баллов</span>
            <button type="button" class="vkle-switch" data-key="autoClaimPoints" role="switch" aria-checked="${settings.autoClaimPoints}"></button>
          </div>

          <div class="vkle-row">
            <span>Таймстампы (ЧЧ:ММ:СС)</span>
            <button type="button" class="vkle-switch" data-key="chatTimestamps" role="switch" aria-checked="${settings.chatTimestamps}"></button>
          </div>

          <div class="vkle-row">
            <span>Шрифт чата (свой)</span>
            <button type="button" class="vkle-switch" data-key="customFontEnabled" role="switch" aria-checked="${settings.customFontEnabled}"></button>
          </div>
          ${settings.customFontEnabled ? `
            <div class="vkle-tree">
              <div class="vkle-subrow">
                <span>Размер шрифта</span>
                <div class="vkle-stepper">
                  <button type="button" class="vkle-step-btn" data-step="chatFontSize" data-delta="-1">−</button>
                  <span class="vkle-step-val">${settings.chatFontSize} px</span>
                  <button type="button" class="vkle-step-btn" data-step="chatFontSize" data-delta="1">+</button>
                </div>
              </div>
            </div>
          ` : ''}

          <div class="vkle-row">
            <span>Зебра и разделитель</span>
            <button type="button" class="vkle-switch" data-key="chatZebra" role="switch" aria-checked="${settings.chatZebra}"></button>
          </div>

          <div class="vkle-row">
            <span class="vkle-group-toggle" data-collapse="noise">
              <span class="vkle-caret">${uiExpanded.noise ? '▾' : '▸'}</span>
              <span>Скрыть лишний шум</span>
              <span class="vkle-count">${settings.hideNoiseMaster ? noiseActiveCount : 0}/4</span>
            </span>
            <button type="button" class="vkle-switch" data-key="hideNoiseMaster" role="switch" aria-checked="${settings.hideNoiseMaster}"></button>
          </div>
          ${uiExpanded.noise ? `
            <div class="vkle-tree ${settings.hideNoiseMaster ? '' : 'vkle-disabled'}">
              <div class="vkle-subrow">
                <span>«Добро пожаловать в чат»</span>
                <button type="button" class="vkle-switch" data-key="hideWelcome" role="switch" aria-checked="${settings.hideWelcome}"></button>
              </div>
              <div class="vkle-subrow">
                <span>Плашка «Новый участник»</span>
                <button type="button" class="vkle-switch" data-key="hideNewMember" role="switch" aria-checked="${settings.hideNewMember}"></button>
              </div>
              <div class="vkle-subrow">
                <span>Закрепы и прогнозы</span>
                <button type="button" class="vkle-switch" data-key="hidePinned" role="switch" aria-checked="${settings.hidePinned}"></button>
              </div>
              <div class="vkle-subrow">
                <span>Шапка «Выделенное»</span>
                <button type="button" class="vkle-switch" data-key="hideMarkedHeader" role="switch" aria-checked="${settings.hideMarkedHeader}"></button>
              </div>
            </div>
          ` : ''}
        </div>
      ` : ''}

      <div class="vkle-status">Буфер: ${bufText} · Цель: ${curTargetText} · ${lastStatusInfo.quality} · ${lastStatusInfo.mode}${bonusSuffix}</div>
    `;
  }

  function onSettingsChanged(changedKey) {
    if (changedKey === 'targetOffsetMs' || changedKey === 'reset') {
      currentTargetOffsetMs = settings.targetOffsetMs;
    }
    if (changedKey === 'reloadThresholdS' || changedKey === 'reset') {
      effectiveReloadThresholdS = settings.reloadThresholdS;
      consecutiveHighReloads = 0;
    }
    if (changedKey === 'preferredQuality' || changedKey === 'reset') {
      qualityEnforcedForEl = null;
    }
    if (changedKey === 'lowLatency' || changedKey === 'reset') {
      lowLatencyEnforcedForEl = null;
    }
    if (changedKey === 'lagDisplayIntervalS' || changedKey === 'reset') {
      lastLagDisplayAt = 0;
      lagWindowSamples = [];
    }
    if (changedKey === 'hideNoiseMaster' && settings.hideNoiseMaster) {
      // Если включили мастер-фильтр, а все 4 подпункта были выключены — включаем дефолтные 2.
      if (!settings.hideWelcome && !settings.hideNewMember && !settings.hidePinned && !settings.hideMarkedHeader) {
        settings.hideWelcome = true;
        settings.hideNewMember = true;
      }
    }
    saveSettings();
    applyDocumentSettings();
    pushSettingsToTwitchEmbed();
    updateLoop();
    const menu = document.getElementById(MENU_ID);
    const badge = document.getElementById(PANEL_ID);
    if (menu) {
      renderSettingsMenuContent(menu);
      positionSettingsMenu(menu, badge);
    }
  }

  function openSettingsMenu(badge) {
    closeSettingsMenu();
    const menu = document.createElement('div');
    menu.id = MENU_ID;
    renderSettingsMenuContent(menu);

    menu.addEventListener('keydown', (e) => {
      if (e.target.closest('.vkle-input')) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const inp = e.target;
          const chan = normalizeTwitchChannel(inp.value) || getSuggestedTwitchName();
          if (chan) {
            const prev = getChannelTwitch();
            twitchViewOverride = null;
            updateChannelTwitch({ channel: chan, mode: prev.mode === 'off' ? 'embed' : prev.mode });
            syncTwitchChatUi();
            renderSettingsMenuContent(menu);
            positionSettingsMenu(menu, document.getElementById(PANEL_ID));
          }
          return;
        }
        if (e.key !== 'Escape') e.stopPropagation();
      }
    });

    menu.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('.vkle-input')) return;
      if (e.target.closest('[data-action="applyTwitch"]')) {
        const inp = menu.querySelector('[data-input="twitchChannel"]');
        const rawVal = inp ? inp.value.trim() : '';
        const chan = normalizeTwitchChannel(rawVal) || (rawVal === '' ? getSuggestedTwitchName() : '');
        if (chan) {
          const prev = getChannelTwitch();
          twitchViewOverride = null;
          updateChannelTwitch({ channel: chan, mode: prev.mode === 'off' ? 'embed' : prev.mode });
          syncTwitchChatUi();
          renderSettingsMenuContent(menu);
          positionSettingsMenu(menu, document.getElementById(PANEL_ID));
        }
        return;
      }
      const twModeBtn = e.target.closest('[data-tw-mode]');
      if (twModeBtn) {
        const mode = twModeBtn.dataset.twMode;
        const inp = menu.querySelector('[data-input="twitchChannel"]');
        const chan = normalizeTwitchChannel(inp?.value || '') || getChannelTwitch().channel || getSuggestedTwitchName();
        twitchViewOverride = null;
        if (mode === 'off') {
          updateChannelTwitch({ channel: chan, mode: 'off' });
        } else if (chan) {
          updateChannelTwitch({ channel: chan, mode });
        } else if (inp) {
          inp.focus();
          return;
        }
        syncTwitchChatUi();
        renderSettingsMenuContent(menu);
        positionSettingsMenu(menu, document.getElementById(PANEL_ID));
        return;
      }
      const sw = e.target.closest('.vkle-switch');
      if (sw) {
        if (sw.dataset.channelKey === 'compressor') {
          updateChannelAudio({ compressor: !getChannelAudio().compressor });
          onSettingsChanged('audio');
          return;
        }
        if (sw.dataset.channelKey === 'voiceBoost') {
          updateChannelAudio({ voiceBoost: !getChannelAudio().voiceBoost });
          onSettingsChanged('audio');
          return;
        }
        const key = sw.dataset.key;
        settings[key] = !settings[key];
        onSettingsChanged(key);
        return;
      }
      const collapseEl = e.target.closest('[data-collapse]');
      if (collapseEl) {
        const sec = collapseEl.dataset.collapse;
        if (sec in uiExpanded) {
          uiExpanded[sec] = !uiExpanded[sec];
          renderSettingsMenuContent(menu);
          positionSettingsMenu(menu, document.getElementById(PANEL_ID));
        }
        return;
      }
      const stepBtn = e.target.closest('.vkle-step-btn');
      if (stepBtn) {
        const key = stepBtn.dataset.step;
        const delta = Number(stepBtn.dataset.delta);
        if (key === 'targetOffsetMs') {
          settings.targetOffsetMs = Math.round(clampNum(settings.targetOffsetMs + delta, TARGET_OFFSET_MIN_LIMIT_MS, TARGET_OFFSET_MAX_MS, DEFAULT_SETTINGS.targetOffsetMs) / 100) * 100;
        } else if (key === 'reloadThresholdS') {
          settings.reloadThresholdS = Math.round(clampNum(settings.reloadThresholdS + delta, 6, 30, 10));
        } else if (key === 'chatFontSize') {
          settings.chatFontSize = Math.round(clampNum(settings.chatFontSize + delta, 11, 22, 14));
        }
        onSettingsChanged(key);
        return;
      }
      const segBtn = e.target.closest('.vkle-seg-btn');
      if (segBtn) {
        if (segBtn.dataset.channelSeg === 'voiceStrength') {
          const val = segBtn.dataset.val === 'strong' ? 'strong' : 'soft';
          updateChannelAudio({ voiceStrength: val });
          onSettingsChanged('audio');
          return;
        }
        const key = segBtn.dataset.seg;
        const val = Number(segBtn.dataset.val);
        if (key === 'lagDisplayIntervalS' && (val === 1 || val === 5)) {
          settings.lagDisplayIntervalS = val;
          onSettingsChanged(key);
        }
        return;
      }
      if (e.target.closest('[data-action="switchCdn"]')) {
        switchCdnServer(true);
        return;
      }
      if (e.target.closest('[data-action="reset"]')) {
        settings = { ...DEFAULT_SETTINGS };
        updateChannelAudio({ ...DEFAULT_CHANNEL_AUDIO });
        onSettingsChanged('reset');
      }
    });

    menu.addEventListener('change', (e) => {
      const sel = e.target.closest('.vkle-select');
      if (!sel) return;
      const key = sel.dataset.select;
      if (key === 'preferredQuality' && VALID_QUALITY_VALUES.has(sel.value)) {
        settings.preferredQuality = sel.value;
        onSettingsChanged(key);
      }
    });

    const host = document.fullscreenElement || document.body;
    host.appendChild(menu);
    positionSettingsMenu(menu, badge);
    badge?.querySelector('.vklm-gear')?.classList.add('vklm-gear-open');
  }

  function toggleSettingsMenu(badge) {
    if (isMenuOpen()) closeSettingsMenu();
    else openSettingsMenu(badge);
  }

  document.addEventListener('click', (e) => {
    const menu = document.getElementById(MENU_ID);
    if (!menu) return;
    if (menu.contains(e.target)) return;
    const badge = document.getElementById(PANEL_ID);
    if (badge && badge.contains(e.target)) return;
    closeSettingsMenu();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isMenuOpen()) closeSettingsMenu();
  });

  // --- Синхронизация видимости floating-бейджа с контролами плеера ---
  let cachedControlsWrapper = null;
  function getControlsWrapper() {
    if (cachedControlsWrapper && cachedControlsWrapper.isConnected) return cachedControlsWrapper;
    cachedControlsWrapper = findDeep(document, '[class*="wrapper-bottom"]');
    return cachedControlsWrapper;
  }
  function areControlsHidden() {
    if (isMenuOpen()) return false; // пока открыто меню настроек, бейдж не прячем
    const wrapper = getControlsWrapper();
    if (!wrapper) return false;
    return wrapper.className.toString().includes('controls-hidden');
  }

  function buildBadge() {
    const el = document.createElement('div');
    el.id = PANEL_ID;
    el.innerHTML = `
      <span class="vklm-main" title="ЛКМ — мягкий ресинк к лайву">
        <span class="vklm-dot"></span>
        <span class="vklm-label">—</span>
        <span class="vklm-rate"></span>
        <span class="vklm-icon">⟳</span>
      </span>
      <span class="vklm-gear" title="Настройки VK Video Live Enhancer">⚙</span>
    `;
    el.querySelector('.vklm-main').addEventListener('click', () => {
      softReload(true);
    });
    el.querySelector('.vklm-gear').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSettingsMenu(el);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      toggleSettingsMenu(el);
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
    const width = badge.offsetWidth || 175;
    const height = badge.offsetHeight || 30;
    let top = Math.max(8, topOffsetForVideo(rect));
    let rightEdge = rect.right - 12;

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
      closeSettingsMenu();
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
    applyDocumentSettings();
    ensureChatObserver();
    syncTwitchChatUi();
    tryAutoClaimPoints();

    const api = getPlayerApi();
    if (api) {
      if (trackedPlayerEl !== api.el) resetPlayerState(api.el);
      enforcePreferredQuality(api);
      enforceLowLatencyOnce(api);
      try {
        const curQ = api.info.currentQuality$?.getValue?.();
        if (curQ) lastStatusInfo.quality = curQ;
        const curHost = getCurrentCdnHost(api);
        if (curHost) lastStatusInfo.cdnHost = curHost;
        const rtt = api.info.rttEstimation$?.getValue?.();
        if (typeof rtt === 'number' && Number.isFinite(rtt) && rtt > 0) {
          lastStatusInfo.rttMs = Math.round(rtt > 10 ? rtt : rtt * 1000);
        }
      } catch (e) {}
    }

    const video = findDeep(document, 'video');
    if (video) {
      bindVideoListeners(video);
      syncAudioProcessing(video);
    }

    const lag = getLag(api, video);
    const bufAhead = getBufferedAhead(video, api);
    if (video && bufAhead !== null && bufAhead < 0.5 && video.readyState < 3) {
      recordCdnStall(video);
    }
    const bar = document.fullscreenElement ? null : getChatTopBar();

    if (typeof lag !== 'number' || Number.isNaN(lag)) {
      if (!api && !video) {
        document.getElementById(PANEL_ID)?.remove();
        closeSettingsMenu();
      }
      return;
    }

    runSmartCatchup(api, video, lag, bufAhead);

    const badge = placeBadge(bar, video);

    // Внутренние расчёты (антилаг, авторелоад) всегда идут каждую секунду,
    // а отображаемое число в бейдже обновляем раз в 1 с или усредняем за 5 с,
    // чтобы не мельтешила «пила» от прихода DASH-чанков и колебаний RTT.
    const now = Date.now();
    const inReloadPreview = now < reloadLivePreviewUntil;
    const displayIntervalMs = inReloadPreview ? 1000 : settings.lagDisplayIntervalS * 1000;
    if (lag <= LAG_DISPLAY_CAP) {
      lagWindowSamples.push(lag);
      if (lagWindowSamples.length > 5) lagWindowSamples.shift();
    }
    if (displayedLag === null || displayIntervalMs <= 1000 || now - lastLagDisplayAt >= displayIntervalMs) {
      if (displayIntervalMs > 1000 && lagWindowSamples.length >= 2 && lag <= LAG_DISPLAY_CAP) {
        const sum = lagWindowSamples.reduce((a, b) => a + b, 0);
        displayedLag = sum / lagWindowSamples.length;
      } else {
        displayedLag = lag;
      }
      lastLagDisplayAt = now;
      lagWindowSamples = [];
    }

    const shownLag = displayedLag;
    const displayLag = shownLag > LAG_DISPLAY_CAP ? `>${LAG_DISPLAY_CAP}` : shownLag.toFixed(1);
    badge.querySelector('.vklm-label').textContent = `${displayLag} с`;

    const rateEl = badge.querySelector('.vklm-rate');
    const rate = video ? video.playbackRate : 1.0;
    rateEl.classList.remove('vklm-rate-fast', 'vklm-rate-slow', 'vklm-rate-off');
    rateEl.textContent = formatRate(rate);
    if (!settings.antiLag) {
      rateEl.classList.add('vklm-rate-off');
    } else if (rate > 1.01) {
      rateEl.classList.add('vklm-rate-fast');
    } else if (rate < 0.99) {
      rateEl.classList.add('vklm-rate-slow');
    }

    if (badge.dataset.kind === 'floating' && video) {
      positionFloatingBadge(badge, video);
    }

    const menu = document.getElementById(MENU_ID);
    if (menu) {
      const statusEl = menu.querySelector('.vkle-status');
      if (statusEl) {
        const bufText = bufAhead !== null ? `${bufAhead.toFixed(1)} с` : '—';
        const bonusSuffix = claimedBonusesCount > 0 ? ` · Бонусов: ${claimedBonusesCount}` : '';
        statusEl.textContent = `Буфер: ${bufText} · Цель: ${(currentTargetOffsetMs / 1000).toFixed(1)} с · ${lastStatusInfo.quality} · ${lastStatusInfo.mode}${bonusSuffix}`;
      }
      const cdnInfoEl = menu.querySelector('.vkle-cdn-info');
      if (cdnInfoEl) {
        const rttSuffix = typeof lastStatusInfo.rttMs === 'number' ? ` · ${lastStatusInfo.rttMs} мс` : '';
        cdnInfoEl.textContent = (cdnFeedbackText && Date.now() < cdnFeedbackUntil)
          ? cdnFeedbackText
          : `${shortHostName(lastStatusInfo.cdnHost)}${rttSuffix}`;
        cdnInfoEl.title = lastStatusInfo.cdnHost || 'CDN не определён';
      }
      positionSettingsMenu(menu, badge);
    }

    let color = '#3fd15e';
    if (shownLag > effectiveReloadThresholdS) color = '#ff4d4f';
    else if (shownLag > 5) color = '#ffb020';
    badge.querySelector('.vklm-dot').style.background = color;

    const bufText = bufAhead !== null ? `${bufAhead.toFixed(1)} с` : '—';
    const dvrHint = isUserInDvr(api) ? ' [DVR]' : '';
    const antiLagTxt = settings.antiLag ? `ВКЛ (${(currentTargetOffsetMs / 1000).toFixed(1)} с)` : 'ВЫКЛ';
    const reloadTxt = settings.autoReload ? `>${effectiveReloadThresholdS} с` : 'ВЫКЛ';
    const cdnTxt = lastStatusInfo.cdnHost ? ` | CDN: ${shortHostName(lastStatusInfo.cdnHost)}` : '';
    badge.querySelector('.vklm-main').title =
      `Лаг: ${lag > LAG_DISPLAY_CAP ? `>${LAG_DISPLAY_CAP}` : lag.toFixed(1)} с | ` +
      `Буфер: ${bufText} | Скорость: ${formatRate(rate)}${cdnTxt}${dvrHint}\n` +
      `Антилаг: ${antiLagTxt} | Авторелоад: ${reloadTxt}\n` +
      `ЛКМ — мягкий ресинк к лайву | ⚙ / ПКМ — настройки`;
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
  document.addEventListener('fullscreenchange', () => {
    closeSettingsMenu();
    updateLoop();
  });

  function startVkMain() {
    setInterval(updateLoop, 1000);
    updateLoop();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startVkMain, { once: true });
  } else {
    startVkMain();
  }
})();
