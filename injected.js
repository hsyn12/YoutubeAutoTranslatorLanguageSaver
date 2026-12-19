(function () {
  let preferredLanguage = 'tr';
  let isEnabled = true;
  let hasTranslatedForCurrentVideo = false;
  let pollIntervalId = null;
  let currentVideoId = '';
  let debug = false;
  let lastTracklistHash = '';
  let lastTracklistAttempt = 0;
  let retryTimeoutIds = [];
  const MAX_ATTEMPTS = 60;
  const POLL_INTERVAL = 500;
  const TRACKLIST_RECHECK_DELAY = 3000;
  const MAX_RETRY_TIMEOUTS = 4;

  try {
    debug = window.__YT_AUTO_TRANSLATOR_DEBUG__ === true || localStorage.getItem('ytAutoTranslatorDebug') === 'true';
  } catch (err) {
    debug = false;
  }

  console.log('[YT Auto-Translator] Injected script loaded in MAIN world.');

  function getVideoId() {
    const url = window.location.href;
    const shortsMatch = url.match(/\/shorts\/([^?&#/]+)/);
    if (shortsMatch) return shortsMatch[1];
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('v');
  }

  function isAdPlaying() {
    return !!(
      document.querySelector('.ad-showing') ||
      document.querySelector('.ad-interrupting') ||
      document.querySelector('.html5-ad-product-info-overlay')
    );
  }

  function logStep(step, details) {
    if (debug) {
      console.log('[YT Auto-Translator] ' + step, details || {});
    }
  }

  function logImportant(step, details) {
    console.log('[YT Auto-Translator] ' + step, details || {});
  }

  function getPlayer() {
    const candidates = [
      document.getElementById('movie_player'),
      document.querySelector('.html5-video-player'),
      document.querySelector('ytd-player')
    ];

    for (const candidate of candidates) {
      if (!candidate) continue;

      const api = candidate.wrappedJSObject || candidate;
      if (api && typeof api.getOption === 'function' && typeof api.setOption === 'function') {
        logImportant('getPlayer found player', { tagName: candidate.tagName || candidate.nodeName, hasWrappedJSObject: !!candidate.wrappedJSObject });
        return api;
      }

      if (candidate.getPlayer && typeof candidate.getPlayer === 'function') {
        const playerApi = candidate.getPlayer();
        if (playerApi && typeof playerApi.getOption === 'function' && typeof playerApi.setOption === 'function') {
          logImportant('getPlayer found player via getPlayer()', { tagName: candidate.tagName || candidate.nodeName });
          return playerApi;
        }
      }
    }

    logImportant('getPlayer could not resolve player', { candidates: candidates.map(c => c ? (c.tagName || c.nodeName) : null) });
    return null;
  }

  function getPreferredTrack(tracklist) {
    const normalizedLang = (preferredLanguage || '').toLowerCase();

    const exactMatch = tracklist.find(t => (t.languageCode || '').toLowerCase() === normalizedLang);
    if (exactMatch) return exactMatch;

    const prefixMatch = tracklist.find(t => (t.languageCode || '').toLowerCase().startsWith(normalizedLang));
    if (prefixMatch) return prefixMatch;

    const nonAsrTrack = tracklist.find(t => !t.kind || t.kind !== 'asr');
    if (nonAsrTrack) return nonAsrTrack;

    return tracklist[0] || null;
  }

  function areSubtitlesEnabled() {
    const subtitlesButton = document.querySelector('.ytp-subtitles-button');
    return subtitlesButton && subtitlesButton.getAttribute('aria-pressed') === 'true';
  }

  function getTracklistHash(tracklist) {
    if (!Array.isArray(tracklist)) return '';
    return tracklist.map(t => `${t.languageCode || ''}:${t.kind || ''}`).sort().join('|');
  }

  function applyTranslation(player, tracklist) {
    if (!isEnabled) return false;
    if (!areSubtitlesEnabled()) {
      logStep('Skipping language selection while subtitles are off', {});
      return false;
    }

    logImportant('Applying translation', { preferredLanguage });

    try {
      if (player && typeof player.loadModule === 'function') {
        try {
          player.loadModule('captions');
          logStep('loadModule captions succeeded', {});
        } catch (moduleError) {
          logStep('loadModule captions failed', { error: String(moduleError) });
        }
      }

      const normalizedTracklist = Array.isArray(tracklist) ? tracklist : [];
      logStep('Tracklist state', { length: normalizedTracklist.length, items: normalizedTracklist.slice(0, 6).map(t => ({ languageCode: t.languageCode, kind: t.kind })) });
      if (normalizedTracklist.length === 0) {
        logStep('No caption tracks exposed by YouTube for this video', { preferredLanguage });
      }

      const currentTrack = (player && typeof player.getOption === 'function') ? player.getOption('captions', 'track') : null;
      logStep('Caption selection context', {
        currentTrack: currentTrack && currentTrack.languageCode ? currentTrack.languageCode : null
      });

      const nativeTrack = normalizedTracklist.find(t => (t.languageCode || '').toLowerCase() === (preferredLanguage || '').toLowerCase());
      if (nativeTrack) {
        logStep('Found native subtitle track', { languageCode: preferredLanguage });
        if (player && typeof player.setOption === 'function') {
          try {
            player.setOption('captions', 'track', nativeTrack);
            logStep('setOption native track succeeded', { languageCode: nativeTrack.languageCode });
          } catch (setError) {
            logStep('setOption native track failed', { error: String(setError) });
          }
        }

        return true;
      }

      let sourceTrack = getPreferredTrack(normalizedTracklist);
      let sourceLanguage = null;

      if (sourceTrack) {
        sourceLanguage = sourceTrack.languageCode;
        logStep('Translating from source track', { languageCode: sourceLanguage });
      } else if (currentTrack && currentTrack.languageCode) {
        sourceLanguage = currentTrack.languageCode;
        logStep('Translating using current caption language', { languageCode: sourceLanguage });
      } else {
        logStep('No source track found; attempting translation fallback using target language only', {});
      }

      if (player && typeof player.setOption === 'function') {
        if (sourceLanguage) {
          try {
            player.setOption('captions', 'track', {
              languageCode: sourceLanguage,
              translationLanguage: {
                languageCode: preferredLanguage
              }
            });
            logStep('setOption translation track succeeded', { sourceLanguage, preferredLanguage });
          } catch (setError) {
            logStep('setOption translation track failed', { error: String(setError) });
          }
        } else {
          try {
            player.setOption('captions', 'track', {
              translationLanguage: {
                languageCode: preferredLanguage
              }
            });
            logStep('setOption translation-only succeeded', { preferredLanguage });
          } catch (setError) {
            logStep('setOption translation-only failed', { error: String(setError) });
          }

          try {
            player.setOption('captions', 'track', {
              languageCode: 'en',
              translationLanguage: {
                languageCode: preferredLanguage
              }
            });
            logStep('setOption English fallback succeeded', { preferredLanguage });
          } catch (fallbackError) {
            logStep('setOption English fallback failed', { error: String(fallbackError) });
          }
        }
      }

      return Boolean(nativeTrack || sourceTrack || (currentTrack && currentTrack.languageCode) || normalizedTracklist.length > 0);
    } catch (error) {
      console.error('[YT Auto-Translator] Error setting caption options: ', error);
      return false;
    }
  }

  function clearRetryTimeouts() {
    retryTimeoutIds.forEach(id => clearTimeout(id));
    retryTimeoutIds = [];
  }

  function startTranslationProcess() {
    if (pollIntervalId) {
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }

    clearRetryTimeouts();

    if (!isEnabled) {
      logImportant('Auto-translation is disabled by settings.', {});
      return;
    }

    const videoId = getVideoId();
    if (!videoId) {
      currentVideoId = '';
      return;
    }

    const isSameVideo = videoId === currentVideoId;
    currentVideoId = videoId;
    lastTracklistHash = '';
    lastTracklistAttempt = 0;
    hasTranslatedForCurrentVideo = false;

    if (!isSameVideo) {
      logImportant('New video detected, starting translation process.', { videoId });
    }

    let attempts = 0;

    pollIntervalId = setInterval(() => {
      attempts++;

      if (hasTranslatedForCurrentVideo || !isEnabled || getVideoId() !== videoId) {
        clearInterval(pollIntervalId);
        pollIntervalId = null;
        clearRetryTimeouts();
        return;
      }

      if (attempts > MAX_ATTEMPTS) {
        logImportant('Max attempts reached. Stopping.', {});
        clearInterval(pollIntervalId);
        pollIntervalId = null;
        clearRetryTimeouts();
        return;
      }

      if (isAdPlaying()) {
        logStep('Polling skipped; ad playing', { attempt: attempts, videoId });
        return;
      }

      const player = getPlayer();
      if (!player) {
        logStep('Polling skipped; player unavailable', { attempt: attempts, videoId });
        return;
      }

      if (!areSubtitlesEnabled()) {
        logStep('Polling stopped; waiting for the user to enable subtitles', { attempt: attempts, videoId });
        clearInterval(pollIntervalId);
        pollIntervalId = null;
        clearRetryTimeouts();
        return;
      }

      logStep('Polling attempt', { attempt: attempts, videoId, hasTranslatedForCurrentVideo });
      const playerMethods = ['loadModule', 'getOption', 'setOption', 'toggleSubtitlesOn', 'toggleSubtitles', 'getSubtitlesUserSettings'];
      logStep('Player method availability', { methods: playerMethods.filter(name => typeof player[name] === 'function') });

      let tracklist = [];
      try {
        const trackedTracks = player.getOption('captions', 'tracklist');
        if (trackedTracks && Array.isArray(trackedTracks)) {
          tracklist = trackedTracks;
        } else if (trackedTracks && trackedTracks.length) {
          tracklist = trackedTracks;
        }
      } catch (err) {
        // Captions module might not be fully loaded yet.
      }

      const tracklistHash = getTracklistHash(tracklist);
      const tracklistChanged = tracklistHash !== lastTracklistHash;
      if (tracklistChanged) {
        logStep('Tracklist changed', { hash: tracklistHash, previousHash: lastTracklistHash });
        lastTracklistHash = tracklistHash;
        lastTracklistAttempt = attempts;
      }

      const shouldRetry = tracklistChanged && attempts > 1 && !hasTranslatedForCurrentVideo;
      if (shouldRetry && retryTimeoutIds.length < MAX_RETRY_TIMEOUTS) {
        logStep('Tracklist changed, scheduling retries', {});
        const delays = [TRACKLIST_RECHECK_DELAY, TRACKLIST_RECHECK_DELAY * 2, TRACKLIST_RECHECK_DELAY * 3, TRACKLIST_RECHECK_DELAY * 4];
        delays.forEach(delay => {
          const id = setTimeout(() => {
            if (!hasTranslatedForCurrentVideo && isEnabled && getVideoId() === videoId && areSubtitlesEnabled()) {
              const retryPlayer = getPlayer();
              let retryTracklist = [];
              try {
                const tracked = retryPlayer ? retryPlayer.getOption('captions', 'tracklist') : null;
                if (tracked && Array.isArray(tracked)) retryTracklist = tracked;
                else if (tracked && tracked.length) retryTracklist = tracked;
              } catch (e) { /* ignore */ }
              applyTranslation(retryPlayer, retryTracklist);
            }
          }, delay);
          retryTimeoutIds.push(id);
        });
      }

      const success = applyTranslation(player, tracklist);
      logStep('applyTranslation result', { success, tracklistLength: tracklist.length });
      if (success) {
        hasTranslatedForCurrentVideo = true;
        clearInterval(pollIntervalId);
        pollIntervalId = null;
        clearRetryTimeouts();
      }
    }, POLL_INTERVAL);
  }

  const subtitleActivationObserver = new MutationObserver(() => {
    if (
      isEnabled &&
      !hasTranslatedForCurrentVideo &&
      !pollIntervalId &&
      currentVideoId &&
      getVideoId() === currentVideoId &&
      areSubtitlesEnabled()
    ) {
      logImportant('Subtitles enabled by the user; applying the saved language.', { videoId: currentVideoId });
      startTranslationProcess();
    }
  });
  subtitleActivationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['aria-pressed'],
    subtree: true
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data && event.data.type === 'YOUTUBE_AUTO_TRANSLATOR_SETTINGS') {
      const oldEnabled = isEnabled;
      const oldLang = preferredLanguage;

      isEnabled = event.data.isEnabled;
      preferredLanguage = event.data.preferredLanguage;

      logImportant('Received settings update', { enabled: isEnabled, lang: preferredLanguage });

      if (isEnabled && (oldEnabled !== isEnabled || oldLang !== preferredLanguage || getVideoId() !== currentVideoId)) {
        hasTranslatedForCurrentVideo = false;
        lastTracklistHash = '';
        lastTracklistAttempt = 0;
        startTranslationProcess();
      }
    }
  });

  window.postMessage({ type: 'REQUEST_YOUTUBE_AUTO_TRANSLATOR_SETTINGS' }, '*');

  document.addEventListener('yt-navigate-finish', () => {
    logImportant('YouTube navigation finished.', {});
    hasTranslatedForCurrentVideo = false;
    lastTracklistHash = '';
    lastTracklistAttempt = 0;
    startTranslationProcess();
  });

  document.addEventListener('yt-page-data-updated', () => {
    hasTranslatedForCurrentVideo = false;
    lastTracklistHash = '';
    lastTracklistAttempt = 0;
    startTranslationProcess();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      startTranslationProcess();
    });
  } else {
    startTranslationProcess();
  }
})();
