# Dump schema v12 (frozen)

Contract between the FM27 BepInEx bridge (`dump.json`) and Rust snapshot ingest. File protocol details: [README.md](./README.md). Architecture: [ADR-0016](../.wiki/adr/0016-csharp-bepinex-fm26-bridge.md).

**Schema version:** `12` (`BridgeProtocol.DumpSchemaVersion` / Rust `DUMP_SCHEMA_VERSION`). Schema v11 and older dumps are rejected with an instruction to update the bridge plugin and rescan.

## Document shape

The bridge streams one compact, camelCase JSON object. Whitespace is not significant.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `schemaVersion` | number | yes | Must be `12` |
| `generatedAtUtc` | string | yes | ISO-8601 UTC timestamp |
| `gameVersion`, `supportedGameVersion`, `bridgeVersion` | string | yes | Running build, layout key, and plugin version |
| `protocolVersion` | number | yes | File-protocol version `1` |
| `gameDate` | string \| null | no | In-game `yyyy-MM-dd` when known |
| `gameDateSource` | string | yes | `memory` \| `derived` \| `unknown` |
| `gameDateBasis` | string | yes | `next-fixture-consensus` \| `birth-cohort-and-system-date` \| `unknown` |
| `playerDatabaseScope` | string | yes | `men` \| `women` \| `both` |
| `scanTruncated` | boolean | yes | True only when the accepted-player cap caused an early stop |
| `maxAccepted` | number \| null | yes | Accepted-player cap; null when unlimited |
| `emptySave` | boolean | no | Explicit marker for an empty player and staff result |
| `playerCount`, `players` | number, array | yes | Count must equal array length |
| `staffCount`, `staff` | number, array | yes | Count must equal array length |
| `manager` | object \| null | yes | Human-manager metadata when resolved |

New scans always write `scanTruncated: false` and `maxAccepted: null`. Historical capped dumps may retain a positive cap and `scanTruncated: true` when discovery stopped early; these fields remain readable for compatibility.

## Ingestibility rules

Rust accepts only a schema-v12, protocol-v1 object with valid count, enum, and field types. Player UIDs and staff UIDs must each be unique and cannot overlap. A non-null manager must identify one emitted staff record. An empty result requires `emptySave: true`, zero players, zero staff, and `manager: null`.

The bridge never replaces a prior good dump with an empty player result. `emptySave` supports explicit tests and future handling only.

## File-protocol boosts

Dump schema v12 remains unchanged by the shared protocol-v1 request file, which also permits three optional closed operations after a successful live full dump:

| Operation | Required action fields | Bridge rule |
| --- | --- | --- |
| `boost-current-ability` | `sourceRequestId`, `playerUid`, expected CA/PA, `currentAbilityIncrement` | Increment `1..20`; bridge caps live CA at live PA and `200` |
| `boost-dynamic-pa` | `sourceRequestId`, `playerUid`, expected CA/PA, `potentialAbilityIncrement` | Increment `1..6`; expected and live CA `0..2` below PA, PA below `200`; writes PA then CA to the new PA |
| `wonderkid-mentality` | `sourceRequestId`, `playerUid`, expected CA/PA, nullable expected Ambition/Professionalism/Determination | At least one known field must be `1..10`; the bridge generates its `11..20` target itself |
| `boost-staff-current-ability` | `sourceRequestId`, `staffUid`, expected CA/PA | Bridge adds exactly `10` and caps live CA at live PA and `200`; no increment or target is accepted |

For Wonderkid Mentality, a `null` expected field means the source snapshot did not supply a writable value: the bridge neither reads nor changes that field. A known value above `10` is revalidated and remains unchanged.

`sourceRequestId` binds the action to the plugin's separate in-memory player or staff candidate index. The indexes are replaced only after a successful live dump and are absent after a snapshot-backed scan or plugin restart. Manual force scans receive a distinct source request ID each time. Requests never carry memory addresses, field selectors, or arbitrary target values.

`status.json` may add `playerBoostsSupported`, `dynamicPaBoostsSupported`, and `playerBoost`, plus `staffBoostsSupported` and `staffBoost`. `dynamicPaBoostsSupported` marks a plugin that accepts `boost-dynamic-pa`; its results also report the previous PA. Results report only verified CA/PA or mentality values plus rollback state. They contain no UID, address, raw bytes, or process path. `staffBoostsSupported` is true only while the bridge holds a live candidate index from a scan of the running FM27 game that passed the layout fit check. Existing full-dump readers can ignore these optional fields.

## Player object

All v5 player fields remain unchanged. Schema v12 carries the schema-v10 player fields, including the complete raw position-familiarity map, and the schema-v11 `appearance`:

| Field | Type | Null when |
| --- | --- | --- |
| `nationUid` | number \| null | Nation unread |
| `gender` | string | Never; `unknown` \| `male` \| `female` |
| `appearance` | array of 7 numbers \| null | FM did not generate the appearance, or its bytes are unreadable |
| `clubReputation` | number \| null | Selected-team club unread |
| `teamType` | number \| null | Selected team unread |
| `currentClubUid` | positive number \| null | Selected club object unread |
| `parentClubUid` | positive number \| null | Contract club object unread |

### Appearance

FM generates the appearance of newgens; real players have none. When FM generated the appearance, `appearance` holds the raw byte values in this order: ethnicity (`0`-`10`), skin tone, hair length, hair colour on the database scale (`0`-`18`), facial hair (`0`-`3`), hair registry version (`1`-`3`; FM 27.2 gives the players it generates `3`), and keeps grey hair (`1` when FM keeps the person's grey hair while he is young, otherwise `0`). Otherwise the value is `null`. Every player carries the key; staff records do not.

### Position familiarity

Every schema-v12 player contains exactly these keys, in layout order:

`GK`, `SW`, `DL`, `DC`, `DR`, `DM`, `ML`, `MC`, `MR`, `AML`, `AMC`, `AMR`, `ST`, `WBL`, `WBR`.

Each value is an integer from `0` through `20`, or JSON `null`:

- An integer is the byte read successfully from FM memory, including a successful zero.
- `null` means the byte was unreadable or outside the trusted FM range. The bridge never omits a key in schema v12.

Rust rejects missing or extra keys, booleans, strings, fractional values, and integers outside `0..=20` before snapshot mutation. Consumers apply their own explicit recorded (`>0`) or playable (`>=15`) rules; the dump itself does not filter positions. Live FM27 scans rate every position at least `1`, so `>0` marks all 15 positions; the Search Position filter uses `>=16`.

### Clubs, teams, and loans

A player's `currentClub`, `division`, `teamType`, `teamLevel`, and `clubReputation` come from the squad list that holds him; FM27 squad lists point at the player's object block. `teamLevel` maps FM's team type (`TeamLevelMap`): `0` is `senior`; reserves (`1`), B teams (`3`, `15`), under-23s (`9`), and under-21s (`10`) are `reserve`; every other type, such as under-20s (`18`), under-19s (`11`), and under-18s (`12`), is `youth`. A separate B club that its parent lists as a reserve club, such as Real Madrid Castilla, counts as the parent's reserve team: its players report the parent as `currentClub` with `teamLevel: "reserve"`, the B team's division, and `onLoan: false`. A player in two squads counts where he ranks highest within one club, and at the borrowing club across clubs. `onLoan` compares the current and parent club UIDs when both are known, and their names otherwise.

Existing nullable fields preserve JSON `null` for unread or out-of-range values, never a sentinel zero. Attribute maps remain PascalCase keys with number or null values. `loanListed` uses SuperScout status bit1, pending live confirmation.

## Staff object

Each staff record is snapshot-owned and has this shape:

| Field | Type | Null when |
| --- | --- | --- |
| `uid` | number | never |
| `name` | string \| null | Unread |
| `birthYear`, `birthDayOfYear`, `age` | number \| null | DOB or date unread |
| `nationalities` | string[] | never; may be empty |
| `nationUid` | number \| null | Nation unread |
| `gender` | string | Never; `unknown` \| `male` \| `female` |
| `ca`, `pa` | number | never |
| `attributes` | object | never; exactly the 25 keys below, each integer 1-20 or null |
| `jobId`, `weeklyWageGbp` | number \| null | Unread or absent |
| `contractExpiryYear`, `contractExpiryDayOfYear` | number \| null | Unread or absent |
| `club`, `division` | string \| null | Unresolved or unread |
| `clubUid` | positive number \| null | Contract club object unread |
| `teamType` | number \| null | Contract team unread; FM's raw team type of the team the contract names |
| `teamLevel` | string \| null | `senior` \| `reserve` \| `youth` from `teamType`; null when it is unread |

The fixed keys are `Attacking`, `Defending`, `Fitness`, `Possession`, `Technical`, `Tactical`, `SetPieces`, `Determination`, `ManManagement`, `Motivating`, `JudgingPlayerAbility`, `JudgingPlayerPotential`, `JudgingStaffAbility`, `Negotiating`, `TacticalKnowledge`, `Physiotherapy`, `SportsScience`, `Authority`, `Adaptability`, `Professionalism`, `DataAnalysis`, `WorkingWithYoungsters`, `GoalkeepingDistribution`, `GoalkeepingHandling`, and `GoalkeepingReflexes`.

`Authority` is the current FM name for the former Level of Discipline concept. The FM27 layout reads its scaled byte from `StaffAttrsOffset + 0x30`. `Adaptability` and `Professionalism` are raw 1–20 person personality bytes at `person + 0x70` and `person + 0x74`; staff extraction publishes them in the staff attribute map because staff scoring consumes them. Schema v12 adds `Professionalism`, which FM keeps hidden. Each of these values is `null` when the read fails or the decoded value is outside 1–20.

The dump contract defines no query, UI, per-attribute SQL-column, or search-index semantics.

## Manager object

When present, `manager` contains `uid`, non-empty `name`, nullable `club`, nullable positive `clubUid`, and nullable `clubReputation`. Its UID must match an emitted staff record. The object contains no raw address or process detail.

## Related files

| File | Writer | Purpose |
| --- | --- | --- |
| `request.json` | Tauri | Full-dump request or one closed player/staff boost |
| `status.json` | Bridge | Idle, scanning, ready, or failed; boost result signals (no transient cap or truncation signals) |
| `dump.json` | Bridge | This schema |
| `diagnostics.txt` | Bridge | Scan diagnostics, never ingested |

Golden v11 fixture: `src-tauri/src/features/memory_read/fixtures/golden_dump_v11.json`. The v10 and older fixtures remain only to prove stale-dump rejection. Existing snapshots remain readable, but a new schema-v11 scan is required for appearance.
