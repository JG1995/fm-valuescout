# FM27 BepInEx bridge

C# plugin that runs inside Football Manager 27 (Windows Steam) via BepInEx 6 IL2CPP. It owns memory layouts and dump files. The Tauri Rust backend talks to it through a LocalAppData file protocol ([ADR-0016](../.wiki/adr/0016-csharp-bepinex-fm26-bridge.md)).

This is early-alpha bridge and maintainer documentation. Start with the root [README](../README.md) for supported-environment, installer, backup, and public-reporting guidance. Do not share `dump.json`, bridge diagnostics, or the app database in a public issue: those files can contain local FM data.

## Bridge data directory (locked)

```text
%LOCALAPPDATA%\fm-valuescout\fm-bridge\
  ├── request.json      ← Tauri writes a dump or closed boost request (30s TTL)
  ├── status.json       ← plugin writes on load and bridge-work phases
  ├── dump.json         ← successful CA/PA candidate dump (replace-only-on-success)
  ├── diagnostics.txt   ← every scan attempt (including failures)
  └── force-scan        ← optional manual fallback (empty file; deleted after run)
```

Exact folder names: `fm-valuescout` / `fm-bridge`.

**Dump contract:** frozen schema v12 field list, complete position map, staff scoring attributes, null rules, and ingestibility checks — [DUMP_SCHEMA.md](./DUMP_SCHEMA.md). Rust validates shape via `validate_dump_json` (see `src-tauri/src/features/memory_read/dump_validation.rs`).

### Memory access (`Memory/`)

Safe in-process reads use `IMemoryReader` + `WindowsMemoryReader` (`ReadProcessMemory` / `VirtualQuery`). The only write seam is internal `IMemoryWriter`, which exposes byte and `u16` writes for the two fixed player actions and the fixed staff CA action. Candidate heap regions are committed, private, writable pages under a size cap. `ModuleLocator` records `game_plugin.dll` / `GameAssembly.dll` base/end. Unit tests use `Tests/Fakes/FakeMemoryReader` — no FM required.

### Layouts, identity extraction, and dump

- `Layouts/` — versioned pins keyed by FM major version (`27`), so every 27.x patch uses `Fm27Layout`. Other games fail closed and write diagnostics without touching a prior good `dump.json`.
- `Fm27Layout` ports FMSuperScout’s 26.3 field pins (author permission — see `.wiki/notes/superscout-permission.md`). FM 27.0 kept every one: on 2026-11-07, a live FM27 save matched the in-game player and staff data. The layout stays marked provisional.
- `Scanning/LayoutFitCheck` — decides whether the layout still fits a patch. After extraction, it checks the whole population before the dump is written: player objects with readable CA/PA, names and birth dates, CA ≤ PA, goalkeeping attributes against GK familiarity, personality values, height, staff CA ≤ PA, and complete staff attributes. A group with at least 100 samples below its threshold fails the scan, keeps the prior `dump.json`, and is named in the error and in the `layoutFit.*` lines of `diagnostics.txt`. Contracts and clubs are not checked: a misplaced contract pointer still reads plausible wages. Fields that trade places within a run of same-range values also pass.
- `Scanning/PersonScanner` — heap walk via bounded `TryReadBlock` regions (32 MiB blocks, local aligned-word inspection, in-buffer UID, cached vtable→class-offset), Il2Cpp dynamic class offset, UID/CA/PA sanity (`1..200`), UID dedupe. Full-dump requests always run the complete candidate scan. See [bridge scan performance](../.wiki/features/completed/bridge-scan-performance.md) for live budgets and phase diagnostics.
- `Extraction/` — dedicated readers for nested/indirect UTF-8 names, FM packed DOB, nationality, height, preferred foot (from foot attrs ÷5), complete raw position familiarity, gender and FM-generated appearance (one person block), attribute groups (visible/hidden ÷5; personality raw 1–20), contract/value/reputation (person→contract pointer; wages and market value in GBP as stored), and club/loan resolution (contract→team→club parent; squad walk for current club with deterministic multi-hit rules, matching FM27 squad entries by player block and counting a parent's listed B clubs as its reserve team; contract team type for each staff member; schedule date-votes for in-game date). Contiguous attribute, position, personality, and bounded string ranges are read with coverage-aware block reads into rented buffers and decoded locally; pointer-chain hops stay scalar and nullable. Empty names or impossible DOBs are skipped and counted in diagnostics. Age is computed from DOB against the resolved game date.
- Dump schema **v12** retains the schema-v11 player and staff payloads, including the fixed staff `Authority` and `Adaptability` keys required for role scoring, each staff member's contract `teamType` and `teamLevel`, and each player's `appearance`, and adds the hidden staff `Professionalism` that every staff role score uses. Attribute keys are stable PascalCase names (for example, `Acceleration`, `Authority`, and `Adaptability`); unread values are JSON `null`, never sentinel zero. `DumpWriter` streams compact schema-v12 JSON to a temp file and atomically replaces `dump.json` only on non-empty success. Other FM games and an undetectable `game_plugin.dll` version fail closed with no layout fallback. The exact field, null, and identity rules live in [DUMP_SCHEMA.md](./DUMP_SCHEMA.md). Staff role scores in existing snapshots stay unavailable until a new v12 scan.

### In-app request protocol

1. Build and install the plugin; launch FM27 and load a save.
2. In the Tauri app, click **Load Data** in the top bar.
3. Rust writes `request.json` (`protocolVersion`, `requestId`, `createdAtUtc`, `operation: "full-dump"`). The bridge runs this request as an unconditional full scan; unknown properties from older app versions are ignored.
4. The plugin polls at a fixed 250 ms interval, rejects requests older than **30 seconds**, runs the dump off the Unity main thread, and updates `status.json` (`idle` → `scanning` → `ready` / `failed`). Transient status does not carry scan-cap or truncation signals; historical cap metadata remains in persisted dumps.
5. The app waits for a terminal status matching the request id (default timeout 120s; unlimited reference save bridge dump measured ~26s on 2026-07-30). On success, Rust reads `dump.json` from disk, validates schema v11, and atomically ingests player, staff, manager, scope, date-basis, complete position data, and staff scoring attributes into SQLite for the active app save (`load_data` IPC). The dump body never crosses IPC. Schema-v7 files are rejected with an update-plugin/rescan message; existing persisted snapshots remain readable. Scan or ingest failure leaves the prior snapshot unchanged; failed status errors replace machine-local paths with generic failure text before publication; the UI shows a typed error or an ordinary Load Data summary with the player count. Snapshot Overview warns only when the retained current snapshot has persisted cap metadata.

The same protocol v1 file supports two closed player actions and one closed staff action after a successful **live** full dump:

- `boost-current-ability` requires the source dump request ID, player UID, expected CA and PA, and an increment from `1` through `20`. The bridge caps the target at live PA and `200`.
- `boost-dynamic-pa` requires the same source and expected CA/PA preconditions plus `potentialAbilityIncrement` from `1` through `6`. Live CA must equal its expectation and be at or within two points below live PA, which must be below `200`. The bridge writes PA first and then CA, both to the new PA, and verifies each. If CA fails, it restores PA only once CA is proven back at its original value; otherwise it reports an unverified rollback.
- `wonderkid-mentality` requires the same source and expected CA/PA preconditions plus a snapshot expectation for each known mentality field. A `null` field is neither read nor written; a known value above `10` is rechecked and left unchanged. The bridge generates independent inclusive `11..20` targets only for known values at `10` or below.
- `boost-staff-current-ability` requires the source dump request ID, staff UID, and expected CA and PA. The bridge always adds `10` internally and caps the target at live PA and `200`; the request cannot supply an increment or target.

A fourth action changes no memory itself:

- `move-squad-players` requires the source dump request ID, the managed club's UID, and 1 to 100 moves of `{ playerUid, targetLevel }`, where the level is `senior`, `reserve`, or `youth`. The bridge reads the club's own teams and squad lists. For a level with two teams it picks the one with more players. It then sends FM27's own `PersonChangePlayersClubSquad` action, the one the **Move to** menu sends, once for each player, on the game's main thread. Finally it confirms each move from the squad lists. `status.json` carries the outcome of each move in request order: `moved`, `already-there`, `not-found`, `not-in-club-teams`, `no-target-team`, or `not-confirmed`. FM does not check age, so the app must send only the moves it means. `squadMovesSupported` reports both the live player index and FM's interop types; the bridge finds those types by reflection, so it builds without the game's assemblies. A B club such as Real Madrid Castilla is a separate club, so moves into it are not supported. See `.wiki/notes/fm27-squad-move-action.md` in a local checkout for the action's format.
- `apply-staff-changes` requires the source dump request ID, the managed club's UID, and 1 to 100 changes of `{ staffUid, kind, jobType, targetLevel }`. `kind` is `sack`, `hire`, or `change`; a hire or change also needs FM's job type and a level of `senior`, `reserve`, or `youth`, and a sack takes neither. A sack sends FM27's own `PersonTerminateContract` action. A hire runs the in-game editor's **Move to my club**: the bridge registers a channel for the move's `SelectedJob`, binds it to a data slot, writes the job type and target team, and sends `EventFmxMoveToTeam`, so FM sets the contract and wage. A change does both. Every sack runs before any hire, because FM ignores a hire into a single-holder job someone still holds. The bridge confirms each change from the person's contract. `status.json` carries the outcome of each change in request order (`sacked`, `hired`, `changed`, `left-unemployed`, `not-found`, `not-at-club`, `no-target-team`, or `not-confirmed`) with the person's contract afterwards: club, division, job type, weekly wage, expiry, and team. FM checks neither the board's staff limits nor whether the job suits the person. `staffChangesSupported` reports the live player and staff indexes and FM's interop types. See `.wiki/notes/fm27-staff-actions.md` in a local checkout for the protocol.

One read changes nothing in FM:

- `read-staff-limits` requires the source dump request ID and the managed club's UID, and nothing else. For the club's first team and its reserve and youth teams (picked as for squad moves), the bridge opens the three staff-group properties FM's Staff overview reads from a `TeamReference`: `StgC` (coaching), `StgR` (recruitment), and `StgM` (medical). A Harmony prefix on `FM.UI.InteropDataHandler.OnChannelDataChanged` copies the values FM sends on those channels, because FM's UI drops data for channels it did not open; the prefix returns at once when no read is open. The bridge takes the last value once FM has sent nothing for 600 ms, then closes the channels. `status.json` carries each team's level, team type, and groups: the group, FM's name for it, its count, the board's limit, and a row per job with FM's job type, name, count, and limit. A team FM sent nothing for lists no groups; the read fails only when the first team has none. `staffLimitsSupported` reports the live player index and the interop types the read needs. See `.wiki/notes/fm27-board-staff-limits.md` in a local checkout for the data's format.
- `apply-training` requires the source dump request ID, the managed club's UID, and 1 to 250 changes of `{ playerUid, ipPosition, ipRole, oopRole, focus }` in FM27's own IDs. Each part is optional, but a change sets at least one: the in-possession role is FM's position mask (GK 1, DR 4, DL 8, DC 16, WBR 32, WBL 64, DM 128, MR 256, ML 512, MC 1024, AMR 2048, AML 4096, AMC 8192, ST 16384) with one `InPossessionRole` bit, the out-of-possession role is -31 through 7, and the focus is 5 through 32, or -1 to clear it. For each of the club's own players, the bridge sends the events FM27's Individual Training screen sends on the player's `PlayerTrainingReference` (`EventFmxPlayerTrainingPositionChanged`, `EventFmxPlayerOOPTrainingRoleChanged`, `EventFmxPlayerTrainingFocusChanged`), then reads the screen's three training properties back through the staff-limit read's channels. `status.json` carries the outcome of each change in request order (`applied`, `not-found`, `not-at-club`, or `not-confirmed`) with the training FM holds afterwards: position, role values, and FM's names for them. FM accepts any in-possession role at any position, so the app must send only pairs its catalog allows; it ignores an out-of-possession role or focus the player cannot have, which reads back as `not-confirmed`. `trainingSupported` reports the live player index and the interop types training needs. See `.wiki/notes/fm27-training-actions.md` in a local checkout for the events and IDs.
- `create-player-shortlist` requires the source dump request ID, the managed club's UID, a `shortlistName` of 1 to 60 characters, and 1 to 3,000 distinct `shortlistPlayerUids` of players at any club. The managed club leads the bridge to the human manager, whose shortlist it becomes. The bridge sends FM27's own `EventFmxCreateShortlist` and then the `PersonAddPlayersToShortlist` action, which names its list. FM gives a new list the kind of the shortlist screen it showed last, so the bridge reads the manager's shortlists with no screen context, which lists the staff shortlists, before and after the create: a name that appears there is a staff shortlist, which it deletes while FM reports it selected and empty (`EventFmxDeleteShortlistConfirmed`), and it adds no player. FM numbers a name it already has, and an add to a name it does not have goes to the default shortlist, so one player finds the new list's name (`name`, `name (2)`, up to `name (9)`) before the rest follow. The bridge then reads the selected player shortlist (`PersonList` on a `PersonSearchReference` of type 0). `status.json` carries `shortlistsSupported` and a `shortlist` with the outcome (`created`, `staff-shortlist`, `name-taken`, `not-confirmed`, or `no-players`), the list's name in FM, how many requested players the live scan lacks, how many FM holds on the list, and whether a list made by mistake is still in FM. It carries no player identity. See the FM27 shortlist actions note in the wiki.

The bridge retains separate player and staff candidate locations only in memory for the one successful live dump. A failed dump does not replace the previous live indexes; snapshot-retry candidates, restarts, source-request mismatches, changed UIDs, changed CA/PA, and failed boost operations all fail closed. `status.json` can contain optional `playerBoostsSupported`, `dynamicPaBoostsSupported`, `playerBoost`, `staffBoostsSupported`, and `staffBoost` fields with verified scalar results and rollback state; it never contains a UID, address, raw memory, or an arbitrary target supplied by the app. Player and staff actions are available on any FM27 patch once a live scan of the running game passes the layout fit check. Full-dump consumers remain protocol-v1 compatible because the action fields are optional.

### Staff CA write proof

On 2026-08-16, the exact FM 26.3.2 build completed the controlled staff-write proof on an accepted save. One staff CA changed from `59` to `69`; another changed from `83` to its PA cap of `85`. Both operation responses reported verified readback with no rollback, and a separate full bridge scan independently returned `69/112` and `85/85`. No names, UIDs, addresses, or save contents are retained in this record.

FM27 player and staff boosts rely on this FM 26.3.2 proof. They were enabled for build `27.0` on 2026-11-07 without repeating the controlled write proof on FM27. Since 2026-11-17 they follow the layout fit check instead of an exact build. Back up the save before the first boost on a new patch.

### Manual force-scan fallback

1. With FM27 running and a save loaded, create an empty file:
   `%LOCALAPPDATA%\fm-valuescout\fm-bridge\force-scan`
2. The plugin creates a unique `force-scan-*` request ID (reported in `status.json`), treats it as an unlimited request, then deletes the file. A later manual scan has a different source ID and replaces the prior live candidate index.
3. Inspect `dump.json` / `diagnostics.txt` and `status.json` (`scanning` → `ready` / `failed`).
4. Record player and staff counts, then spot-check representative player fields, staff identity/attributes/contracts, manager club metadata, scope, and date basis against FM. If wrong or empty, use diagnostics (class-offset histogram, sample UIDs, `sampleAttributes`, `sampleContracts`, `sampleClubs`, `multiClubSamples`, identity skip counts, `clubUnresolved`) to adjust `Fm27Layout`.

### Live schema-v6 baseline

One loaded FM 26.3.2 save completed an unlimited Windows **Load Data** run on 2026-08-08. The app showed its success banner. This is a reference run for semantic validation, not a performance target or a result for women's or combined databases.

| Check | Result |
| --- | --- |
| Player database scope | `men` |
| Date source and basis | `derived`; `next-fixture-consensus` |
| Scan cap and truncation | Unlimited (`null`); not truncated |
| Player records | 247,781 dump records and SQLite rows; no duplicate player UIDs |
| Staff records | 134,316 dump records and SQLite rows; no duplicate staff UIDs |
| Manager and club links | Manager metadata present; 237,023 player and 47,154 staff rows have a club value |
| Player/staff overlap | 0 in this run |
| Dump size | 491,761,405 bytes (491.8 MB) |
| App database after ingest | 7,107,915,776 bytes (7.11 GB) |
| Bridge scan | 38.365 s total; selected phases were 0.060 s region enumeration, 21.444 s candidate discovery, 10.458 s extraction, 2.492 s club indexing, and 3.183 s dump writing |
| Ready-to-committed snapshot interval | 55.7 s observed from bridge `ready` to the active snapshot commit; this is not the app-reported `ingestMs` value |

The documented row counts matched the dump declarations and the active app-save snapshot. The app database check used only aggregate counts and did not retain names, addresses, dump contents, or machine paths.

### Hardened scan validation

One unlimited Windows **Load Data** run on 2026-08-08 exercised the final scan-hardening DLL after an FM26 restart. The developer confirmed the visible result was correct. Its aggregate player and staff totals and dump size matched the schema-v6 baseline above; this is one supported-machine observation, not a performance target.

| Check | Result |
| --- | --- |
| Result contract | 247,781 players; 134,316 staff; manager metadata present; `men` scope with derived `next-fixture-consensus` date basis; unlimited, not truncated; no player/staff overlap; the same 491,761,405-byte dump size as the baseline |
| Read quality | 5,018,877,952 / 5,023,731,712 bytes readable (99.9034%); 4,853,760 unread bytes (0.0966%), below the fixed `>10%` failure threshold; no internal read-failure bytes |
| Source and retry | `live`; zero retries; no VA-clone snapshot was needed for this healthy attempt |
| Fixed resource bound | 8 workers with one 32 MiB buffer each (256 MiB maximum scan-buffer allocation) |
| Bridge phases | 0.065 s region enumeration, 6.422 s candidate discovery, 11.188 s extraction, 2.452 s club indexing, and 3.110 s dump writing; 23.618 s total |
| Process-memory I/O | 19,837,038 reads requesting 5,378,910,136 bytes (5.010 GiB) |

The prior-dump and snapshot-preservation paths remain covered by the deterministic bridge and Rust tests. This live run did not manufacture a low-memory or failed-scan condition merely to force a snapshot retry.

The developer also compared a representative player's fields and club link, a staff record's identity/attributes/contract and club, and the human manager with managed club against the PR 1 result. All matched; no names, UIDs, or field values were retained.

## Prerequisites (Windows host)

| Requirement | Notes |
| --- | --- |
| **.NET 6 SDK** | Feature band pinned in [`global.json`](./global.json). Install from [dotnet.microsoft.com](https://dotnet.microsoft.com/download/dotnet/6.0). |
| **Windows host** | Build and run the plugin on Windows for FM attach. Unit tests (`dotnet test`) can run on Linux/WSL with the SDK. |
| **Football Manager 27 (Steam)** | Memory reading targets Windows Steam FM27 only. |
| **BepInEx 6 IL2CPP** | Install into the FM27 game folder per [BepInEx docs](https://docs.bepinex.dev/). Use a known-compatible Unity IL2CPP build (bleeding-edge / `be` line). |

## Build

Plugin host APIs come from the **BepInEx NuGet** feed (`BepInEx.Unity.IL2CPP`). FM Il2CppInterop assemblies stay machine-local and are **not** needed for the status scaffold or the safe memory-reader unit tests.

```powershell
cd bridge
dotnet restore
dotnet build
dotnet test
```

Output DLL: `bin/Debug/net6.0/FmDataBridge.dll` (or `Release`).

### Optional local Interop paths

For later memory-scan commits that reference FM types, copy [`Directory.Build.props.example`](./Directory.Build.props.example) to `Directory.Build.user.props` and set `InteropDir` to your Steam `BepInEx/interop` folder. Keep that file untracked.

```powershell
Copy-Item Directory.Build.props.example Directory.Build.user.props
# Edit InteropDir (and optional BepInExCore) for your Steam install
```

## Manual install and first status check

1. Install BepInEx 6 IL2CPP into the FM27 Steam folder.
2. Launch FM once so BepInEx generates interop under `BepInEx/interop/` (needed for later scan work; status writer does not require those DLLs at build time).
3. Build this project (`dotnet build`).
4. Copy `FmDataBridge.dll` into `Football Manager 27/BepInEx/plugins/`.
5. Launch FM27. Check the BepInEx log for `FM Data Bridge ... loaded`.
6. Confirm `%LOCALAPPDATA%\fm-valuescout\fm-bridge\status.json` exists and looks like:

```json
{
  "protocolVersion": 1,
  "pluginVersion": "0.2.0",
  "state": "idle",
  "updatedAtUtc": "2026-07-28T15:00:00+00:00",
  "gamePluginModulePresent": true,
  "gameAssemblyModulePresent": true
}
```

`gamePluginModulePresent` / `gameAssemblyModulePresent` are cheap process-module checks (no memory scan).

## In-app install (Tauri)

The desktop app can install, update, or remove `FmDataBridge.dll` into the default Steam FM27 `BepInEx/plugins` folder from the **Bridge plugin install** section in Settings.

1. Ensure BepInEx 6 IL2CPP is already installed in the FM27 Steam folder (the app does **not** install BepInEx itself).
2. Click **Install plugin** (or **Update plugin** when a copy is already present).
3. Restart Football Manager 27 so BepInEx loads the new DLL.
4. Use **Remove plugin** to delete only `FmDataBridge.dll` — other plugins and BepInEx core are left untouched.

Path resolution matches `./scripts/dev bridge-install`: `FM_BRIDGE_PLUGINS`, then `FM_STEAM_ROOT/BepInEx/plugins`, then the default Windows Steam path.

### Permissions and antivirus

Writing a DLL into `Program Files (x86)\Steam\…` may require administrator approval or trigger Windows Defender / third-party antivirus prompts. The app surfaces permission failures as install errors; it does not request elevation in v1. If install fails, use `./scripts/dev bridge-install` from an elevated shell or add a Steam-folder exclusion in your AV product.

### Bundled DLL packaging

Linux CI and local gates use a **placeholder** `src-tauri/resources/FmDataBridge.dll` so Tauri can bundle a file without a Windows `dotnet build`. Do not overwrite that tracked file for a release.

On a Windows host, run:

```bash
./scripts/dev package-windows
```

The command restores and builds the bridge from the checked-out source, verifies its identity, bundles that generated DLL into one unsigned x64 NSIS installer, and writes the installer plus checksum under `.release/windows/<version>/`. It does not publish a release or change the tracked placeholder.

`./scripts/dev bridge-install` remains the developer path that builds from source and copies directly into the game folder for manual in-app plugin testing.

## Interop assemblies (not in git)

On first FM launch with BepInEx installed, BepInEx generates Il2CppInterop assemblies under the game tree (typically `BepInEx/interop/`). Those DLLs are **machine-local**. Do not vendor them, BepInEx core, or `fm.exe` assemblies in this repository.

## Tooling boundary

Linux `./scripts/dev check` does not require the .NET SDK and does not build this tree. Validate the bridge with:

```bash
./scripts/dev bridge-test
cd bridge && dotnet build
```

on a machine with the .NET 6 SDK (Windows for FM attach; Linux/WSL is enough for unit tests). CI runs the bridge unit suite on Windows; full FM attach testing remains manual on Windows.

### Install into FM (WSL → Steam)

From the repo root:

```bash
./scripts/dev bridge-install
```

Builds `FmDataBridge.dll` and copies it to `BepInEx/plugins`. Path resolution:

1. `FM_BRIDGE_PLUGINS` — explicit plugins directory
2. `FM_STEAM_ROOT/BepInEx/plugins` — if `FM_STEAM_ROOT` is set
3. Default WSL Steam path: `/mnt/c/Program Files (x86)/Steam/steamapps/common/Football Manager 27/BepInEx/plugins`

Example override:

```bash
export FM_STEAM_ROOT="/mnt/c/Program Files (x86)/Steam/steamapps/common/Football Manager 27"
./scripts/dev bridge-install
```

Then restart FM27 so BepInEx loads the new DLL.
