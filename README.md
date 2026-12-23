# J.A.R.V.I.S. Dashboard

A self-hosted home dashboard to replace Heimdall. Each person gets their own page, for example `home.koeble.dev/me` and `home.koeble.dev/wife`, with its own apps, widgets, theme and background pictures.

- **App grid like a phone home screen**: rounded, round, hexagon, card (Heimdall-style) or minimal icons. Hold an app for its menu, or hold and drag it: drop it on another app to make a **folder**, or beside a tile to reorder. Deletes and moves can be undone.
- **Installable app** for phones, tablets and computers, with a **phone layout** (a tab per widget, swipe between them, pull down to refresh) and **alerts** on your phone when an app or service goes down.
- **Notices by webhook**: Uptime Kuma, Sonarr/Radarr, Home Assistant, Proxmox, Watchtower, Grafana, anything that can post to Discord or Slack, or your own scripts send events to a secret address. The dashboard reads each sender's format, sorts by severity, merges repeats, closes a problem when its "back up" arrives, shows them in a Notices widget and the briefing, and pushes the important ones.
- **Outgoing webhooks**: send the same alerts and notices to Discord, Slack, ntfy, Gotify, Telegram, Home Assistant or any JSON webhook, each with its own filters.
- **Quick add**: paste a web address and the name, icon and type fill in by themselves. Running Docker containers that aren't on the page yet are suggested while you edit. A new page opens a short setup guide.
- **Widgets**: clock with a greeting, weather (Open-Meteo, no API key), calendar (any iCal/.ics feed: Google, iCloud, Outlook, Nextcloud; recurring events supported), server stats (CPU, RAM, temperature, disks, network, uptime) and a Docker container list.
- **Docker**: add running containers as apps in one click. Their links are built from `HOST_IP` and the published port. Linked tiles show the container's state, and every app gets an online/offline dot (checked from the server, so LAN addresses work).
- **Themes**: `jarvis` (Iron Man HUD with an arc-reactor clock and a boot sequence), `floral` / Blossom (pastels, flowers and a cat), `moonlit` / Moonlit Garden (Blossom after dark: stars, fireflies, a sleepy cat), `grid` / Neon Grid (Tron-style light lines, a grid floor and racing light trails), `synthwave` (neon sunset over a grid), `terminal` (green phosphor CRT), `ocean` / Nautical (waves and a compass), `forest` / Cabin (pines and fireflies), `nord`, `festive` / Holiday (snow and lights), `midnight` and `daylight`. See [Themes](#themes) for making your own and switching by day and night.
- **Background pictures**: upload several and have them rotate, with dim and blur controls.
- **Heimdall import** that keeps names, links, colours, **icons** and tags (tags become folders).
- **Search bar** that finds your apps, settings (type `weather` or `password`) and actions (`add folder`, `check`, another person's name), or searches the web. Press `/` or `Ctrl+K` to focus it.
- **Multi-user** with optional per-page passwords, private pages, and an admin password.
- All changes save instantly, with no restart. Backup and restore are per page.

## Deploy with Portainer

1. **Stop and remove the Heimdall container** first, because it is using port 80. Leave its config folder alone so you can import from it.
2. Portainer → **Stacks → Add stack** → name it `jarvis`.
3. Paste in [`docker-compose.yml`](docker-compose.yml) and edit the environment. For a work or shared network, use [`docker-compose.work.yml`](docker-compose.work.yml) instead. It trusts no network and has no admin password. See [Using it at work](#using-it-at-work-per-page-passwords).
   | Variable | What it does |
   |---|---|
   | `ADMIN_PASSWORD` | Unlocks editing on every page from anywhere. Without it (and without page passwords), anyone who can open a page can edit it. |
   | `PAGE_PASSWORD_PROMPT` | `true`: when a page with no password is opened, it asks for one to be created. Used by the work stack. |
   | `TRUSTED_NETWORKS` | Addresses that can edit without any password, for example `192.168.0.0/16,10.0.0.0/8,100.64.0.0/10` (your LAN plus Tailscale). `*` trusts everyone. Settings → Security shows the address the dashboard sees for you. |
   | `HOST_IP` | `192.168.1.12`. Used to build links for Docker containers. |
   | `INITIAL_USERS` | Pages to create on first start, as `address:Name:theme`, for example `me:Me:jarvis,wife:Wife:floral`. |
   | `DEFAULT_USER` | Optional. If set, `home.koeble.dev/` goes straight to that page instead of the "Who's here?" picker. |
   | `TZ` | Your time zone. |
   | `DISK_PATHS` | Disks for the stats widget, as `Label:/path` (paths inside the container), for example `System:/host/root,Media:/host/media` (and mount `/mnt/media:/host/media:ro`). |
   | `HOST_OVERRIDES` | `koeble.dev:192.168.1.12` sends status checks for that domain and all its subdomains straight to Caddy. Use this when apps are linked by domain and the container can't resolve or reach them. |
   | `HOST_NAME` | Optional name shown on the stats widget. |
   | `ANTHROPIC_API_KEY` | Optional. Turns on **Ask JARVIS**, the AI assistant (see [below](#ask-jarvis-ai-assistant)). Create a key in the [Claude Console](https://platform.claude.com) under API keys. It stays on the server; browsers never see it. |
   | `PUSH_CONTACT` | Optional `mailto:` or `https:` address given to the phone push services with each alert. It defaults to this project's GitHub page. |
4. To import from Heimdall with its exact icons, uncomment the `/heimdall` volume and point it at Heimdall's config folder (the folder that contains `www/app.sqlite`).
5. Deploy, then open `http://192.168.1.12`.

### Getting the image

The stack uses `ghcr.io/metman2013/jarvis:latest`. The included GitHub Action ([`.github/workflows/docker.yml`](.github/workflows/docker.yml)) builds it for amd64 and arm64 on every push to `main`.

- On GitHub, go to your profile → **Packages → jarvis → Package settings** and either make the package **public**, or add `ghcr.io` in Portainer under **Registries** using a GitHub token with `read:packages`.
- If you don't want to use the registry, comment out `image:`, uncomment `build: .`, and deploy the stack with Portainer's **Repository** option pointing at this repo.

### Updating on the fly

- **Content and looks** (apps, folders, widgets, themes, CSS, backgrounds) change live from the UI. Nothing needs to be redeployed.
- **Code**: push to `main`. GitHub builds a new image, and then in Portainer you open the stack → **Update the stack** → turn on **Re-pull image**. You can also let Watchtower do this automatically (the container already has the Watchtower label), or, if you used a Repository stack, turn on Portainer's **GitOps updates** so it polls and redeploys by itself.
- Your data is kept in the `jarvis-data` volume across updates.

## Caddy

```caddy
home.koeble.dev {
    reverse_proxy 192.168.1.12:80
}
```
Each page is a path on that domain, for example `home.koeble.dev/me` and `home.koeble.dev/wife`. If the domain is only reachable at home and over Tailscale, `TRUSTED_NETWORKS` (LAN plus `100.64.0.0/10`) is all you need. If it is reachable from the internet, also set `ADMIN_PASSWORD` and consider giving each page its own password (Settings → Security). Keeping the HTTPS domain matters for phones: installing the app and getting alerts only work over HTTPS. Pages can also be marked **private** so a password is needed even to view them.

## Using it at work (per-page passwords)

[`docker-compose.work.yml`](docker-compose.work.yml) is a stack for a shared network, such as an office. Each person gets a page locked with their own password, and nobody can edit just by being on the network.

| Setting | Value | Why |
|---|---|---|
| `TRUSTED_NETWORKS` | empty | A trusted network can edit every page without a password, and an office network would cover everyone. |
| `ADMIN_PASSWORD` | unset | Nobody has a master key. Each page belongs to whoever set its password. |
| `PAGE_PASSWORD_PROMPT` | `true` | A page with no password asks for one when it's opened. |
| `INITIAL_USERS` | `me:Me:jarvis,boss:Boss:midnight` | Creates `/me` and `/boss` on the first run. |
| `HOST_IP` | the server's IP | Builds links for Docker containers. |

**After you deploy it:**

1. Open `http://SERVER/me`. A **Lock Me's page** box asks for a password, typed twice. Turn on **Private** if the page should need the password even to view it.
2. Your boss opens `http://SERVER/boss` and does the same with their own password.
3. To rename a page (say `/me` to `/adam`), open Settings → Look → **This page**. Change the **Name** (shown on the picker and avatar) and the **Address** (the URL).
4. Later, use the **🔒** button at the top of a page to log in. Change the password under Settings → Account.

Do steps 1 and 2 right away. Until a page has a password, anyone who can reach the server can change it. **Not now** closes the box, and it comes back on the next visit.

**Once a page has a password:**

- Only someone logged in to that page can edit, rename or delete it. A Private page also hides its links from anyone not logged in.
- A new page can't be copied from a Private page unless you're logged in to that page.
- New pages can still be added by anyone in Settings → Pages. They get the same first-visit prompt.

**If a password is forgotten:**

1. Add `ADMIN_PASSWORD=<something>` to the stack and redeploy.
2. Open the page, click **🔒**, and log in with the admin password.
3. Set a new password under Settings → Account.
4. Remove `ADMIN_PASSWORD` again and redeploy.

Passwords are stored hashed (scrypt) in the data volume. If people other than you will open the dashboard over the network, put HTTPS in front of it (Caddy, nginx, etc.) so passwords aren't sent in plain text.

## Moving from Heimdall

Open your page → ⚙ **Settings → Import / Backup**.

- **Best: from Heimdall's folder.** Mount Heimdall's config at `/heimdall` (step 4 above) and click **Import from Heimdall folder**. This reads Heimdall's database directly and copies its icon files, so everything looks the same.
- **From the JSON export.** In Heimdall, export your items, then click **Upload Heimdall JSON**. The export file has no icons in it, so:
  - if Heimdall is still running, enter its address and its icons are copied from it, or
  - icons are found from Heimdall's app list and from [dashboard-icons](https://github.com/homarr-labs/dashboard-icons) by app name.

Heimdall tags become folders (you can turn this off). Choose **Add** to merge with your existing apps, skipping duplicates, or **Replace**.

## Using it

- **Hold an app** (or right-click it) for a menu: **Edit**, **Move to folder**, **Check now**, **It's a website / It's an app**, **Rearrange apps** and **Delete**. Hold and then drag to move it straight away. Deleting or moving shows an **Undo** button for a few seconds.
- **✎ (pencil)** turns on edit mode: add apps or folders, drag to arrange, click a tile to edit it, or click **×** to delete it. To finish, click any empty spot, press **Esc**, or click ✓.
- **Adding apps**: in edit mode, paste a web address anywhere on the page (or type it in the search box and pick **Add … to the page**). The dashboard opens the site to get its name and icon. Home-network addresses become apps with a status dot; anything else becomes a website link. A **From Docker** row shows running containers with a web port that aren't on the page yet: tap one to add it, or **×** to stop suggesting it.
- **Red dot**: tap it to see why the app looks offline, check again, change how it is checked, or mark it as a website.
- **Arranging widgets**: in edit mode (on a computer or a tablet held sideways), drag a widget by its title bar to move it up or down, or across to the other column. Drag the handle at the bottom of a widget to set its height (anything that doesn't fit scrolls inside it), and the line on a column's inner edge to make the column wider or narrower. Double-click either handle to go back to automatic. The layout is saved with the page.
- **Calendar**: Settings → Widgets → Calendar → **Show** chooses the month with upcoming events, or upcoming events only. With the month showing, its ▾ button folds the month away on that device.
- **⚙ on each widget** opens that widget's settings. Settings also has a **Find a setting** box.
- **Setup guide**: a new, empty page asks for its name, look, weather location, apps and (where page passwords are used) a password. Run it again from Settings → Look.
- **Icons**: type `di:<name>` to use dashboard-icons (for example `di:sonarr`), paste a URL, upload a file, use **Find icon**, or use **Use site icon**. **Save locally** downloads the icon so it works offline.
- **⚙ Settings**
  - **Look**: theme, your own colours and fonts, day/night switching, icon style and size, title, greeting, background pictures, custom CSS.
  - **Widgets**: weather location, calendar feeds, which column each widget is in, and whether stats and Docker are visible without logging in.
  - **Apps & Docker**: add containers, sort A–Z, find missing icons.
  - **Pages** (admin): add, rename or delete pages, or copy one page's apps to a new page.
- **Install as an app**: open your page in the browser, then the profile picture (top right) → **Install as app**. Chrome and Edge on Android and computers install it directly; on iPhone and iPad use Safari → Share → **Add to Home Screen**. It opens full screen on your own page, has **Edit** and **Settings** shortcuts on a long-press of its icon, and shows the last loaded page with an "offline" bar if the dashboard can't be reached (for example, with Tailscale off). Installing needs HTTPS, so use `https://home.koeble.dev/<page>` rather than the IP address.
- **Phones and tablets**: a phone (and a tablet held upright) shows **Home** (search and apps) plus one tab per widget along the bottom; swipe left or right to switch and pull down to refresh. Red badges on the tabs count what's down. Prefer one long page? Settings → Look → **Phones**.
- **Alerts** (Settings → **Alerts**): turn them on on each phone or computer that should get them. You'll get a notification when an app or a service on the page stays down for two checks in a row (about two minutes), and another when it's back; choose which of these you want per device. **Send a test** checks it works. Alerts need the HTTPS address, and on iPhone/iPad the dashboard must be installed to the Home Screen first (iOS 16.4 or newer). Alerts are delivered through the browser maker's push service (Google, Apple, Mozilla), which is the only way to reach a phone that isn't open; the dashboard itself stays private behind Caddy and Tailscale. The keys it uses are stored in `/data/.vapid.json`.
- **Notices (webhooks)**: Settings → Widgets → **Notices** → pick the app → **Add webhook**. Copy its address into the app; **How to set this up** under each webhook gives the exact steps (Uptime Kuma, Sonarr/Radarr/Lidarr/Prowlarr, Home Assistant `rest_command`, Proxmox, Watchtower, Grafana/Alertmanager, Discord- or Slack-style, curl). Apps on the same server should use the `http://<HOST_IP>/hook/…` address shown, since they usually can't reach the https name from inside Docker.
  - **What it understands**: each app's own JSON, Discord and Slack webhooks, ntfy-style headers (`Title`, `Priority`), Gotify-style priorities, form posts, plain text (first line = title) and `GET …?title=&message=&level=`. Anything else is shown as its fields.
  - **How it decides**: a `severity`/`level`/`priority` from the sender wins; otherwise the words decide (down, failed, error → error; warning, degraded, almost full → warning; resolved, back up, recovered → closes the matching problem; downloads and other news → info). Events about the same thing (the same `key`, or the same subject: "Plex is down" and "Plex is back up") are merged and counted instead of piling up. A notice is not pushed again within 10 minutes.
  - **Who gets pushed**: each device chooses in Settings → Alerts: errors and warnings (default), errors only, everything, or none. Several notices within a few seconds arrive as one notification. **Quiet hours** (per page) let only errors through. Tapping a notification opens the notice.
  - The address is the only key: treat it like a password. **New address** replaces it if it leaks. Old news and handled notices clear themselves after a day or so.
- **Send alerts to other apps** (Settings → Alerts → **Send to other apps**): add Discord, Slack, ntfy, Gotify, Telegram, Home Assistant or a generic JSON webhook. Each destination chooses what it gets: app tiles going down, Services going down, recoveries, and which webhook notices (errors and warnings, errors only, everything, or none), and whether it follows quiet hours. Messages are sent from the dashboard's server, so they arrive even with no browser open, and include a link back to the page. **Send a test** checks it; the list shows when each one last sent or why it failed (it retries once).
  - **Home Assistant**: use an automation with a Webhook trigger; the data has `title`, `message`, `level` (error, warning, info, ok), `source`, `url`, `kind` and `items`.
  - **Generic JSON**: by default the same fields as Home Assistant. A custom body can use `{{title}}`, `{{message}}`, `{{level}}`, `{{source}}`, `{{url}}`, `{{page}}`, `{{time}}` and `{{emoji}}`.
  - Destination addresses and tokens are kept on the server and shown only to people who can edit the page; tokens are never shown again after saving. Sending to one of the dashboard's own `/hook/` addresses is refused, and anything it sends carries a marker so it can't loop back in.
- **Amateur radio** (Settings → Widgets → **Amateur radio**, off until you turn it on): the solar and band-conditions ticker from [Ham Radio Banner](https://github.com/KD2YFY/HamRadioBanner) scrolls under the header, with your callsign and a UTC clock: SFI, sunspots, A/K, X-ray, solar wind, Bz, geomag and noise, HF bands by day and night, the VHF outlook (aurora, 6m F2, sporadic-E) and VHF openings. The optional **Amateur Radio** panel (a **Radio** tab on phones) shows the same in detail. Ham news headlines (ARRL, Newsline and DX-World to start; any RSS feed or a site with a feed) can be shown in the panel and scrolled on a second ticker line. The briefing gets a line about which bands are good. Hover over the ticker to pause it. Data: N0NBH (hamqsl.com) through the KD2YFY.net cache, refreshed every 15 minutes, plus NOAA SWPC for the aurora and Kp forecast. The weather location is used to tell day from night.
- **Ask JARVIS** (Settings → Widgets → **Ask JARVIS (AI assistant)**, off until you turn it on): a chat button in the header opens a conversation with the assistant. See [Ask JARVIS](#ask-jarvis-ai-assistant).
- **Calendar**: in Google Calendar, go to Settings → your calendar → **Integrate calendar** → **Secret address in iCal format** (it ends in `/private-…/basic.ics`). The "Public address" gives HTTP 401 unless the calendar is public.
- **Ambient Weather station**: Settings → Widgets → **Personal weather station**. Paste the API key and Application key from ambientweather.net → Account → API Keys. If the account has more than one station, enter the one you want in **Station MAC address**. Any format works (`00:0E:C6:20:0F:7B`, dashes, or no separators), or pick it from the list after **Connect & test**. Live readings (temperature, wind and gust, rain, pressure, UV, indoor) replace the current conditions. The forecast still comes from Open-Meteo. The keys are never sent to people viewing the page without edit rights.
- **App or website**: each link has a **Type** in its editor. **Apps** (self-hosted) get a green or red dot. **Websites** (Gemini, Gmail…) are never checked. Links left on **Automatic** count as apps when they point to your home network: LAN or Tailscale IPs, `.local`/`.lan`/`.ts.net` names, your `HOST_OVERRIDES` domains, or a matching container. Everything else counts as a website.
- **Online check per app**: in the app editor, **Online check** can be **Automatic** (a matching container, otherwise the web address), **Web page**, **Port (TCP)** or **Ping**. Set a different address to check if needed: for example, a tile can open `https://nas.koeble.dev` but check `192.168.1.20:445`. Click **Test** to try it.
- **Services widget** (Settings → Widgets → Services): monitors that aren't app tiles, all added and edited from the GUI with a **Test** button:
  - **Check**: a web page, a TCP port (SSH, SMB, MQTT, databases…) or ping (printers, switches, access points).
  - **Uptime Kuma**: reads one of your status pages (address + status page slug; no login needed). Optionally list only some monitors.
  - **Proxmox**: nodes, VMs and LXCs with CPU/RAM. Needs an API token (Datacenter → Permissions → API Tokens) with the read-only **PVEAuditor** role, entered as `user@pam!tokenname=secret`.
  - **Home Assistant**: the state of entities you list (UPS, sensors, switches). Needs a long-lived access token. `unavailable`/`unknown` count as down, plus any states you add (e.g. `on_battery`).

  Problems show up in the daily briefing too. Tokens are only sent to people who can edit the page.
- **Status dots**: apps that match a Docker container (chosen in the app editor, or matched automatically by name or image) show the container's state. Other apps are checked over the web from inside the container.
- **Red status dots on apps that work**: the web check runs from inside the container. Settings → Apps & Docker → **Check all apps now** shows the reason for each one. Common fixes are: use the LAN IP instead of a Tailscale or MagicDNS name, set `network_mode: host`, or mark the link as a website.
- **Container labels** (optional) override the guesses: `jarvis.name`, `jarvis.url`, `jarvis.icon`. Homepage-style `homepage.name`, `homepage.href` and `homepage.icon` labels also work.

## Themes

Settings → Look:

- **Theme**: pick one of the built-in themes, or a saved theme.
- **Customize colours & fonts**: start from the current theme and change its accent, second accent, background, panels, text and dim text colours. You can also change how see-through the panels are, the font, the corner rounding and the glass blur. Changes show as you make them. ↺ next to a colour puts the theme's own colour back. A new background colour replaces the theme's pattern.
- **Save as a theme**: name your tweaks and every page on the dashboard can use them. Saving again under the same name updates it; × on its card deletes it.
- **Day and night**: switch between a day theme and a night theme automatically, at sunrise and sunset (from the weather location), at set times, or with the device's dark mode. For example, use Blossom by day and Moonlit Garden at night. Either one can be a saved theme.

You can still add live custom CSS (Settings → Look → Custom CSS), or drop your own theme `.css` files into `/data/themes`. A file named `mytheme.css` styles `.theme-mytheme`.

## Ask JARVIS (AI assistant)

An optional assistant that talks back. It runs on the Claude API, through your own Anthropic account.

1. Create an API key in the [Claude Console](https://platform.claude.com) (API keys), and add some credit to the account.
2. Add `ANTHROPIC_API_KEY=<your key>` to the stack's environment in Portainer and redeploy.
3. Settings → Widgets → **Ask JARVIS (AI assistant)** → turn it on. The section confirms that the key is set.

Open it with the chat button in the header or **Ctrl+J**. You can also type a question in the search bar and pick "Ask JARVIS". The chat has buttons for common questions ("Brief me", "What's down?", "Weather today", "What's on my calendar?", "How are the bands?"; edit them in settings). You can also type anything.

- **Spoken replies:** each sentence is read aloud as it arrives, using the browser's built-in voices (Firefox, Chrome, Edge and Safari all have them). The speaker button mutes it; the gear picks a voice and speed for that device. On the JARVIS theme it picks a British male voice if the device has one. The speaker on a reply says it again.
- **What it knows:** it looks things up live with read-only tools: weather and the weather station, the calendar, which apps and services are down, notices, server stats, Docker containers and band conditions. It can't change settings or restart anything. Server stats and Docker are only used when the page shows them to that person. It also answers general questions.
- **Personality:** the JARVIS theme gets the butler, addressed as "sir" (or the greeting name). Other themes get a friendly assistant. You can rename it (for example "Kitty" on the floral page), change what it calls you and add personality notes.
- **Who can use it:** only people who can edit the page, unless you turn on "Let visitors who aren't logged in ask too".
- **Cost:** with Claude Opus 5.5 (the default) a question costs a few cents, and a briefing that checks several things costs a little more. Sonnet 5.5 costs about half as much and Haiku 5.5 well under a cent. Settings shows this month's questions and an estimated cost. A daily question limit (100 to start) guards against surprises.
- **Privacy:** questions, and the dashboard data a question looks up, are sent to Anthropic's API to produce the answer. Nothing is sent until someone asks. The conversation is kept in that browser tab only, and Start over clears it.

## Accessibility

The dashboard targets **WCAG 2.1 level AA**, the standard ADA compliance is usually measured against. Every screen (all 12 themes, settings, dialogs, the assistant and the phone layout) is checked with the axe-core scanner and passes with no violations.

- **Keyboard:** everything works without a mouse. Press Tab and the first stop is **Skip to main content**. Every theme shows a clear focus ring. Dialogs and Settings keep Tab inside until they close, then put focus back where you were.
- **No dragging needed:** on an app, the menu key or **Shift+F10** opens its actions: move earlier/later, move to a folder, edit, and "Why is it offline?". In edit mode each widget has a **Move or resize** button (move up/down, switch column, taller/shorter, wider/narrower column).
- **Shortcuts:** Ctrl+K search, Ctrl+J Ask JARVIS, Alt+Z presses Undo on the last message, Escape closes.
- **Screen readers:**
  - Icon buttons, fields and dialogs all have names.
  - Status dots are also read as "online", "offline" or "needs attention".
  - Apps going down or coming back, messages and assistant replies are announced.
  - The page has proper headings and landmarks.
- **Colour:** every theme's text and accent colours meet the 4.5:1 contrast minimum. The theme editor warns you when a custom colour would make text hard to read. Warning dots are diamonds, offline dots are circles, so the colour isn't the only signal.
- **Motion:** the radio ticker has a pause button and stops while hovered or focused. **Reduce motion** (in the profile menu for anyone, or Settings → Look → Accessibility) turns off animations and the boot sequence on that device. It's on automatically when the device asks for reduced motion.
- **Zoom:** pages reflow down to 320px wide (400% zoom) without sideways scrolling, and pinch-zoom is never blocked.

Automated checks can't catch everything. If someone who relies on a screen reader or switch access uses the dashboard, their feedback is the real test.

## Development

```bash
npm install
DATA_DIR=./data PORT=8080 npm run dev     # http://localhost:8080
```
Requires Node 22.13 or newer (it uses the built-in `node:sqlite` for the Heimdall import). The dependencies are Express and web-push. The frontend is plain JavaScript modules with no build step.

```
server/   index.js (routes) · store.js (JSON files in /data) · auth.js · docker.js · stats.js
          weather.js · calendar.js (iCal + recurrence) · heimdall.js · icons.js · net.js
          monitors.js (checks, Uptime Kuma, Proxmox, Home Assistant) · push.js (alerts) · notices.js (incoming webhooks) · outbound.js (outgoing webhooks)
public/   dash.html + js/dash.js (dashboard) · js/settings.js · js/wizard.js · js/common.js
          sw.js (offline copy, alerts) · app-icons/ · css/base.css · themes/*.css · index.html (page picker)
```
