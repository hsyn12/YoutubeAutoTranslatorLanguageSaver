(function () {
  let preferredLanguage = 'tr';
  let isEnabled = true;
  let settingsReady = false;
  let hasTranslatedForCurrentVideo = false;
  let pollIntervalId = null;
  let debug = false;
  let retryTimeoutIds = [];
  let subtitlesWereEnabled = false;
  const MAX_TRANSLATION_ATTEMPTS = 120;
  const MAX_IDLE_ATTEMPTS = 600;
  const POLL_INTERVAL = 500;
  const TRACKLIST_RECHECK_DELAY = 3000;
  const MAX_RETRY_TIMEOUTS = 4;

  try {
    debug = window.__YT_AUTO_TRANSLATOR_DEBUG__ === true || localStorage.getItem('ytAutoTranslatorDebug') === 'true';
  } catch (err) {
    debug = false;
  }

  function getVideoId() {
    const shortsMatch = window.location.href.match(/\/shorts\/([^?&#/]+)/);
    if (shortsMatch) return shortsMatch[1];
    return new URLSearchParams(window.location.search).get('v');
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
      if (api && typeof api.getOption === 'function' && typeof api.setOption === 'function') return api;

      if (typeof candidate.getPlayer === 'function') {
        const playerApi = candidate.getPlayer();
        if (playerApi && typeof playerApi.getOption === 'function' && typeof playerApi.setOption === 'function') {
          return playerApi;
        }
      }
    }
    return null;
  }

  function normalizeLanguage(language) {
    return typeof language === 'string' ? language.trim().toLowerCase() : '';
  }

  function languageMatches(language) {
    const normalized = normalizeLanguage(language);
    return normalized === preferredLanguage || normalized.startsWith(preferredLanguage + '-');
  }

  function getTracklist(player) {
    if (!player || typeof player.getOption !== 'function') return [];
    const tracklist = player.getOption('captions', 'tracklist');
    if (!tracklist || typeof tracklist.length !== 'number') return [];
    return Array.from(tracklist).filter(track => track && normalizeLanguage(track.languageCode));
  }

  function getNativeTrack(tracklist, currentTrack) {
    const nativeTrack = tracklist.find(track => languageMatches(track.languageCode));
    if (nativeTrack) return nativeTrack;
    return currentTrack && languageMatches(currentTrack.languageCode) ? currentTrack : null;
  }

  function areSubtitlesEnabled() {
    // YouTube's subtitle button reflects whether captions were last enabled;
    // it can remain true while an ad temporarily hides captions.
    const subtitlesButton = document.querySelector('.ytp-subtitles-button');
    return !!subtitlesButton && subtitlesButton.getAttribute('aria-pressed') === 'true';
  }

  function stopTranslationProcess() {
    if (pollIntervalId !== null) {
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }
    retryTimeoutIds.forEach(id => clearTimeout(id));
    retryTimeoutIds = [];
  }

  function applyTranslation(player, tracklist) {
    if (!isEnabled || !settingsReady || !player || typeof player.setOption !== 'function') return false;
    if (!areSubtitlesEnabled()) return false;

    try {
      if (typeof player.loadModule === 'function') player.loadModule('captions');

      const normalizedTracklist = Array.isArray(tracklist) ? tracklist : [];
      const currentTrack = typeof player.getOption === 'function'
        ? player.getOption('captions', 'track')
        : null;
      const nativeTrack = getNativeTrack(normalizedTracklist, currentTrack);
      const sourceTrack = nativeTrack || normalizedTracklist[0] || currentTrack;
      const sourceLanguage = sourceTrack && normalizeLanguage(sourceTrack.languageCode);

      if (!sourceLanguage) {
        logStep('No caption source is ready yet; waiting for YouTube caption data.', {});
        return false;
      }

      const nextTrack = nativeTrack || {
        languageCode: sourceTrack.languageCode,
        translationLanguage: { languageCode: preferredLanguage }
      };
      player.setOption('captions', 'track', nextTrack);

      if (typeof player.loadModule === 'function') player.loadModule('captions');

      // Tracklist presence is not proof of success. Confirm YouTube no longer
      // reports the old default language; otherwise leave the retry loop alive.
      const selectedTrack = typeof player.getOption === 'function'
        ? player.getOption('captions', 'track')
        : nextTrack;
      const selectedLanguage = normalizeLanguage(selectedTrack && selectedTrack.languageCode);
      const translatedLanguage = normalizeLanguage(
        selectedTrack && selectedTrack.translationLanguage && selectedTrack.translationLanguage.languageCode
      );
      const isSelected = nativeTrack
        ? languageMatches(selectedLanguage)
        : translatedLanguage === preferredLanguage || languageMatches(selectedLanguage);

      if (!isSelected) {
        logStep('YouTube has not accepted the saved language yet; will retry.', {
          preferredLanguage,
          selectedLanguage: selectedLanguage || null
        });
        return false;
      }

      logStep('Saved caption language applied.', {
        preferredLanguage,
        sourceLanguage: sourceLanguage
      });
      return true;
    } catch (error) {
      logStep('Caption selection failed; will retry.', { error: String(error) });
      return false;
    }
  }

  function startTranslationProcess() {
    stopTranslationProcess();
    if (!isEnabled || !settingsReady) return;

    const videoId = getVideoId();
    if (!videoId) return;

    hasTranslatedForCurrentVideo = false;
    subtitlesWereEnabled = areSubtitlesEnabled();
    let translationAttempts = 0;
    let idleAttempts = 0;

    logImportant('Waiting to apply the saved caption language.', { videoId, preferredLanguage });

    pollIntervalId = setInterval(() => {
      if (!settingsReady || !isEnabled || getVideoId() !== videoId) {
        stopTranslationProcess();
        return;
      }

      // Navigation and current captions may take time to arrive. None of these
      // waiting states should spend the real caption-selection retry budget.
      if (isAdPlaying()) return;
      if (!areSubtitlesEnabled()) {
        stopTranslationProcess();
        return;
      }

      const player = getPlayer();
      if (!player) {
        idleAttempts++;
        if (idleAttempts > MAX_IDLE_ATTEMPTS) stopTranslationProcess();
        return;
      }

      let tracklist;
      try {
        tracklist = getTracklist(player);
      } catch (error) {
        idleAttempts++;
        if (idleAttempts > MAX_IDLE_ATTEMPTS) stopTranslationProcess();
        return;
      }

      const currentTrack = player.getOption('captions', 'track');
      if (tracklist.length === 0 && !normalizeLanguage(currentTrack && currentTrack.languageCode)) {
        idleAttempts++;
        if (idleAttempts > MAX_IDLE_ATTEMPTS) stopTranslationProcess();
        return;
      }

      translationAttempts++;
      if (translationAttempts > MAX_TRANSLATION_ATTEMPTS) {
        logImportant('Caption selection retries exhausted; enable captions again to retry.', { videoId });
        stopTranslationProcess();
        return;
      }

      // A late tracklist update can race the first selection. Pending delayed
      // checks remain active only until one selection actually succeeds.
      if (retryTimeoutIds.length === 0) {
        [1, 2, 3, 4].slice(0, MAX_RETRY_TIMEOUTS).forEach(multiplier => {
          const id = setTimeout(() => {
            retryTimeoutIds = retryTimeoutIds.filter(timeoutId => timeoutId !== id);
            if (hasTranslatedForCurrentVideo || !isEnabled || !settingsReady || getVideoId() !== videoId) return;
            const retryPlayer = getPlayer();
            let retryTracklist = [];
            try {
              retryTracklist = getTracklist(retryPlayer);
            } catch (error) {
              return;
            }
            if (applyTranslation(retryPlayer, retryTracklist)) {
              hasTranslatedForCurrentVideo = true;
              stopTranslationProcess();
            }
          }, TRACKLIST_RECHECK_DELAY * multiplier);
          retryTimeoutIds.push(id);
        });
      }

      if (applyTranslation(player, tracklist)) {
        hasTranslatedForCurrentVideo = true;
        stopTranslationProcess();
      }
    }, POLL_INTERVAL);
  }

  function syncSubtitleState() {
    const subtitlesAreEnabled = areSubtitlesEnabled();
    if (subtitlesWereEnabled === subtitlesAreEnabled) return;
    subtitlesWereEnabled = subtitlesAreEnabled;

    // A fresh activation is meaningful even after a successful selection in
    // this video. Do not let the previous success latch block this transition.
    if (!subtitlesAreEnabled) {
      stopTranslationProcess();
      hasTranslatedForCurrentVideo = false;
      return;
    }

    if (isEnabled && settingsReady && getVideoId()) {
      logImportant('Captions activated; applying the saved language.', { videoId: getVideoId() });
      startTranslationProcess();
    }
  }

  const subtitleActivationObserver = new MutationObserver(syncSubtitleState);
  subtitleActivationObserver.observe(document.documentElement, {
    // Buttons can be inserted already enabled during a YouTube navigation,
    // rather than changing an existing aria-pressed attribute.
    attributes: true,
    childList: true,
    attributeFilter: ['aria-pressed'],
    subtree: true
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data.type !== 'YOUTUBE_AUTO_TRANSLATOR_SETTINGS') return;

    const wasReady = settingsReady;
    const wasEnabled = isEnabled;
    const oldLanguage = preferredLanguage;
    const language = normalizeLanguage(event.data.preferredLanguage);

    if (language) preferredLanguage = language;
    isEnabled = event.data.isEnabled !== false;
    settingsReady = true;

    logImportant('Received settings update', { enabled: isEnabled, lang: preferredLanguage });

    if (!isEnabled) {
      stopTranslationProcess();
      return;
    }

    if (!wasReady || wasEnabled !== isEnabled || oldLanguage !== preferredLanguage || !hasTranslatedForCurrentVideo) {
      startTranslationProcess();
    }
  });

  window.postMessage({ type: 'REQUEST_YOUTUBE_AUTO_TRANSLATOR_SETTINGS' }, '*');

  function handleNavigation() {
    const videoId = getVideoId();
    stopTranslationProcess();
    hasTranslatedForCurrentVideo = false;
    // Read the new/current button state before the next activation transition.
    subtitlesWereEnabled = areSubtitlesEnabled();
    if (isEnabled && settingsReady && videoId) startTranslationProcess();
  }

  document.addEventListener('yt-navigate-finish', handleNavigation);
  document.addEventListener('yt-page-data-updated', handleNavigation);

  subtitlesWereEnabled = areSubtitlesEnabled();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', handleNavigation);
  }
})();
