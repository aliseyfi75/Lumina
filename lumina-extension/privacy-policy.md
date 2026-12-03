# Privacy Policy for Lumina Collector

**Last Updated:** December 3, 2026

## 1. Data Collection
Lumina Collector does not collect personally identifiable information (such as names, emails, or physical addresses) and does not run analytics or ad trackers. The extension handles only the minimum data needed to save vocabulary to your personal Lumina deck:
- **Sync Credentials:** Your GitHub Personal Access Token (`gist` scope only) and Gist ID, or your Pantry Cloud ID, depending on the sync provider you choose.
- **Selected Words & Context:** The specific word you double-click or highlight when choosing **"Save to Lumina"** / **"Add to Lumina Deck"**, along with the surrounding context sentence and website domain tag (`Web: example.com`).

## 2. Data Storage & Security
- **GitHub Personal Access Token:** Stored strictly locally on your device using `chrome.storage.local` (never synced to Google Chrome Sync cloud or sent to any third-party server other than GitHub's Gist API).
- **Non-Sensitive Preferences:** Your sync provider selection, Gist ID or Pantry ID, and inline tooltip toggle are stored in Chrome storage (`chrome.storage.sync`).
- Lumina maintains no proprietary backend servers or databases to store your data.

## 3. Third-Party Services
When you look up or save a word, Lumina Collector communicates directly from your browser with:
- **Free Dictionary API (`api.dictionaryapi.dev`) & Datamuse API (`api.datamuse.com`):** Receives only the word you look up to retrieve definitions, phonetics, and audio URLs.
- **GitHub Gist API (`api.github.com`)** *(if GitHub Gist sync is configured)*: Stores and updates your private Secret Gist flashcard deck using your own token.
- **Pantry Cloud (`getpantry.cloud`)** *(if Pantry sync is configured)*: Stores and updates your flashcard deck under your Pantry ID.

## 4. User Control
You can toggle inline double-click lookups off at any time in the extension popup, switch sync providers, or remove the extension to clear all locally stored credentials.

## 5. Contact
If you have questions about this policy, please open an issue on the [Lumina GitHub repository](https://github.com/aliseyfi75/Lumina).
