# session-band

A Claude Code mod: one band above the prompt with the session at a glance.

- **Band**: turn number (a session that already has a cost when the band first counts, such as a resumed one or one where the mod loaded mid-session, counts on from its earlier turns, as its session cost does: its first number is Claude Code's count of the prompts in its history, which can include interrupted prompts and slash commands), output speed of the last response (tok/s), cost of the last turn and of the session, a countdown to the prompt cache's expiry (the expiry Claude Code reports, where it reports one, so a 5-minute cache counts down from 5 minutes; otherwise 1 hour from the last answer; a reported expiry that is not a millisecond time within two hours of now is ignored), and context fill (of the auto-compact window when Claude Code reports one, read at the first prompt of a session and at the end of each answer, and kept for the steps of the next: since Claude Code 2.1.334 most 1M models compact at about 367k of a 400k window; otherwise of the model's window; 100% at most). The band gets an amber frame 20 minutes before the cache expires and a red one at 10. The row drops details as the window narrows instead of wrapping; `×` hides it for the rest of the session.
- **Cache warning**: at 10 and 5 minutes left, a system notification with Claude's icon, titled `<project> — <session title>`, saying how many minutes the cache has left. In the desktop app, clicking it opens the session. A mark the cache was already at or past when the answer arrived is skipped, so a 5-minute cache sends none. Nothing fires while a turn runs.
- **Reload**: after `/reload-plugins` inside a running session the band, the countdown and `/session_data` come back with the next prompt (or the next `/session_data`). Until then the countdown holds where it was.

## The notifier (macOS)

The warning is posted by a small helper app, built once on your Mac (needs Xcode's command line tools; the icon is taken from your installed Claude.app):

```bash
plugins/session-band/notifier/build.sh
```

It builds `~/Library/Application Support/session-band/Session Band.app`, outside the plugin folder, so it survives plugin upgrades (a marketplace install keeps each version in a folder of its own); run it from a clone, or for a marketplace install from the installed plugin's folder, `~/.claude/plugins/cache/claude-kit/session-band/<version>/notifier/build.sh` (`<version>` is the installed version or a commit id). On its first notification macOS asks whether to allow notifications from "Session Band". The mod looks there first, then for an app built by an earlier version at `notifier/Session Band.app` in the plugin folder. Without the helper (or on another OS) the mod falls back to Claude Code's own notification, which also reaches your phone over Remote Control but has no title or click-through; when you are already at the session that one is skipped and a toast says it instead.

## Commands

- `/session_data`: show or hide the band.
- `/session_data demo <minutes>`: pretend the cache has that many minutes left, to preview the colors and the warning; the next answer resets it.

Install instructions are in the [repository README](../../README.md).
