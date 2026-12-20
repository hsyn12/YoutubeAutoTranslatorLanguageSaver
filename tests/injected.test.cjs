'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'injected.js'), 'utf8');

function createHarness(options = {}) {
  const state = {
    videoId: 'first-video',
    subtitles: false,
    subtitleButtonAvailable: true,
    ad: false,
    playerAvailable: true,
    tracks: [{ languageCode: 'en' }],
    currentTrack: { languageCode: 'en' },
    getOptionError: null,
    setOptionErrors: 0,
    ignoreSetOption: false,
    deferSelectionRead: false,
    pendingTrack: null,
    ...options
  };
  const intervals = new Map();
  const timeouts = new Map();
  const messageListeners = [];
  const documentListeners = {};
  const observers = [];
  const observerOptions = [];
  const calls = [];
  let nextId = 1;

  const button = {
    getAttribute: name => name === 'aria-pressed' ? String(state.subtitles) : null
  };
  const player = {
    loadModule: () => {},
    getOption: (_module, option) => {
      if (state.getOptionError) throw new Error(state.getOptionError);
      return option === 'tracklist' ? state.tracks : state.currentTrack;
    },
    setOption: (_module, _option, track) => {
      calls.push(track);
      if (state.setOptionErrors > 0) {
        state.setOptionErrors--;
        throw new Error('Simulated transient player failure');
      }
      if (state.deferSelectionRead) state.pendingTrack = track;
      else if (!state.ignoreSetOption) state.currentTrack = track;
    }
  };
  const document = {
    readyState: 'complete',
    documentElement: {},
    getElementById: id => id === 'movie_player' && state.playerAvailable ? player : null,
    querySelector: selector => {
      if (selector === '.ytp-subtitles-button') return state.subtitleButtonAvailable ? button : null;
      if (selector === '.ad-showing') return state.ad ? {} : null;
      return null;
    },
    addEventListener: (event, listener) => {
      (documentListeners[event] ||= []).push(listener);
    }
  };
  const window = {
    location: {},
    addEventListener: (event, listener) => {
      if (event === 'message') messageListeners.push(listener);
    },
    postMessage: () => {}
  };

  function navigate(videoId) {
    state.videoId = videoId;
    window.location.href = `https://www.youtube.com/watch?v=${videoId}`;
    window.location.search = `?v=${videoId}`;
  }

  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(_target, options) { observers.push(this); observerOptions.push(options); }
  }

  navigate(state.videoId);
  vm.runInNewContext(source, {
    window,
    document,
    MutationObserver,
    URLSearchParams,
    localStorage: { getItem: () => null },
    console: { log: () => {}, error: () => {} },
    setInterval: callback => {
      const id = nextId++;
      intervals.set(id, callback);
      return id;
    },
    clearInterval: id => intervals.delete(id),
    setTimeout: (callback, delay) => {
      const id = nextId++;
      timeouts.set(id, { callback, delay });
      return id;
    },
    clearTimeout: id => timeouts.delete(id)
  });

  return {
    state,
    player,
    calls,
    intervals,
    timeouts,
    observerOptions,
    navigate,
    settings(language = 'tr', enabled = true) {
      messageListeners.forEach(listener => listener({
        source: window,
        data: {
          type: 'YOUTUBE_AUTO_TRANSLATOR_SETTINGS',
          preferredLanguage: language,
          isEnabled: enabled
        }
      }));
    },
    tick() {
      const callbacks = [...intervals.values()];
      if (callbacks[0]) callbacks[0]();
    },
    subtitleMutation() {
      observers.forEach(observer => observer.callback());
    },
    activateSubtitles() {
      state.subtitles = true;
      observers.forEach(observer => observer.callback());
    },
    deactivateSubtitles() {
      state.subtitles = false;
      observers.forEach(observer => observer.callback());
    },
    commitSelection() {
      state.currentTrack = state.pendingTrack;
      state.pendingTrack = null;
      state.deferSelectionRead = false;
    },
    fireDocumentEvent(event) {
      (documentListeners[event] || []).forEach(listener => listener());
    },
    runTimeout(id) {
      const timeout = timeouts.get(id);
      assert.ok(timeout, 'Expected pending delayed retry');
      timeouts.delete(id);
      timeout.callback();
    }
  };
}

const tests = [];
function test(name, callback) { tests.push({ name, callback }); }

test('waits for saved settings before selecting a language', () => {
  const h = createHarness({ subtitles: true });
  h.tick();
  assert.equal(h.calls.length, 0);
  h.settings('de');
  h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].translationLanguage.languageCode, 'de');
});

test('selects a saved language after navigating with subtitles off', () => {
  const h = createHarness();
  h.settings('tr');
  h.navigate('second-video');
  h.fireDocumentEvent('yt-navigate-finish');
  h.tick();
  assert.equal(h.calls.length, 0);
  h.activateSubtitles();
  h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].translationLanguage.languageCode, 'tr');
  assert.equal(h.intervals.size, 0);
});

test('reapplies saved language when subtitles are turned off and on', () => {
  const h = createHarness({ subtitles: true });
  h.settings('fr');
  h.tick();
  assert.equal(h.calls.length, 1);
  h.deactivateSubtitles();
  h.state.currentTrack = { languageCode: 'de' };
  h.activateSubtitles();
  h.tick();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].translationLanguage.languageCode, 'fr');
});

test('does not interpret a rejected language change as success', () => {
  const h = createHarness({ subtitles: true, ignoreSetOption: true });
  h.settings('tr');
  for (let i = 0; i < 5; i++) h.tick();
  assert.equal(h.calls.length, 5);
  assert.equal(h.intervals.size, 1);
});

test('retries a transient player exception, then completes normally', () => {
  const h = createHarness({ subtitles: true, setOptionErrors: 1 });
  h.settings('tr');
  h.tick();
  assert.equal(h.intervals.size, 1);
  h.tick();
  assert.equal(h.intervals.size, 0);
  assert.equal(h.calls.length, 2);
});

test('ads and unavailable players do not exhaust selection retries', () => {
  const h = createHarness({ ad: true, playerAvailable: false });
  h.settings('tr');
  for (let i = 0; i <= 120; i++) h.tick();
  h.state.ad = false;
  h.state.playerAvailable = true;
  h.activateSubtitles();
  h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.intervals.size, 0);
});

test('uses native regional variants of the saved language', () => {
  const h = createHarness({
    subtitles: true,
    tracks: [{ languageCode: 'en' }, { languageCode: 'pt-BR' }],
    currentTrack: { languageCode: 'en' }
  });
  h.settings('pt');
  h.tick();
  assert.equal(h.calls[0].languageCode, 'pt-BR');
  assert.equal(h.calls[0].translationLanguage, undefined);
  assert.equal(h.intervals.size, 0);
});

test('uses an actual current track only while no tracklist is available', () => {
  const h = createHarness({ subtitles: true, tracks: [] });
  h.settings('tr');
  h.tick();
  assert.equal(h.calls.length, 1);
  h.tick();
  assert.equal(h.calls.length, 1, 'No source-less English fallback should fire');
});

test('disables automatic selection without changing subtitle visibility', () => {
  const h = createHarness({ subtitles: true });
  h.settings('tr', false);
  h.tick();
  assert.equal(h.calls.length, 0);
  assert.equal(h.state.subtitles, true);
  h.settings('tr', true);
  h.tick();
  assert.equal(h.calls.length, 1);
});

test('cancels delayed retries after a successful selection', () => {
  const h = createHarness({ subtitles: true, deferSelectionRead: true });
  h.settings('tr');
  h.tick();
  assert.equal(h.timeouts.size, 4);
  h.commitSelection();
  h.runTimeout(h.timeouts.keys().next().value);
  assert.equal(h.calls.length, 2);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.timeouts.size, 0);
});

test('detects a subtitle button inserted already enabled', () => {
  const h = createHarness({ subtitles: true, subtitleButtonAvailable: false });
  h.settings('tr');
  h.tick();
  assert.equal(h.calls.length, 0);
  assert.equal(h.observerOptions[0].childList, true);
  h.state.subtitleButtonAvailable = true;
  h.subtitleMutation();
  h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].translationLanguage.languageCode, 'tr');
});

let passed = 0;
for (const { name, callback } of tests) {
  try {
    callback();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}
console.log(`${passed}/${tests.length} tests passed.`);
