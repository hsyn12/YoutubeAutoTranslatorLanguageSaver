# YouTube Auto-Translator

A browser extension that selects your preferred subtitle language on YouTube videos.

## Features

- Choose a preferred language from the extension popup.
- Apply that language automatically when subtitles are already enabled.
- Leave subtitles off when they are off. If you enable them while watching, the extension detects the change and applies your saved language.
- Turn automatic language selection on or off from the popup.

The extension does not force subtitles on. Available languages and translations depend on the subtitle tracks YouTube provides for each video.

## Supported languages

Turkish, English, German, French, Spanish, Italian, Portuguese, Russian, Arabic, Japanese, Korean, and Chinese.

## Install from source

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome (or the equivalent extensions page in a Chromium-based browser).
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the repository folder.
5. Open YouTube, then use the extension popup to enable automatic translation and select your preferred language.

## How to use

The extension applies the selected language to each video when its subtitles are on. If subtitles are off, they stay off between videos. Enabling them reapplies the saved language, including after a successful earlier selection. Changing the saved language or the extension's enabled state takes effect on the current video as well.



The extension waits for saved settings and actual caption data before selecting a language. It retries rejected player updates, without spending that retry budget while ads are playing or the player is unavailable.

## Tests

Run the regression tests for navigation, subtitle activation, saved settings, native tracks, retries, and ads:

```sh
node tests/injected.test.cjs
```

## Privacy

The extension stores its enabled state and preferred language using browser sync storage. It runs on YouTube pages and does not send these settings to an external service.
