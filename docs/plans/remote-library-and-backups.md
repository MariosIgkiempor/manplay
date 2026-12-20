# Remote Library, Backups and USB drives: plan

Date: 2026-12-17. Status: planned, nothing built yet.

"Export" is one list of four different things. This plan replaces it with three areas, each with
its own page and its own rules.

| Area | What it is for | How it moves | How many |
|---|---|---|---|
| **Remote Library** | One library that every member's devices share | Both ways, on its own | 0 or 1 per device |
| **Backups** | Private copies of this device's library | One way, on its own | Any number |
| **DJ gear** | USB drives for players, and the rekordbox XML file | When you press Export | Any number |

A Remote Library or a Backup can be on Tailscale or on R2. A Remote Library can also be in the
library folder, as it can today.

## What exists today

- Auto-sync already carries tags, playlists, cues, analysis, covers and waveforms
  (`libsync_worker` in `lib.rs`). It also downloads songs that other devices added.
- Song files never upload on their own. They need a review and a press of **Sync** (`sync_apply`).
- A destination that is not the shared library is "Files only" (`sync_targets.libsync = 0`). It
  syncs both ways and holds no playlists, tags or cues. It cannot restore a library.
- Settings are per device. Two members can write keys into the same files in different notations.
- USB export has its own browser, chooser and review. It only shares a menu, a route prefix and a
  breadcrumb with sync.

## Decisions

Chosen by Mario on 2026-12-17:

1. Removing a song removes it everywhere, without a question. It can be recovered for 30 days.
2. "Only on this device" stays for tags and playlists. New items are shared by default.
3. Existing "Files only" destinations become Backups.
4. Every member must update before they can sync again.
5. USB export is its own concept. Its screens never use the word "sync".

Decision 1 needs an exception to the "Destructive file actions" rule in `CLAUDE.md`. PR 7 edits
the rule.

Defaults this plan picks. Change any of them before the PR that builds it starts:

- "Everyone" means every device in the library. There are no accounts or admins, so any member can
  change a library-wide setting.
- The auto-sync switch becomes **Pause on this device**.
- A song edited on two devices in a way that cannot be merged waits under **Needs you**.
- More than 25 removals in one sync stop and ask, the same limit as `brake::LIMIT`.
- rekordbox XML sits beside USB drives, because both prepare music for other DJ equipment.

## What you see

```
Library                      Remote Library page
Files                          Sync       what is moving, and what needs you
Metadata                       Members    devices, last seen
                               History    changes, with Undo
SYNC                           Settings   "For everyone" / "This device"
  Remote Library  ✓
  Backups                    Backup page
    manplay-backup  ✓          Backup     last run, songs held, space used
  Import                       Restore    whole library, or one song
    Downloads  ↓4              Settings
DJ GEAR
  USB drives                 USB drive page
    DJ STICK  38.5 GB          as today, under its own heading
  rekordbox XML
```

Adding either kind starts with what you want ("Share a library" or "Back up this device"). The
service comes second. The choice is made before anything is saved, so no destination exists
without a role. A Backup gets its role in the same press that adds its folder. Starting or joining
a library has to add the folder first, to see what is in it; backing out forgets it again. A folder
added by an older version can still be without a role (`sync_targets.role` is null): its page asks,
and nothing reads or writes it before the answer.

Leaving a Remote Library also removes its destination. The files there stay.

### Library-wide settings

| For everyone | This device only |
|---|---|
| Library name | Device name |
| Key notation in file tags (`AnalysisSettings.key_format`) | Music folder |
| Whether re-analysis replaces hand edits (`replace_edits`) | Pause, streaming, cache size |
| Whether new items start shared or private (`default_scope`) | Online services and their tokens |
| Ignored files and folders (`sync_ignored`) | Theme, shortcuts, tag keys |

A device outside a Remote Library uses its own values. A device that joins takes the library's
values. Changing the key notation affects songs written from then on, not files already tagged.

## Data

### This device

```rust
/// What a destination is for. Set when it is added.
enum TargetRole { RemoteLibrary, Backup }
```

`sync_targets.role` replaces `sync_targets.libsync`. A partial unique index allows one
`remoteLibrary` row. `SyncTarget` also gets a typed `service` (`Tailscale` or `R2`), parsed once
from the `r2:` prefix of `tailnet`. The column itself does not change.

### On a Remote Library

- `library.json` goes to `format: 3`. Older builds refuse that format in
  `membership::check_format` and stop syncing library data.
- A new `library_setting` entity goes in the op log. Its id is the setting's name and the newest
  edit wins. `ops::FORMAT` stays at 1.
- Removed songs move to `.manplay/trash/<UTC date>/<removal>/<old path>` and are deleted after 30
  days. `<removal>` is the time the song was deleted (UTC milliseconds) and the end of the ID of
  the device that did it, so two removals of one path do not meet. `-2`, `-3`, … follows when the
  same removal already put a file there. The old path is whole, so the file can be put back by
  hand.
- The `file` entity gets two fields. `removed: true` comes right before `present: false` when a
  person deleted the song in the app: only then does it leave other devices without a question.
  `trashed` says where in the trash the file is, or that there was none. Older builds skip both
  and show the removal for review, as before.

**Gap to close.** `sync_apply` does not read `library.json`, so an older build could still change
song files after the update. That build only does so when someone presses **Sync**. The lock file
(`.manplay/sync.lock`) is the one thing it obeys. PR 5 must test whether an older build refuses to
write files, and state the result in the PR.

### On a Backup

```
<backup folder>/
  Artist/Album/01 Song.flac             plain files
  .manplay/
    .ignore
    backup.json                         {format, deviceId, deviceName, createdAt}
    database/<UTC time>.db.gz           one a day when something changed, kept 30 days
    replaced/<UTC date>/<old path>      songs replaced or removed, kept 30 days
```

- The database copy holds private tags and playlists too. It leaves out `analysis.waveform`,
  which is about 1 GB for 20,000 songs and can be computed again.
- The copy is not encrypted. Anyone who can read the folder or bucket can read it. The add screen
  says so.
- Credentials stay in the keychain and are never in a backup.

## Safety rules

1. A Backup never changes the library. Only Restore does, when someone asks for it.
2. One device writes to a Backup. If `backup.json` names another device, the run stops and offers
   Restore or another folder.
3. A Backup never writes into a folder that has a `library.json`. Today a "Files only" destination
   can be someone's shared library, so this is checked before the first run after the update.
4. A missing file is not a removal. An unplugged drive or a changed library folder removes nothing.
   This keeps today's 7-day wait (`GRACE_SECS`).
5. A file found only on the Remote Library, with no entry in the log, is never deleted. It is
   offered as **Bring into your library**.
6. Removals that were already waiting when a device updates are held once for review.
7. Nothing older than 30 days is deleted while the clock may be wrong
   (`skew::old_things_may_go`), or unless the destination's own time is within a day of this
   device's (`prune::SafeToPrune`, which every such delete takes). A destination that does not say
   its time, as a shared library kept in a plain folder, keeps everything.
8. A library folder set up by a newer manplay (`library.json`'s format) is never written to, by any
   sync, upload, removal, cover or waveform transfer. It is read again under the lock
   (`membership::refuse_newer`).
9. Nothing a restore puts in the library folder counts as an edit made here, whether it ends, is
   given up, or the app goes away midway.

## Landing order

```
1 USB drives ──────────────────────────────┐
2 Roles ─┬─ 3 Backup ── 4 Restore ─────────┤
         └─ 5 Library settings ── 6 Songs ─┴─ 8 Pages
                                   └─ 7 Removals ─┘
```

PR 1 and PR 2 are independent and branch from `main`. PR 3 and PR 5 can run side by side after
PR 2. Both edit `lib.rs`, so the second one to land rebases. PRs 1, 4, 7 and 8 change how someone
interacts with the app and wait for Mario's review.

Hold the release until PR 8 lands. Between PR 3 and PR 8 the behaviour is new but the Export page
still has the old words.

Every PR ends with `bun run verify`, `cargo clippy` and `cargo test` passing. Live checks of sync run
the real app against a local WebDAV server through `MANPLAY_DAV_BASE`, with two data folders as
two devices. R2 checks need a test bucket.

### PR 1: USB drives get their own place

- [ ] Depends on: nothing. Review: yes.
- [ ] Files: `routes/export.usb.tsx` → `routes/usb.tsx`, `routes/export.rekordbox.tsx` →
      `routes/rekordbox.tsx`, `usb-drives.tsx`, `rekordbox-source.tsx`, `sidebar-sync.tsx`, new
      `sidebar-gear.tsx`, `places.ts`, `place-crumb.tsx`, `command-palette.tsx`, `more.tsx`,
      `phone-tabs.ts`, `tutorial-script.ts`, `scripts/harness.mjs`.
- [ ] Change: a **DJ gear** sidebar section outside Sync, with USB drives and rekordbox XML. Both
      leave the Export page, its history, its settings and **Add destination**.
- [ ] Result: `/usb` lists plugged-in drives, or says to plug one in. With one drive it opens
      that drive. Export, browse, edit, backups, reset and eject all still work.
- [ ] Unit: route schemas and phone tabs. No text in the USB components contains "sync".
- [ ] Live: harness on mac, Windows and iPhone. Open `/usb`, export to DJ STICK, eject. No console
      errors.
- [ ] Perf: time from click to the drive's song list. Measure on `main` first. Fails above 110%.

### PR 2: every destination has a role

- [ ] Depends on: nothing. Review: no.
- [ ] Files: `schema.sql`, `db.rs` (migration to layout 8), `membership.rs`, `write.rs`, `sync.rs`,
      `lib.rs`, `api.ts` and the components that read `libsync` or `isR2`, `fake-places.ts`.
- [ ] Change: `role` and `service` replace `libsync` and `isR2`. `libsync = 1` becomes
      `remoteLibrary`. Everything else becomes `backup`.
- [ ] Result: no visible change. `synced_files` is kept, so nothing uploads again.
- [ ] Unit: the migration test, a second `remoteLibrary` row is refused, and a table test for
      parsing services.
- [ ] Live: open a copy of a real `library.db` from layout 7. Destinations and counts match.
- [ ] Perf: launch time with 20,000 songs. Measure on `main` first. Fails above 105%.

### PR 3: Backups run on their own, one way

- [x] Depends on: PR 2. Review: no.
- [x] Files: new `backup.rs` and `backup/` (plan, claim, keep, database copy), `sync.rs`,
      `lib.rs`, `db.rs`, `jobs.ts`, `target-page.tsx`.
- [x] Change: a backup worker runs 30 seconds after the library settles, at launch, and every
      10 minutes. It uploads new songs and follows moves. Before it replaces or removes a file,
      it moves the old one to `replaced/`. It writes the database copy first, not last: a first
      run can take hours, and the copy is the part that cannot be made again.
- [x] Result: the status bar shows a Backup job. The page shows songs held, the last run, and how
      many streamed songs are not in the backup because this device has no file for them.
- [x] Unit: one test per safety rule 1 to 4 and 7, the 25-removal stop, and a run that is
      interrupted and repeated ends in the same state (`backup/tests.rs`).
- [x] Live: edit, move and delete songs. The WebDAV folder matches the library, the old files are
      in `replaced/`, and the library is byte-identical. Edit a file on the server: the library
      does not change. Point the app at a folder with a `library.json`: nothing is written. Run as
      tests against an in-process WebDAV server (`test_dav.rs`), not the app. R2 is not proven.
- [x] Perf: a run with nothing to do at 20,000 songs in 2,000 album folders: 4,003 requests and
      0.83 s, against 4,004 requests and 0.73 s for the quick read, on a server on this machine.
      The listing sets the number: one PROPFIND a folder, one after the other
      (`webdav::list_files`), so a 20 ms link takes about 80 s for both. Listing several folders
      at once would speed up every read, not only this one.

How a Backup shares the destinations:

- Songs that sync on their own and a Backup take turns. A song that waits is let in after the file
  the Backup is on, once the Backup has had its 60 s; the songs let go every 60 s too. Each turn
  moves at least one file, so neither holds the other up for good.
- Every upload of the app, a Backup's or not, is given up once it has taken 60 s and a second more
  for every 16 KiB (`sync/patience.rs`), so a destination that hangs frees the locks.
- A database copy that cannot be written is tried again after an hour, then after twice as long
  each time, at most a day. **Back up now** tries at once.

What PR 4 can rely on:

- A song's place on the Backup is its place in the library folder. A rename that only changes case
  keeps the Backup's old case, so match paths with `sync::folded`.
- The ignore rules of a Remote Library do not apply: a Backup copies every song with a file here.
- Every database copy has `analysis.waveform` cleared, and no credentials. Its name is its UTC
  time.
- Removing a Backup in the app leaves `backup.json`, so the same device can pick it up again.

### PR 4: Restore from a Backup

- [x] Depends on: PR 3. Review: yes.
- [x] Files: new `backup/restore.rs` and `backup/restore/` (choose, place, settle), `lib.rs`, new
      `components/restore.tsx`, first-run screens, `fake-backend.ts`.
- [x] Change: restore one removed or replaced song, or the whole library onto a new or existing
      device. A whole restore saves the current database first and downloads the songs into a
      hidden folder of the library folder. At the next launch the songs take their places, and
      the database is swapped.
- [x] Result: a new computer gets its songs, playlists, private tags, cues and grids back.
- [x] Unit: a restored database always gets a new device id, so its log files never overwrite
      old ones. A backup from a newer layout is refused. An interrupted restore resumes
      (`backup/restore/tests.rs`: stopped at every request and at every step it reports). One that
      is given up, at any step or after a launch that was cut off at any move, leaves the library
      folder, the database and the log as they were.
- [x] Live: back up device A, restore to an empty data folder, and compare song, playlist, tag and
      cue counts. Both devices then edit the same Remote Library without losing an edit. Run as
      tests against the in-process WebDAV server, not the app. R2 is not proven.
- [x] Perf: 1,000 songs of 2 MB, release build, against a plain download of the same files one after
      the other, the median of five rounds. Over a link held to 125 MB/s with a 5 ms round trip:
      114 against 124 MB/s, 92% (91% to 98%). The link sets the speed; most of the difference is
      208 requests before the songs, one after the other, nearly all to list folders. With nothing
      but this machine in between it is 1,361 against 1,956 MB/s, 68% (59% to 133%), below the bar:
      the checks, the move and the record of each song take about 0.4 ms, which shows only above
      1 GB/s.

Where the songs of a whole restore are:

- Until the launch: `<library folder>/.manplay-restoring/<id>/`, on the library's own drive. The
  library folder is not changed, so a scan finds only the user's own edits, and **Stop** only
  removes that folder.
- At the launch, with the library database closed: a file in a song's way goes to
  `<library folder>/.manplay-replaced/<id>/`, and the song takes its place. Both are renames, so
  20,000 songs of which 10,000 replace a file take about 3 s on an SSD (measured). If one cannot be moved, or the database
  cannot be swapped, all are put back and the old library opens. `placing.json` says the folder
  may be half changed: the next launch goes on from there, and no scan reads it meanwhile.
- After the swap: what was replaced goes to the Trash as one folder. On a drive without a Trash it
  stays in `.manplay-replaced/`, which no scan reads. It is never deleted.
- A restore needs room for the songs it downloads while the old ones are still there, as before:
  the old ones were in the Trash of the same drive.

What a restored device is:

- It has a new device id and is in no shared library until the user rejoins. Then it replays what
  it missed, and its private edits are sent. What other members deleted meanwhile stays deleted.
- Destinations come back without their keys, as keys are in no Backup: one that needs a key says so.
  One that this device already had (same service, machine and folder) keeps its key.
- The Backup stays with the device that made it. The restored one backs up there only after
  **Back up this device here…**, unless it is the same installation.

### PR 5: library-wide settings

- [x] Depends on: PR 2. Review: no.
- [x] Files: new `libsync/settings.rs`, `ops.rs`, `apply.rs`, `snapshot.rs`, `history.rs`,
      `membership.rs` (`LIBRARY_FORMAT` 3), `lib.rs`, `sync_ignore.rs`, `shared-library.tsx`,
      `analysis-settings.tsx`.
- [x] Change: the five settings in the table above go through the log. The first device to update
      writes format 3 and its own values. Renaming the library rewrites `library.json` under the
      lock.
- [x] Result: change the key notation on one device and the other follows at its next sync.
      History shows who changed it. Analysis settings say "For everyone in <library>".
- [x] Unit: two devices edit the same setting and agree, leaving keeps the last values as local
      ones, joining adopts the library's values, and a value that does not parse is ignored.
- [ ] Live: two devices over WebDAV. Then run the last release against the format 3 library. It
      shows the update message and sends nothing. Record what its manual **Sync** does.
      Done: two devices on one shared folder (`FolderStore`, two databases). The last release
      (330ef31) against a format 3 library, over a folder and over a local WebDAV server, shows
      "set up by a newer version of manplay" and writes no library data, but its manual **Sync**
      still copies, updates and deletes (backed up first) song files. Not run: two devices over
      WebDAV or R2.
- [x] Perf: one sync with nothing to send. Fails if it makes more requests than on `main`.
      9 requests here and on `main`.

### PR 6: song files sync on their own

- [x] Depends on: PR 5. Review: no.
- [x] Files: new `sync/auto_files.rs`, `sync.rs`, `sync_scans.rs`, `lib.rs`, `jobs-provider.tsx`,
      `shared-library.tsx`, `sync-summary.tsx`, new `needs-you.tsx`.
- [x] Change: after a scan, the app applies each action that needs no choice: uploads, moves,
      edits made on one side, and merges with no field in dispute. It uses the checks that
      `sync_apply` uses today (the lock, `ensure_unchanged`, saved copies). Conflicts and files
      with no earlier sync to compare wait under **Needs you**. So do second copies, songs nobody
      has in their library, removals, and every upload when none of the songs synced before is on
      the destination any more.
- [x] Result: add a song on one device and it appears on the other with no press. The join screen
      says how many songs and how many GB will be uploaded before you join.
- [x] Unit: a table test of every `Kind` against "automatic" or "needs you", a file changed during
      the run is left alone, and Pause stops uploads.
- [ ] Live: two devices. Add, retag and move songs on both at once. Both libraries and the server
      end identical. Edit the audio of one song on both: it waits under Needs you.
      Done: two databases and two library folders of real WAV files against a local WebDAV
      server, through the functions the app's background workers call (`auto_files/tests.rs`).
      Not run: two computers, a real Tailscale share, R2 (unit tests only).
- [ ] Perf: time from adding a song to it being playable on the other device. Today it is never.
      Fails above 10 minutes on a local network.
      Measured: under 0.1 s of work for one song. The waits around it are the app's timers: 30 s for
      the library to settle, then up to 5 minutes until the other device's next sync. Not
      measured with two running apps.

### PR 7: removals reach every device

- [x] Depends on: PR 6. Review: yes.
- [x] Files: `libsync/files.rs`, new `libsync/removals.rs`, new `sync/trash.rs`, `sync.rs`,
      `webdav.rs`, `r2.rs`, `recycle.rs`, `lib.rs`, `recently-deleted.tsx`, new
      `held-removals.tsx`, `CLAUDE.md`.
- [x] Change: deleting a song in the app moves the remote copy to `.manplay/trash/`. Other devices
      move their copy to the system Trash at their next sync. Recently deleted gets **Restore for
      everyone**.
- [x] Result: one delete, gone everywhere, and back everywhere with one press for 30 days. If a
      device's Trash refuses the file, the file stays and a notice says why.
- [x] Unit: safety rules 4 to 7, 25 removals pass and 26 stop, and a song edited elsewhere after
      the removal. One function decides (`removals::decide`), tested with a table.
- [ ] Live: delete and restore across two devices. Rename the library folder of one device while
      the app runs: nothing is removed anywhere.
      Done: two and three databases and library folders of real WAV files against a local WebDAV
      server, through the functions the app's commands and background workers call
      (`sync/trash/tests.rs`), with a folder in place of the system Trash. Also there: the races
      (edited, restored or added again before a device hears of the removal, 40 days offline, two
      devices deleting one song, a stop between any two steps, a server that goes away).
      Not run: two computers, the real macOS Trash and Recycle Bin, a real Tailscale share.
- [ ] Perf: remove 25 songs. Record requests for each song on WebDAV and R2. Fails above 6.
      WebDAV: 5.4 a song (136 more than a sync with nothing to do), each song in a folder of its
      own. R2 has no move, so a song is a copy, a check and a delete: 5 requests in a unit test.
      Not run against a bucket.

What counts as "deleted in the app": moving songs to the Trash on the Files page, and moving one
copy of a song to the Trash on the Duplicates page when no other copy of that audio is left. Every
other way a song gets `present: false` has no `removed` mark and is asked about on each device: a
file missing for 7 days, **Remove now** for missing files, a file written over with other audio,
Undo of "Songs added", the extra copies the Duplicates page moves to the Trash together, and
every removal an older build wrote. A library reset, another library folder, leaving the library and
a destination that is empty or cannot be reached write nothing.

### PR 8: Remote Library and Backups pages

- [x] Depends on: PRs 1, 4 and 7. Review: yes.
- [x] Files: new `routes/remote.*.tsx`, `routes/backups.*.tsx` and their components. `sidebar-sync.tsx`,
      `sync.tsx`, `tutorial-script.ts`, the harness tour, `CLAUDE.md`, and the demo in
      `manplay-web/public/demo` (a separate commit in that repository, with the home page's links
      to the old addresses).
- [x] Deletes: `routes/export.*` but for the one that sends old links on (`export.$.tsx`),
      `destinations.tsx`, **Sync all**, and the **Shared library** section in Settings. Old
      `/export` links go to the matching new page.
- [x] Change: the pages shown in "What you see". The manual review stays in the Remote Library
      page's menu, as **Review before syncing…**.
- [x] Result: the word "Export" only appears under DJ gear. "Destination" is gone from the app,
      the backend's error texts included.
- [x] Unit: route redirects (`export-links.test.ts`), and a text check for "destination" and
      "files only" (`place-wording.test.ts`).
- [x] Live: harness tour before and after on mac, Windows, Linux and iPhone. Walk through adding
      a Backup, starting a library, joining one and leaving it. Finish the tutorial's "Back up"
      chapter.
      All on the harness's made-up backend. Not run: the real app, a real Tailscale share or R2
      bucket, an iPhone.
- [x] Perf: time to open the Remote Library page with the `large` scenario. Compare with
      `/export/1` before this PR. Fails above 110%.
      Median from the link to the review drawn, demo builds side by side: Chromium 58 ms against
      58 ms (99%, 250 rounds), WebKit 78 ms against 81 ms (96%, 40 rounds). Runs of 20 to 60
      rounds in Chromium went from 100% to 112%, so fewer rounds cannot tell. In a Chromium
      profile about a third of the work, there and back, is the browser recalculating styles, and
      the busiest scripts are the page header and the lists measuring themselves as they appear.
      Both pages share that code.

## Known limits

- Any member with write access can change or delete shared data. Trash and Backups limit the
  damage. Roles for members are out of scope.
- A removal also takes the song out of other members' private playlists.
- A Backup on an iPhone is out of scope, because the phone keeps no library folder.
- A Backup to a local disk or a network folder is out of scope. The `Service` type leaves room
  for it.
