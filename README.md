# iGo

An iPhone-style web app for storing app names, bundle IDs and icons, synced to your own Supabase database,
plus **iGo Companion**, a Tampermonkey script that installs them on the install page one by one.

```
igo/
├─ index.html, manifest.webmanifest   ← the web app (GitHub Pages)
├─ css/  js/  assets/
├─ js/config.js                       ← put your Supabase URL + anon key here
├─ supabase/schema.sql                ← run once in Supabase
├─ ios/  install/  .github/           ← the iPhone app, its install page and its build
└─ userscript/igo-companion.user.js   ← install in Tampermonkey (do NOT upload to GitHub)
```

With `js/config.js` left empty, iGo runs in **Demo mode**: data stays in the browser and a
pretend companion "signs" queued apps so you can try everything.

---

## 1. Supabase (database + accounts)

1. Create a free project at supabase.com.
2. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**.
   This creates the tables, the security rules (each account only sees its own apps and the shared groups it joined),
   live updates, and the `icons` storage bucket.
3. **Project Settings → API**: copy the **Project URL** and the **anon public** key into `js/config.js`.
4. **Authentication → Sign In / Providers**
   - **Email**: on. (Turn "Confirm email" off if you don't want the confirmation step.)
   - **Google**: on. In Google Cloud Console create an *OAuth client ID* (type: Web application),
     add `https://YOUR-PROJECT.supabase.co/auth/v1/callback` as an authorized redirect URI,
     and paste the client ID and secret into Supabase.
5. **Authentication → URL Configuration**: set **Site URL** to your GitHub Pages address
   (step 2 below, e.g. `https://yourname.github.io/igo/`) and add the same address under **Redirect URLs**.

## 2. GitHub Pages (the web app)

1. Create a new repository, e.g. `igo`.
2. Upload everything in this folder **except the `userscript/` folder** (it names the install site).
   `README.md` and `supabase/` are fine to include.
3. **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder `/ (root)`.
4. After a minute it is live at `https://yourname.github.io/igo/`.
5. On the iPhone: open it in Safari → Share → **Add to Home Screen** so it opens full screen like an app.

## 3. Tampermonkey (iGo Companion)

1. Tampermonkey dashboard → **+** → paste all of `userscript/igo-companion.user.js` → save.
2. Turn off the old saved-apps script so the two don't both react to installs.
3. In iGo: **Settings → Create link code** → Copy.
4. Open the install page → click the iGo button (bottom right) → **Settings** → paste the code → **Link account**.
   Tampermonkey may ask to allow connections to `supabase.co` / `github.io`: choose **Always allow**.

The link code lets the companion read and change your apps, so treat it like a password.
You can revoke it any time in iGo → Settings.

### Moving your old saved apps over

In iGo tap **＋ → Import** (or **Settings → Import apps**) and choose or drop files. You can pick several at once:

| File | What iGo reads |
|---|---|
| `.json` | iGo exports and old saved-apps backups (names, bundle IDs, folders, install history) |
| `.zip` | app data backups: `manifest.json` (`name`, `bundle`), or else the `Preferences/<bundle>.plist` file name |
| `.csv` / `.txt` | one app per line: `Name, bundle ID[, folder]`; a lone bundle ID or a lone name works too |
| `.plist` | the bundle ID from the file name |

Only the name and bundle ID are taken from a zip. Nothing else inside it is read or uploaded.
You'll see a list first: anything already saved or listed twice is greyed out, and you can untick the rest.

## Updating to 1.4 (shared groups + folders)

1. Supabase → **SQL Editor → New query** → paste all of the new `supabase/schema.sql` → **Run**.
   It is safe to run again: your apps, link codes and queue are kept.
2. Upload the changed web files to GitHub (including the new `js/importer.js`). As before, leave out `userscript/`.
3. Replace the script in Tampermonkey with the new `userscript/igo-companion.user.js`. The companion's version pill turns green when both are on 1.4.0.

Until step 1 is done, iGo works as before. The group and folder options will say they need the database update.

### Shared groups (two Google accounts, one set of apps)

* In iGo (account A): **Settings → Shared groups → Create a group** → **Copy** the invite code.
* Sign in to iGo with account B → **Settings → Shared groups → Join with an invite code**.
* Both accounts now see the group's apps. Use the pill at the top of the home screen (**👤 Personal ▾**) to switch between your own apps and the group. The companion has the same **Showing** picker.
* Everyone in a group can add, rename, move, delete and install its apps. Each person has their own install queue, but **last installed / needs update** is shared, because it belongs to the app.
* **Copy my personal apps in…** (in the group) shares copies of your apps. **Copy group apps to Personal…** keeps copies of your own. Copies keep the name and bundle ID, and anything already there is skipped.
* The owner can rename the group, reset the invite code (the old one stops working) and remove people. When the last person leaves, or the owner deletes the group, its apps go back to whoever created them, as personal apps.

### Folders

* **Select** apps → **Move…** → pick a folder (or **New folder…**), and optionally a different space. Choose **Copy** instead to leave the originals.
* Tap a folder to open it: **Install all** / **Update N** queue every app in it. **Select…**, **Copy to…** and **＋ New** work on the folder too.
* In Select mode, the **📁 Folder** chips select a whole folder at once. Tapping a folder icon toggles all of its apps.
* Create and Import let you choose the folder for new apps.

## Updating to 1.9 (iGo icon, iPhone app)

Upload everything except `userscript/`. New: `js/branding.js`, `js/native.js`, `ios/`, `install/`, `.github/`, `.gitignore` and the icons in `assets/icons/`. There's no database change. Replace the companion with 1.9.0 so its version matches.

If `.github` is missing after a drag-and-drop upload: **Add file → Create new file**, name it `.github/workflows/iphone-app.yml`, and paste that file's contents.

### iGo icon
* **Settings → iGo icon**: pick one or **＋** to upload your own. The logo in iGo and the browser tab change right away, and the choice is saved to your account.
* An iGo icon already on a Home Screen keeps its old picture. Remove it, then Share → **Add to Home Screen** again.
* To make it the default for everyone **and** the iPhone app: **Copy icon link → Open the build page → Run workflow →** paste it under **New icon**.

## iGo as an iPhone app (IPA)

GitHub's Mac builds the app and puts it on an install page at `https://yourname.github.io/igo/install/`. **SideStore** on your iPhone signs it with your **free Apple ID** and installs it. The app loads your live iGo site, so normal web updates show up without a new build.

You may not need it: iGo added to the Home Screen from Safari is free, never expires, and does nearly the same.

### Set up once
1. **Supabase → Authentication → URL Configuration → Redirect URLs**: add `igoapp://auth`. Google sign-in in the app needs it.
2. Upload the files. The build starts by itself (GitHub → **Actions → iGo for iPhone**). To start it by hand: **Run workflow**.
3. **SideStore**, once, with a Windows PC:
   1. On the iPhone, install [LocalDevVPN](https://apps.apple.com/app/localdevvpn/id6755608044), open it and connect.
   2. On the PC, install iTunes and [iloader](https://iloader.app). Plug in the iPhone and tap **Trust**.
   3. In iloader, sign in with your Apple ID, pick the iPhone and choose **Install SideStore (Stable)**.
   4. On the iPhone: **Settings → General → VPN & Device Management** → trust your Apple ID. Then **Privacy & Security → Developer Mode** → on.
   5. Open SideStore, sign in with the same Apple ID, and tap **7 DAYS** next to SideStore in **My Apps**.

   Full guide: [docs.sidestore.io](https://docs.sidestore.io/docs/installation/prerequisites).
4. When the build is green, open the `/install/` page in **Safari on the iPhone** → **Get iGo in SideStore** → install iGo.

### Good to know
* **7 days:** a free signature lasts 7 days. SideStore renews it on the iPhone, with LocalDevVPN connected on Wi-Fi. If it runs out, iGo won't open until you renew it in SideStore.
* **3 apps:** with a free Apple ID, SideStore can have 3 apps installed at a time, counting itself.
* **After a big iOS update** SideStore may need its pairing file again: connect to the PC and use **Manage Pairing File** in iloader.
* **New builds** show up as updates in SideStore. A new icon needs a new build.
* **After a build**, choose **Pull origin** in GitHub Desktop before you upload changes, because the build saves files to the repository.
* Use the same bundle ID every time. A different one installs a second copy of iGo.

### If you get a paid Apple Developer account later (99 USD a year)
The install page can then install iGo directly, without SideStore, for up to a year at a time. Run this in the folder that contains `igo`, follow what it says, and run it again until it says Done:
```powershell
powershell -ExecutionPolicy Bypass -File igo\ios\signing-setup.ps1
```
It makes the certificate files in `Documents\iGo-signing` (never upload that folder) and gives you three GitHub secrets: `IGO_CERT_P12`, `IGO_CERT_PASSWORD` and `IGO_PROFILE`. The next build signs with them. That signed app is public on your site and contains your Apple team name and the UDIDs of the iPhones you added.
## Updating to 1.8.1 (Open App copy button, planned-trade markers)

Upload the changed `js/app.js`, `js/album.js`, `js/version.js` and `css/igo.css`. There's no database change. Replace the companion with 1.8.1 so its version matches.

* **Open App**:
  * Under every **Open** button (an app's page, and holding an app) there's now **⧉ Copy “Open {name}”**. It copies the shortcut name and opens Shortcuts on a new shortcut. Add Action → Open App → pick the app, then rename → Paste.
  * **Set up…** shows the full guide.
  * **Open** now shows the setup (with the name already copied) until you tap **I've made it** for that app. Before, an iPhone that had seen the 1.7 setup went straight to Shortcuts' "no shortcut" error.
* **Planned trades** show their set: **Set 8 · Hero for Hire · #3** on every trade row, and the set on each Smart Planner thumbnail.
* **Markers in the album**:
  * A missing sticker with a trade coming in gets a green **📥** pill with who sends it and the day (Today / Tomorrow / Wed / sent).
  * A duplicate you're sending gets a blue **📤** pill with who gets it.
  * Set badges show **📥n** / **📤n**, and the Missing tab says how many are planned to come in.

## Updating to 1.8 (manual album editing, Smart planner, Golden Blitz, trade reminders)

1. Run the whole new `supabase/schema.sql` again (adds `sticker_trades.plan_date` and `sent_at`).
2. Upload: **new** `js/trading.js`; **changed** `js/album.js`, `js/rewards.js`, `js/app.js`, `js/version.js`, `css/igo.css`.
3. Replace the companion with `userscript/igo-companion.user.js` 1.8.0 (only the version changed, so the version pill matches).

### Edit an album by hand (accounts not on monopolygo.com)
* Album → **✎** (top bar). Tap a card for **+1**, **−** takes one away: `0` = missing, `✓` = have, `+N` = extras. It saves by itself.
* On a set page: **✓ All collected** / **0 All missing** for the whole set. In **Missing**, one tap marks a sticker collected. **Extras** gets − / + bars.
* A new account can **Start empty (all missing)** or **Start full (all collected)** and then fix what's different.

### Trading days and limits
* A trading day runs **3:00 AM Eastern → 3:00 AM Eastern** (daylight saving handled).
* Each account: **5 sends a day** (change it with the "5 sends/day" button) and **50 stickers received a day** (fixed).
* **Trade** tab: *Today's trading* shows every account's 📤 sends and 📥 receives (done + planned) and the countdown to the reset.
* Every new trade (picked by hand, **Ask for it / Send it**, or the planner) goes on the first day with room. Open trades are listed by day.
* If an old plan breaks the limits, **Spread over days** moves trades onto days with room.
* Marking **Sent** / **Got it** over a limit asks first.

### Smart planner (Trade → ✨, or ⋯ → Smart planner)
* **Strategy**:
  * *Everyone helps everyone*
  * *Rally around one* (pick the account)
  * *Close sets fast* (only sends that bring a set to 7+/9)
* **Sticker focus**: All · 4–5★ · 1–3★ · ★ Gold (pick which Golden Blitz).
* **Plan ahead**: Today · 3 days · 1 week · 2 weeks · until the album ends.
* It plays the albums forward day by day within the limits, counts trades you already planned first, and groups each day's sends by sender. Check the preview, then **Add all to my plan**.

### Golden Blitz (Trade → ★)
* Add each blitz: start time, length, and its **2 featured gold stickers**. Each sticker shows how many of your accounts have it spare (🔁) or are missing it (❔). Pick none to allow any gold sticker.
* Gold stickers are only planned inside a blitz that features them. **Plan** next to a blitz opens the planner on that blitz.
* Blitzes are saved in this browser (like your other iGo settings).

### Reminders (Free Rewards → Alarms)
* 🔄 **Sticker sends reset** (3:00 AM ET), 📮 **trades planned for today**, ★ **Golden Blitz starts**, plus the free gift, shop and wheel resets.
* These ring while iGo is open: banner, sound, and a notification if iGo is in the background.
* **Add reminders to Calendar** puts all of them in your calendar (a daily 3:00 AM ET repeat until the album ends), so they arrive even with iGo closed. Export it again after planning new days.

### Open App: copy the Shortcut name
* The setup shows the exact Shortcut name. **Copy name & open Shortcuts** copies it and opens Shortcuts: tap ＋, add **Open App**, then rename and paste.
* **Copy full prompt** copies a one-line description you can give Siri or ChatGPT.
* If you tap Open and the shortcut doesn't exist yet, Shortcuts sends you back to iGo with the setup open.
* Settings → Open App: **Copy every shortcut name** (one per line) and **Show the setup again**.

## Updating to 1.7 (Open App, Sticker Album, Free Rewards)

1. Run the whole new `supabase/schema.sql` again (adds `album_counts`, `sticker_trades`, `profile_rewards`, plus `apps.open_url` and `app_profiles.player_name`).
2. Upload to GitHub: **new** `js/album.js`, `js/album-data.js`, `js/rewards.js` and the whole `assets/album/` folder; **changed** `js/app.js`, `js/backend.js`, `js/version.js`, `css/igo.css`. (Still keep `userscript/` out of the upload.)
3. Replace the companion in Tampermonkey with `userscript/igo-companion.user.js` 1.7.0. It now also runs on **monopolygo.com**.

### Open App (opens the real app on the iPhone)
A web page can't open an app by its bundle ID, so iGo uses the **Shortcuts** app:
* In Shortcuts make one shortcut per app called **Open {app name}** (e.g. *Open Tycoon 2*) with the single action **Open App → (that app)**.
* In iGo tap an installed app → green **Open …** button (or hold the icon → **▶ Open App**). The first time shows these steps.
* Change the name pattern in **Settings → Open App**. Or give one app its own link (a URL scheme) under **Organize → Open App**.

### Sticker Album (Doomsday Go!)
* On the home screen, under the widget: **Sticker Album** and **Free Rewards** mini widgets (also in **Settings → Game**).
* Pick an account at the top. **Sets** = the 22 set pages like the game (tap a set, swipe or ‹ › between sets). **Missing**, **Extras** (duplicates) and **Trade**.
* Tap a sticker to change its count, and to see which of your other accounts have it spare or need it → **Ask for it** / **Send it** plans a trade. Trades go **Planned → Sent → Done**; Done moves one copy between the two albums.
* Gold stickers can't be traded except during **Golden Blitz** (⋯ menu).
* ⋯ → **Copy trade post**: a ready-to-paste "have / need" list.
* **Pull from monopolygo.com**: open https://www.monopolygo.com/sticker-album with the companion installed, sign in, and the album is read and saved to the matching iGo account (panel → **Save album to iGo** to force it).

### Free Rewards (shop free gift, free items, daily Tycoon Club wheel)
* The companion on monopolygo.com reads the timers on **Shop** and **Benefits** and stores them, so iGo can count down and **alarm** (sound, vibration, notification) when a gift or spin is ready. **Add reminders to Calendar** exports the times as calendar alarms.
* **Auto collect**: with a monopolygo.com tab open, the companion waits for the next timer, then goes Shop → Benefits on its own, presses only the **FREE GIFT!**, **FREE** and **SPIN!** buttons, and saves the new timers. It never presses a priced button or a Loyalty Point purchase, and stops if a payment window opens. Turn it off per account (**Auto** toggle) or in the panel.
* **Linking**: the first time you're signed in, the panel asks *Which iGo account is "name"?* Pick it once; after that it's matched by name.
* **Switching accounts**: in the panel (or iGo → Free Rewards → **Switch**) pick an account; the companion signs out, you sign in again with Facebook yourself (it never types passwords), and the new player is linked to the account you picked.
* **1.7.1 fix (daily wheel):** 1.7.0 didn't wait for the wheel to load and saved the season timer (44 days) as the wheel timer, so it never spun. 1.7.1 waits for the wheel, reads only the wheel's own timer, only spins the free wheel (Loyalty Point cost 0) and clears any wheel timer longer than a day. Replace the companion and upload `js/app.js` + `js/version.js`.
* Not verified yet on a real account: what pops up after FREE / SPIN. The first real collect is the true test; check the panel's activity log.

## Updating to 1.6 (versions, Profiles page, full names)

Same three steps: run the whole new `supabase/schema.sql` again, upload the changed web files, and replace the companion script.

* **MOD version on every app.** When the companion runs on the install page it reads each build's **Added on** date and its **MOD** version (e.g. *MOD 1.83.0*) and stores them. Every install records which version it came from.
  * Under each app's name: the version it's on (`1.83.0`), or an orange **Update** when a newer build was added after the app was last installed.
  * Tap an app to see **Last installed** (date and time), **Installed build** (MOD version + Added on) and the **Current / New build**.
  * **Updates** shows the newest MOD version and a **Version history** of every build seen, with how many of your apps are on each one.
  * Apps installed before 1.6 show the version of the build that was current when they were installed (if the companion had seen it).
* **Profiles** (purple 👥 in the dock): every saved account across your apps, with picture, name, MGO code and links, plus which app and bundle ID it's on. Filter by **All**, **Folders** or **Apps** (pick one or several), search, and view **By app** or as **One list**. With shared groups you can show this space or everywhere.
* **Game links:** paste the whole invite text ("Play MONOPOLY GO! with me! Download it here: https://mply.io/…") and only the link is kept. Several links in one paste fill several boxes.
* **Full names:** long app and folder names wrap onto more lines instead of being cut off (folder titles shrink to fit).

## Updating to 1.5 (rearrange, drag folders, accounts)

Same three steps as 1.4: run the whole new `supabase/schema.sql` again, upload the changed web files, and replace the companion script.
Your apps keep their current order (oldest first) until you rearrange them.

### Rearranging and folders, like the iPhone

* **Hold** an app, then **keep holding and move your finger**: the icons start to jiggle and you're dragging it. (Or hold → **Edit Home Screen**.)
* Drag between icons to change the order. Drop an app **on top of another app** to make a folder with both. iGo names it from the app names (MilanoA3 + MilanoA7 → "MilanoA") and opens it so you can rename it.
* Drop an app **on a folder** to put it inside.
* Inside an open folder, drag to change the order, or **drag an app out of the folder** to put it back on the home screen.
* Tap **Done** (top right) to stop jiggling. While jiggling, tapping an app opens it for editing.
* The companion shows apps in the same order.

### Accounts on an app

One app can hold several game accounts, e.g. MonopolyGo1 → "Main", "Alt", "Mom's".

* **Hold an app**: the menu lists its accounts with their MGO codes (tap **Copy**). It also has **＋ Add account**, **Edit App**, **Change Icon**, Install and Move.
* Each account has a name, MGO code, up to 10 game links, a picture and notes. Add, edit or delete them any time (app → **Accounts**).
* A small green number on an icon shows how many accounts are saved on it. Search also finds account names and MGO codes.
* Accounts are shared with your group when the app is in a shared group. **Copy to…** copies them too, and they're included in Export / Import.
* Account pictures are stored like custom icons: anyone with the exact image link can open the picture. Don't use photos you want kept private.

### Changing an app

Tap an app (or hold → **Edit App**). Tap the big icon to pick a new one or upload your own, and edit the name / bundle ID right there.

### Continue a series

Create (Single or Bulk) shows **Continue a series** chips worked out from the apps already in the space,
e.g. **MilanoB10 · milanoab10**. One tap fills the next name and bundle ID. In Bulk it also sets the bases and the start number.

---

## How it fits together

| Where | What you do |
|---|---|
| iGo (web / iPhone) | Create apps (single or bulk), pick icons, select apps → **Install**, watch the queue, tap **GET** to install signed apps on the phone, retry failures, delete apps |
| Companion (install page) | Same apps and create tools in a panel; **runs the queue**: fills in each name + bundle ID, presses Install, waits for the result, reports back |

* **Needs update**: the companion tells iGo when the current build was uploaded. Any app last installed before that gets an orange **↑**.
* **Queue**: you can add more apps any time, even while it's running. Failed apps can be retried one by one or all at once. The progress bar and time left are based on how long recent apps took.
* **Auto-open installs**: in iGo (on the iPhone) or in the companion (if the install page is open on the iPhone). iOS may still ask you to confirm each install.
* Keep the install page open with **Run queue on this page** on while the queue runs. If the page is closed mid-sign, that app is marked failed after 25 minutes so you can retry it.
* Signed install links may expire after a while. If a **GET** link stops working, use **↻** to sign that app again.
