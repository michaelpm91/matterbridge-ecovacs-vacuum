# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.3] - 2026-11-27

### Fixed

- **A room clean no longer shows as "travelling to room" for 90 seconds on the X2.** The serviced area was deliberately held unset until the robot reported which room it was in, so a controller could tell travelling from cleaning, with a 90-second fallback for models that never report one. The X2 never resolves a spot area from its position, so that fallback was not a safety net but the only path: measured live, `CleanReport: spot_area` confirmed cleaning 1.5s after the command while `ServiceArea.currentArea` stayed null until the fallback fired at exactly 90.000s. Apple Home compares `currentArea` against `selectedAreas`, so it reported the robot as still on its way for a minute and a half of actual cleaning. Model definitions now declare `areaReporting`: the X2 family announces the requested room as soon as the clean starts, while models that do report a position keep waiting for it (and keep the fallback). Position reports still drive the area either way, so a robot that moves between rooms keeps correcting it.
- The `DeebotPosition` handler logs what it sees at debug level. It previously logged nothing, so a position that never resolved to a room was indistinguishable in the logs from one that never arrived — which is what made the above take a live capture to pin down.

## [0.2.2] - 2026-11-27

### Changed

- **Packing and publishing no longer delete `package-lock.json`.** `ecovacs-deebot` reaches XMPP-era robots through `simple-xmpp`, which depends on `reconnect-core` by GitHub tarball URL rather than from the npm registry. Without the lockfile npm re-resolves that URL from source, so a GitHub outage broke `npm publish`, `npm run npmPack` and `npm run reset` outright — even with every package already in the local npm cache. Retaining the lockfile lets the cache satisfy it. Verified against 0.2.1: the same 190 packages at the same versions with no dev entries, differing only in that a few are listed at nested rather than hoisted paths. The registry package of the same name cannot be substituted — it is a different fork, missing the `opts.emitter` support `node-xmpp-core` depends on.
- `npmPack`/`npmPackDev` restore `package-lock.json` as well as `package.json`, so packing a tarball no longer leaves unrelated dependency drift in the committed lockfile.

### Fixed

- **The plugin now recovers when the Ecovacs cloud stops accepting its session.** Access tokens lapse after about a week, and from then on every command came back as error 3 (`RequestOAuthError: Authentication error`) while the MQTT socket stayed open. Nothing closed, so the only reconnect trigger — the socket's `close` event — could never fire, and the plugin went on polling a session it could no longer use: observed live running that way for roughly 13 days, logging three errors every 90 seconds and never reconnecting, with the robot absent from the bridge throughout. Error 3 is now treated as a session failure: the cached token is discarded so the next connect logs in afresh, and a reconnect is scheduled. A single keepalive poll raises one error per command it sent, so the three that arrive together produce one reconnect rather than three.
- **An expired cloud session is no longer reported to controllers as a fault on the vacuum.** Error 3 had no mapping, so it fell through to `UnableToCompleteOperation` and put the Matter endpoint into `Error` — a cloud problem showing as an alert on a perfectly healthy robot. This is the same trap already fixed for the library's negative codes, which error 3 escaped by being positive.

## [0.2.1] - 2026-09-05

First release published to npm, under the new name.

### Changed

- **Attribute writes are serialised instead of fired all at once**, which makes commands from a controller less likely to fail while the robot is reporting. Each write holds a lock on its cluster for as long as its transaction is open, and Matterbridge's `pause`/`resume`/`goHome` set `RvcRunMode.currentMode` _synchronously_ inside the command — a synchronous lock request throws rather than waiting, so a write of ours still in flight failed the whole command ("could not complete" in the controller). A single state change used to open up to six writes at once, and the robot pushes one about every second while it works, so the locks were held far more of the time than the writes themselves take. This narrows the window rather than closing it: only Matterbridge acquiring those locks asynchronously would do that.

- The device-verification command is documented as the bare `matterbridge-ecovacs-vacuum-verify` rather than `npx matterbridge-ecovacs-vacuum-verify`. `npx` resolves a bare command name to a package of that name, and no such package exists — so the documented form failed on exactly the off-host machine the `--device-id` flag exists to serve. Running it elsewhere needs `npx -p matterbridge-ecovacs-vacuum`, which is now spelled out.

- **Renamed to `matterbridge-ecovacs-vacuum`.** `matterbridge-ecovacs` is taken on npm by an unrelated plugin (bubez81's), and Matterbridge installs plugins by npm package name, so the two could not coexist. The verification CLI is now `matterbridge-ecovacs-vacuum-verify` and the config file `matterbridge-ecovacs-vacuum.config.json`.

- **Fixed the device failing to appear after the area-ID change.** `ServiceArea.currentArea` must name one of the supported areas, and Matterbridge defaults it to `1` — which stopped being a valid area once IDs came from the robot's own numbering (rooms numbered from 1 produce Matter IDs from 2). The cluster then refused to initialise, so the endpoint stayed inactive, the robot vanished from the bridge, and every update logged "endpoint is in the inactive state".
- The plugin no longer writes to an endpoint Matterbridge has torn down, and rebuilds it on the next connection instead. Previously a plugin restart or update left the robot pushing updates at a dead endpoint forever.

- **Matter area IDs are now derived from the Ecovacs area rather than discovery order.** Room details arrive as separate pushes, so their order varies between runs — observed live, where the same controller area meant two different rooms across restarts. Selections made in a controller (including saved automations and scenes) now keep pointing at the room they were made for.
- `ServiceArea.currentArea` reflects where the robot actually is rather than where it was sent, so a controller can distinguish travelling to a room from cleaning it. It is driven by the robot's reported position, with a 90-second fallback that assumes arrival for models that never report one.

- **Room cleans now show as cleaning rather than "travelling to room".** The plugin never wrote `ServiceArea.currentArea`, so it kept Matterbridge's default while the controller had selected a different room; Apple Home compares the two and reports the robot as still on its way. The serviced area is now announced when a room clean starts, tracked from the robot's own reports, and cleared when it stops cleaning.
- The library's internal error codes (negative, e.g. `-2 "Unhandled error"`) are no longer reported as device faults. They put the Matter endpoint into `Error`, which controllers show as an alert on an otherwise healthy vacuum mid-clean.

- The run mode the controller asked for is reported back while cleaning. Apple Home requests `SpotCleaning` when rooms are selected; answering `Cleaning` made it treat the request as not having taken effect, so the vacuum never showed as cleaning.
- Command sequences that wait for a settle interval now run in the background. Matterbridge applies its own cluster state only after the handler resolves, so awaiting in the handler delayed the command response by the settle time and let our state write land before Matterbridge's — the two then fought over the attribute.

- **A vacuum-only clean no longer triggers a mop-pad wash, and "return to dock" actually docks the robot.** Ecovacs commands are applied asynchronously, so a clean sent immediately after `setWorkMode` ran under the _previous_ work mode, and a `charge` sent immediately after a stop was dropped — leaving the robot stopped mid-floor. Dependent commands now wait for the previous one to settle.
- Station activity (`washing`, `drying`, `airdrying`) no longer changes the reported state. A mop-pad wash runs both before and after a job and is reported every second for minutes, so treating it as a state change made a freshly started clean flip to Charging for the length of the wash — which controllers showed as stuck "preparing".
- `batChargeState` follows the dock's own report again rather than the resolved operational state, which made it flap between charging and not-charging while a job started.

- **Fixed commands failing in the controller ("could not complete").** Command handlers wrote Matter attributes synchronously, which deadlocked against the writes Matterbridge's own RVC cluster servers make inside the same command transaction (`[synchronous-transaction-conflict]`). State updates from a command are now deferred until the transaction has completed.
- `pause` and `resume` now use `clean_V2` on V2-generation firmware. The library's `pause()`/`resume()` send the non-V2 `clean` act, which the X2 ignores — the same trap already found with `stop`, so pausing from the controller had no effect on the robot.

- Operational state is now resolved in one place from two independent inputs (the cleaning task and the dock) instead of cross-guards spread across both event handlers, so the precedence rule is explicit: the cleaning side wins while the robot is off the dock, otherwise the dock's view wins. `batChargeState` derives from the resolved state, so a dock reporting `charging` while the robot is away cleaning no longer claims the battery is charging. (Design borrowed from bubez81/matterbridge-ecovacs.)
- Clean state is polled again on the X2 family using `getCleanInfo_V2`, which the firmware accepts — only the classic `getCleanInfo` is rejected with 20003. Previously the plugin relied solely on pushed events, so a dropped MQTT message left the state stale. Model definitions declare `cleanStatePoll` (replaces `cleanStateIsPushOnly`).
- Reconnect now backs off `5s → 15s → 30s → 60s → 120s` instead of retrying flatly every 30s, and resets after a successful connect.

- `goHome` and RunMode Idle now end the job with the V2 stop (`clean_V2` act=stop) before docking. The library's non-V2 `stop()` is ignored by V2 firmware, so jobs interrupted by "send home" stayed "paused" in the Ecovacs app forever (verified live on the X2).
- Cleaning type (Vacuum / Mop / Vacuum & Mop / Mop after Vacuum) is now selected with `setWorkMode`, pinned before every clean. Verified live on an X2 Omni: the previously used `setSweepMode` is a scrubbing-style toggle, not the vacuum/mop selector — a "vacuum-only" clean could mop the floor if the Ecovacs app had left mopping enabled, and merely sending `setSweepMode` triggered a mop-pad wash at the station. Model definitions now declare `cleanTypeStrategy: 'workMode' | 'none'` (replaces `supportsMopping`/`skipSweepModeOnVacuumOnly`).

### Added

- Recognise the CleanReport values a run started from the Ecovacs app reports — `entrust` (AI clean), `qcClean`, `singlePoint`, `move`, `comeClean`, `area`, plus `goCharging`/`slot_charging`. Previously an app-initiated clean showed as Docked in the controller while the robot was out working.

- Configurable, persisted Ecovacs client **device ID** (`deviceId` config field). The plugin logs the ID it uses on every start, persists a generated one so restarts/hostname changes cannot silently invalidate Ecovacs device verification, and prefers an explicit config value. Error 1013 now logs the exact verification command to run.
- `matterbridge-ecovacs-vacuum-verify` CLI (`bin`) — the device verification is now part of the published package instead of a repo-only script, and takes `--device-id ID` so verification can be performed from any machine on behalf of the Matterbridge host (e.g. a Home Assistant VM).
- Ecovacs session caching: the access token is persisted in the plugin storage and reused across Matterbridge restarts (~6.5-day trust window, validated against the API on start, invalidated when the account, country, or hostname changes). Avoids a fresh login every restart — Ecovacs re-triggers device verification (error 1013) when it sees too many logins from one device ID.
- `scripts/verify-device.mjs` — one-time Ecovacs device verification (login error 1013). Since ~2026-07-14 Ecovacs requires each API client device ID to complete an email verification once; this ports the flow from DeebotUniverse/client.py PR #1706.
- Work-mode and sweep-mode commands in the interactive test console (`wm`, `wm0`–`wm3`, `sm0`, `sm1`) and a `--device N` selector in both debug scripts.

## [0.1.0] - 2026-07-25

First public release, formalised from the `matterbridge-deebot-x2` prototype.

### Added

- Matter RVC bridging for Ecovacs robot vacuums via Matterbridge (start/stop/pause/resume/go home, clean modes, suction speeds, battery, charging state, error reporting).
- Room (spot area) cleaning driven by the robot's saved map, exposed through the Matter ServiceArea cluster.
- Declarative per-model capability registry (`src/models/models.ts`) keyed by Ecovacs device class, with a conservative default profile for unknown models.
- Deebot X2 family profile (`e6ofmn` + aliases): `Clean_V2`, `freeClean` room cleans, push-only clean state, mop control with the vacuum-only sweep-mode quirk handled.
- Support for multiple robots on one Ecovacs account.
- Automatic reconnect after MQTT connection loss.
- Interactive command console (`scripts/test-commands.mjs`) with TX/RX tracing that surfaces silently rejected commands, for validating new model entries.
- Connectivity debug script (`scripts/debug-ecovacs.mjs`).
