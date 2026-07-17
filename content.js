// Bridge script running in ISOLATED world.
// It retrieves settings from chrome.storage.sync and forwards them to the MAIN world.

function sendSettingsToMainWorld() {
  chrome.storage.sync.get({
    preferredLanguage: 'tr',
    isEnabled: true
  }, (items) => {
    window.postMessage({
      type: 'YOUTUBE_AUTO_TRANSLATOR_SETTINGS',
      preferredLanguage: items.preferredLanguage,
      isEnabled: items.isEnabled
    }, '*');
  });
}

// Send settings on load
sendSettingsToMainWorld();

// Watch for storage changes and notify the MAIN world
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync') {
    sendSettingsToMainWorld();
  }
});

// Listen for pull requests from the MAIN world
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data && event.data.type === 'REQUEST_YOUTUBE_AUTO_TRANSLATOR_SETTINGS') {
    sendSettingsToMainWorld();
  }
});
