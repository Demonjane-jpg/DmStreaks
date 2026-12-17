# DmStreaks

A Vencord userplugin that shows a streak badge in your Discord DM list. Keep a streak alive by exchanging messages or joining a private call. Pick a different icon for each person.

## Install

You need a [Vencord source build](https://docs.vencord.dev/installing/custom-plugins/). Download this repository using **Code → Download ZIP** and extract it.

1. Copy the **dmStreaks** folder into `Vencord/src/userplugins/`. The entry point should be `src/userplugins/dmStreaks/index.tsx`.
2. From the Vencord checkout, run `pnpm build --dev`. If this is your first source build, follow Vencord’s installation instructions to inject the build.
3. Restart Discord. Check **Settings → Vencord → Plugins → DmStreaks** if the menu is missing.

## Use

Right-click a one-to-one DM and select **Streak → Enable Streak**. Reopen **Streak → Icon** to choose 🔥, ❤️ or 💀. Your choice stays local. Turning the checkbox off hides the badge and keeps tracking. Disable the plugin globally to stop tracking all DMs.

| Badge | Meaning |
| --- | --- |
| 🔥 12 | A 12-day streak. The icon evolves at 7, 30, 60, 100, 200 and 365 days. The count has no cap. |
| ❤️ 27+ | At least 27 days of history are available. Hover to check scan progress. |
| Clock | Less than four hours remain. A mutual exchange or shared private call restores your icon. |
| Faded icon | The streak ended. The next qualifying interaction starts a new streak at one. |

## Counting

The count starts at one and increases every 24 hours from the start of the streak. Each fresh exchange of messages from both people renews the 24-hour deadline. A reply consumes the latest unanswered message sent less than 24 hours earlier. If expiry and a daily increase coincide, expiry takes priority.

A private call protects the streak while both people are connected. A new 24-hour countdown starts at Discord’s recorded call end. Missed calls, group DMs and server voice channels do not count.

## History and privacy

The desktop plugin checks available Discord history for opted-in DMs, including activity from mobile. It displays cached results while it checks older messages in batches of 100. An initial scan can take time in a busy DM. Hover over a badge to see when the streak started and when a previous streak expired, if known.

The plugin saves preferences, participant and channel IDs, message IDs and timing data in Vencord DataStore on your device. It does not save message text or use an external sync service. Each installation calculates the count independently. Missing records, deleted messages and differences in cached history can affect the count. Historical calls use the call message timestamp to approximate the start because individual join times are unavailable.

## Tests

Run the simulated history, timing and tracker tests with Node.js 24 from this repository.

```sh
node --test engine.test.mjs tracker.test.mjs history.test.mjs
```

## License

[GPL-3.0-or-later](LICENSE)
