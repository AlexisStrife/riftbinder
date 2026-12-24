# Riftbinder

A Riftbound card tracker for phone and computer: every card and set, daily prices, your own collections, photo lookup, and an optional account that keeps your devices in step.
It is a static web app with no build step.

## 1. Put it online with GitHub Pages
1. On GitHub, create a new **public** repository, for example `riftbinder`.
2. Choose "uploading an existing file" and drag in everything **inside** this folder, so `index.html` sits at the top level. Commit.
3. Open Settings > Pages. Under Source pick "Deploy from a branch", then `main` and `/ (root)`. Save.
4. The app appears at `https://YOUR-NAME.github.io/riftbinder/` after a few minutes.

**To update:** change or replace files in the repository and commit. GitHub publishes it again, and the app picks it up the next time it opens online. Your collections are not touched. Keep the same address, because saved data belongs to it.

## 2. Switch on accounts and sync (optional, Firebase free plan)
1. At https://console.firebase.google.com create a project. Analytics is not needed.
2. Authentication > Get started > Sign-in method > enable **Email/Password**.
3. Firestore Database > Create database > production mode. Open its **Rules** tab, paste in `firestore.rules`, and publish.
4. Project settings > Your apps > add a **Web** app. Copy `apiKey` and `projectId` from the code it shows.
5. In the repository, edit `config.js`, paste both values between the quotes, and commit.
6. Open the app > More > Account > Create account. On your other devices, sign in with the same email.

Menu names in the Firebase console move around now and then.

The web apiKey is not a secret: it only identifies the project, and the rules let each account read only its own data. GitHub may still send an alert about it. Never publish a Firebase *service account* file.
Once you have your account, block new ones: Authentication > Settings > User actions > switch off "Enable create", and set `newAccounts: false` in `config.js`.

## 3. Install on the phone
- iPhone: open the address in Safari, tap Share, then Add to Home Screen.
- Android: open it in Chrome, open the menu, then Install app.

On iPhone the installed app has its own storage, separate from Safari, so sign in inside the installed app.

## Stores (optional, Cloudflare free plan)
`relay/worker.js` is a small Cloudflare Worker that reads a shop's public product list for the app. It returns only names, prices, stock and links, answers only this app, and is never told anything about you.
To set it up: create a Worker, paste in the file, deploy, and switch off its logs. Put its address in `config.js` (`RELAY`) and in `connect-src` in `index.html`. If the app moves to another address, change `APP` at the top of the Worker.
It reads WooCommerce, Shopify and Tiendanube stores.

## How saving works
Everything is saved on the device first, so the app works offline. When signed in, changes go up about a second later, and other open devices check every 45 seconds. Changes merge card by card, and the newest change to a card wins.

## Files
- `config.js`: your Firebase values
- `data.js`: card service, prices, search, collections, backup, merging
- `sync.js`: account and cloud copy
- `table.js`: many cards in one photo
- `filters.js`: the filter panel
- `stores.js`: which missing cards a store sells
- `relay/worker.js`: the store relay, runs on Cloudflare
- `import.js`: import from and export to other collection apps
- `app.js`: the screens
- `scanner.js`: photo matching, runs on the device
- `sw.js`: offline support

To run it on a computer: `npx serve` in this folder, then open the localhost address.

Card data, prices and images: https://rifthunt.com/api. Set art is loaded from Riot's site. Unofficial fan project, not endorsed by Riot Games.
