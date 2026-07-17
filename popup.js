document.addEventListener('DOMContentLoaded', () => {
  const enableToggle = document.getElementById('enable-toggle');
  const langSelect = document.getElementById('lang-select');
  const statusBadge = document.getElementById('status-badge');

  // Load settings from storage
  chrome.storage.sync.get({
    preferredLanguage: 'tr',
    isEnabled: true
  }, (items) => {
    enableToggle.checked = items.isEnabled;
    langSelect.value = items.preferredLanguage;
    updateStatusBadge(items.isEnabled);
  });

  // Handle enable/disable toggle
  enableToggle.addEventListener('change', () => {
    const isEnabled = enableToggle.checked;
    chrome.storage.sync.set({ isEnabled }, () => {
      updateStatusBadge(isEnabled);
    });
  });

  // Handle language change
  langSelect.addEventListener('change', () => {
    const preferredLanguage = langSelect.value;
    chrome.storage.sync.set({ preferredLanguage });
  });

  // Update status badge UI
  function updateStatusBadge(isEnabled) {
    if (isEnabled) {
      statusBadge.textContent = 'Aktif';
      statusBadge.className = 'badge active';
    } else {
      statusBadge.textContent = 'Pasif';
      statusBadge.className = 'badge inactive';
    }
  }
});
