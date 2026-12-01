# 5-Minute Break — Project Context

## What it is
A PWA (Progressive Web App) that serves up short, enriching activities during breaks. Hosted on GitHub Pages. Single-file architecture: all HTML, CSS, and JS lives in `index.html`.

**Live URL:** https://nates123-cmd.github.io/5-minute-app/
**Local dev:** `python3 -m http.server 8080` → http://localhost:8080 (SW bypasses cache on localhost, just refresh after edits)

---

## File structure
```
index.html       — entire app (HTML + CSS + JS, ~2600+ lines)
suite-sync.js    — shared offline outbox + read snapshots (CANONICAL copy for the whole suite; vendored into other apps)
sw.js            — service worker (cache name: 5min-break-vN, bump on deploy)
manifest.json    — PWA manifest
dev-config.js    — GITIGNORED — sets Anthropic API key in localStorage for local dev
.gitignore       — ignores dev-config.js
```

---

## Tech stack
- **No build step** — plain HTML/CSS/JS, edit and refresh
- **Claude API** — `claude-sonnet-4-5`, direct browser fetch with `anthropic-dangerous-direct-browser-access: true`
- **Supabase** — REST API (no SDK), anon key auth, used for flashcards + quiz performance + mantras
- **Service worker** — cache-first for static assets, **API hosts (Anthropic + Supabase) bypass the worker entirely** so a dead network rejects with a TypeError (the signal the outbox keys on — never synthesise a 503 here again), bypass entirely on localhost. Only handles GET requests. Auto-updates on every page load (`updateViaCache: 'none'`, `reg.update()`, `controllerchange` → reload).

---

## Supabase config
```js
SB_URL = 'https://xsmnfcmtbpeaccnyinkr.supabase.co'
SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' // anon key, safe to commit
```

### Tables
| Table | Key columns |
|---|---|
| `flashcards` | id, front, back, source, interval, ease_factor, next_review, status ('new'\|'review'\|**'retired'** — retired is never due, never counted, never deleted; Tidy restores), created_at, context ('fun'), cluster_id (FK→clusters, nullable), last_missed_at, **ladder_level** (0–4), **ladder_streak**, **mastered_at** (high-water mark, never cleared), **variants** (jsonb pack — nullable with NO default), **variants_src** (fingerprint of front+back), **kind** ('vocab'\|'fact'\|'concept', null = unsorted = concept; sets the ladder ceiling, see Card kinds) |
| `review_log` | id, user_id, card_id (FK→flashcards, cascade), rating (0 miss, 1 hard, 2 easy, 3 cold), shown_rung, level_before, interval_before, ease_before, interval_after, surface ('review'\|'flow'\|'passage'), reviewed_at — one row per grade from every surface (`srsLogReview`, fire-and-forget). Nothing reads it yet; it is the history a fitted scheduler (FSRS) will need. Per-user RLS, insert + select only. |
| `deep_dives` | id, user_id, title, prompt, key_points (jsonb), summary, context, source, cluster_id (FK→clusters, nullable), created_at, last_reviewed_at, **status** ('active'\|'archived'), **archived_at**, **resurface_at** (date), **next_review** (date), **interval**, **ease_factor**, **last_bucket** ('miss'\|'hard'\|'easy'), **review_count**, **last_score** (0–1 key-point hit fraction) |
| `clusters` | id, user_id, name, context, created_at — lazy groupings of flashcards; created when active recall assembles a concept "from my cards" (`ddGenerateFromCards`). Per-user RLS. |
| `quiz_performance` | id, topic, difficulty (1–5), hit_rate, asked_questions (jsonb), updated_at |
| `listening_subscriptions` | id, name, feed_url, created_at |
| `listening_queue` | id, title, show_name, summary, source, subscription_id, duration_secs, spotify_url, listened, pub_date, recommended_by, created_at |
| `recommendations` | id, title, creator, year, media_type, summary, where_to_find (jsonb), raw_input, source_query, status (saved\|consumed\|skipped), created_at, consumed_at |
| `justwatch_cache` | cache_key (PK), payload (jsonb), fetched_at — RLS on, **no policies**: only the edge function's service role touches it (anon cannot read) |
| ~~`mantras`~~ | removed from app in Citrine redesign (table left untouched in Supabase, no longer queried) |

Recs helpers: `recsCreate/recsFetch/recsUpdate/recsDelete` (mirror `srs*`), offline via `localStorage['offline_recs_queue']`. `sbCount(query)` = count-only fetch (mirrors `srsGetDueCount`).

Helper: `sbFetch(path, options)` — wraps fetch to Supabase REST with auth headers.

---

## Key JS patterns

### `makeLoader(slug, promptFn, renderFn, fallbackData)`
Factory for Claude-powered activity cards. Handles exclusion lists (seen items), like/dislike context, swipe-to-dismiss, card footer (thumbs/bookmark/share), and error toasts.

```js
const loadFunFact = makeLoader(
  'fun-fact',
  (ex) => 'Give me a fun fact...' + ex + ' Return JSON: {fact, context}',
  (d) => '<div class="ai-single">...</div>',
  { fact: '...', context: '...' }  // shown if Claude fails
);
```

### `callClaude(userPrompt)`
Shared Claude fetch — system prompt forces JSON-only output. Throws on error (message surfaced via toast in makeLoader).

### `callClaudeQuiz(prompt)`
Quiz-specific Claude fetch — same pattern, used for quiz question generation and distractor generation.

### Offline — `suite-sync.js` (`sync`)
Every Supabase REST call (`sbFetch`, `srsGetDueCount`, `sbCount`) goes through `sync.fetch`. Offline, or while anything is already pending, writes queue in `localStorage['break_outbox']` and replay FIFO on `online` / visibility / boot / `sync.resume()` after OTP. Offline POSTs get a client uuid and replay as upserts (`resolution=merge-duplicates`); trailing PATCHes to one row merge; 4xx dead-letters (`sync.dead()`), 5xx retries with backoff, 401 pauses and reopens the OTP gate. Successful GETs are snapshotted in IndexedDB (`suite-sync:break`) and served back offline with pending PATCH/DELETE overlaid — `srsGetDue` re-filters `next_review` client-side so a card graded offline is not re-asked. Banner `#offline-banner` is driven by `renderSyncState`. Claude proxy calls are NOT routed through it. `syncOfflineQueue()` is a legacy alias for `sync.flush()`; the old `offline_card_queue` is migrated into the outbox once on boot. Unit tests: `cd tests && npm run unit`.

### `srsCreate(front, back, source)`
Saves flashcard to Supabase through `sbFetch`. When the outbox queued it, returns `{ offline: true, id }` (client-minted id) so callers keep the old contract.

### `sm2(card, rating)`
SM-2 spaced repetition: rating 0 = miss (interval→1), 1 = hard (interval×1.2, ease−0.15), 2 = easy (interval×ease, ease+0.1). A miss (review flow + AR write-back) also stamps `last_missed_at` for cluster ripeness. **Nothing calls `sm2` directly for a flashcard grade any more — go through `ladderApply` below.**

### Mastery ladder — `sm2` decides WHEN, the ladder decides HOW
Knowing a flashcard and knowing the thing are different, so a card climbs through five framings as you keep getting it right. Rungs: **0 Recognize** (front→back flip), **1 Reversed** (back→produce the front), **2 Reworded** (paraphrase or cloze), **3 Discriminate** (near-miss usages, one right), **4 Produce** (write or speak it, Claude grades). Rungs 0 and 1 cost nothing; 2 and up need a generated pack.

- **`ladderApply(card, rating, shown)`** — the single write-shape, used by BOTH the review screen and the scroll feed so they can't drift. Wraps `sm2`, applies the mastery multiplier (×1.3, clamped to `LADDER_MAX_INTERVAL=365` — the clamp lives here, NOT in `sm2`, so the SM-2 tests stay a clean canary), recomputes `next_review`, sets `mastered_at`, stamps `last_missed_at`.
- **`ladderNext`** — Easy → streak++, promote at 2 (`LADDER_PROMOTE_STREAK`); Hard → hold, streak 0; Miss → drop one rung (floor 0). **`shown < level` earns nothing** — an Easy at a framing easier than the card's rung buys no promotion, which is what makes the feed's cap honest.
- **`ladderRung(card, cap)`** — walks DOWN from the stored level to one the card can support right now (rung 4 needs a live session; 3 needs ≥3 options with exactly one correct; 2 needs a reworded prompt; 1 needs a `back`). Nothing errors offline — it degrades.
- **`ladderPack(card)` / `ladderFingerprint`** — the cache is **self-healing**: the pack stores the fingerprint of the `front+back` it was built from, so an edit by ANY route (edit modal, MCP, another device) invalidates it with no explicit call. `variants` must stay **nullable with no default** — a `'{}'` default makes the "is it cached" test true for every row.
- **`ladderEnsurePack(card)`** — one call generates all four rungs' content, lazily, the first time a card needs rung 2+. **Haiku first, Sonnet retried once** when the validator rejects the `discriminate` block (near-miss distractors are what the cheap model fumbles). Never throws — returns null and the caller degrades. Deduped through `ladderPending`. `ladderPrefetchNext()` warms exactly ONE card ahead. `ladderWarmQueue()` (on review load, online only) additionally warms every uncached rung-2+ card in today's queue **sequentially**, capped at `LADDER_WARM_MAX` = 20, so the packs are on the rows and in the read snapshot before you lose signal. Packs persist, so steady state is a handful of calls a day.
- **`ladderNormalizePack`** — the validator, and it does real work: rejects a reworded prompt that leaks the answer, a discriminate block without exactly one correct option, and a distractor equal to `back` (which would render two right answers).
- **UI** — `#srs-rung` is one quiet line (dots + rung name, sage "Mastered" at the top); the mode toggle is `Ladder | Flip | MC`, where Flip/MC are an **override** that pins rung 0 and earns nothing. `renderSrsProduce` reuses Active Recall's recogniser via `arUseRecTargets` — `arSetupSpeak()` reclaims the default targets on every AR session.
- **Scroll feed caps at rung 2** (`FEED_LADDER_CAP`) and **never calls `ladderEnsurePack`** — a model call mid-thumb is the wrong trade and would stall the scroll. An uncached card degrades to Reversed, which is free.

### Card kinds, ceilings, Cold, the daily cap, passages, Tidy (2026-11-09)
- **Kinds set the ceiling.** `KIND_CAP = { vocab: 2, fact: 1, concept: 4 }`; `ladderCap(card)`, `cardKind(card)` (null kind reads as concept). `ladderNext` promotes only below the cap, `ladderApply` treats reaching the cap as mastered (multiplier, climb cap lifted, `mastered_at`), `ladderRung` never asks above it, the rung line draws dots to the cap and names the kind. `kindGuess(card)` is the rule-based sort (source regexes, then shape); `kindSortUnsorted()` files every null-kind card in three bulk PATCHes, once a day on Flow open and on Tidy open; `srsCreate` stamps a kind at birth. The edit modal has a Word / Fact / Concept row as the override.
- **Cold = rating 3.** Fourth button on both rate rows. Schedules as an Easy, jumps to the ceiling, interval floored at `SRS_COLD_MIN_DAYS` (60). `sm2()` itself never sees a 3.
- **Daily cap.** `SRS_DAY_CAP` (50) grades a day across Review + Flow, one localStorage row `break_srs_day` (`srsBudgetLeft/Spend/Extend`, `srsDaySplit`). `srsGetDue()` fetches only the budget; the backlog stays due in the table, nothing is rescheduled (sm2 works from the stored interval, so lateness is free). "Do 50 more" (`data-srs-more`) on the Review done screen and the Flow Cards mark lifts it a round for the day.
- **Passage cards (Flow only).** Due word cards (`passageIsWord`: kind vocab, 1–2 words) are dealt `PASSAGE_WORDS` (5) at a time as one AI paragraph, `PASSAGE_MAX_PER_SITTING` (3) per Flow, written at open by `passagePlan` → `passageBuildAll` (the due-card source is the only dealer, so it reserves the ids first; a failed paragraph gives its words back to the single deal; the source awaits `passageBuilding` rather than running dry). Cached per day in `break_passages`. Items ride the `due-card` slug with `_passage: true`; front = `passageHtml` (`«word»` → `<mark>`), back = word rows (tap = missed) + Done (`data-passage-done`), which grades every card through `ladderApply` (miss → 0, else Easy at `min(level, 2)`), spends budget per card, logs per card, and ticks `flowDone.recall` by the word count. The Cards screen still deals words singly.
- **Tidy** (home ⋯ → Tidy cards, `#screen-tidy`, `tidyOpen`). Sorts kinds, shows counts, then "Propose what to retire" = one `callClaude` over the whole deck (`tidyPrompt`: rare/archaic words, look-up numbers, duplicates, uncheckable answers; at most a quarter) → checkbox rows with reasons → "Retire the ticked" PATCHes `status='retired'` in id chunks. Proposals cached per day (`break_tidy_proposals`); unticked cards are remembered (`break_tidy_kept`) and not re-proposed. Retired list with Restore at the bottom. Every due query carries `or=(status.is.null,status.neq.retired)`.

### Card context row (2026-11-11)
Once a flashcard's answer is showing, `cardCtxRow(card, withDeeper)` puts a quiet text row under the grades: **Use it in a sentence** (vocab only, i.e. `cardVocabWord(card)` finds a clean term on either side), **Go deeper** (Flow only, the sheet lives on the feed screen), **Ask Claude** (`claude.ai/new?q=` seeded with both sides), **Google it** (`define <word>` for vocab, else the front). Used by the Flow card back, the Flow discriminate verdict, and the Cards screen (`srsCtxHtml`, shown with the rate buttons). `cardSentences` makes ONE `FEED_MODEL` call for three sentences on the first tap, caches them per card id in `localStorage['break_sentences']` (last 200, invalidated if the word changes), and later taps cycle. Nothing in the row grades, reschedules or writes to Supabase. Passage cards and MC mode do not carry it. Tests: `tests/card-context.spec.js`.

### Deep Dives: archive, resurfacing, drill cadence
A dive is no longer a flat on-demand shelf — it carries a **miss / hard / easy status** that sets how often it comes back.

- **The grade is AI-driven.** `arGrade` already returned an overall `bucket` plus per-key-point `verdicts`; both now land on the row. `ddEffectiveBucket(aiBucket, hitFrac)` takes **whichever is harsher** — Claude's verdict, or the band its own hit-fraction falls in (<0.5 miss, <0.85 hard, else easy) — so a confident answer that skipped half the key points still grades as a miss. Mental mode has no AI read, so the self-rating is the grade.
- **`ddSchedule(dive, bucket)`** — SM-2-lite, stretched for concepts: miss → 1d (ease −0.20); hard → 3d, then ×1.2 (ease −0.15); easy → 7d, then ×ease (ease +0.10, cap 2.6). Writes `interval`, `ease_factor`, `next_review`, `last_bucket`. A dive with no `next_review` has never been drilled and counts as **due**.
- **Swipe a `.dd-item` left → archive** (`ddWireRow` / `ddArchive`), reversible via the **undo bar** (`showUndo`, 6s). Long-press still deletes. Archive ≠ delete.
- **Resurfacing** is the "bring it back into my vision" mechanism: archiving sets `resurface_at = today + DD_LEASH[last_bucket]` (miss 14d, hard 30d, easy 90d, never-drilled 45d). When the leash runs out the dive reappears **on its own** at the top of the shelf under "Back from the archive" and counts in the home pillar badge — no restore needed.
- **Re-drilling a resurfaced dive** (`ddApplyGrade`): graded miss/hard → auto-restored to active (you clearly need it); graded easy → stays archived with the leash **doubled** (cap 365d). Spaced retirement.
- Deep Dives screen has a `Shelf | Archived` segment (`ddView`); Shelf sections = Back from the archive → Due → Scheduled. Home badge = due + resurfaced ("to drill"), falling back to shelf size.

### Learning path: clusters, ripeness, state line, capture
- **Clusters** = lazy flashcard groupings. `ddGenerateFromCards` finds one coherent concept, creates a `clusters` row, tags member cards' `cluster_id`. Tuning constants (v1 locked): `CLUSTER_MIN_CARDS=8` (availability floor), `RIPE_DUE_QUORUM=0.4`, `MISS_WINDOW_DAYS=7`.
- **`clSnapshot()`** — one cheap pass (2 queries: all fun cards + clusters). Returns `{dueCount, clusters:[{id,name,total,due,dueFrac,available,ripe}]}`. A cluster is *available* at 8+ cards, *ripe* when ≥40% due OR any member missed within 7d.
- **`renderStateLine()`** — one declarative home line, computed fresh on every `screenchange==='home'`. Priority: ripe cluster (tap → `arStartFromCluster`) > cards due (tap → review) > nothing. "Due" language only, never "overdue"; ignorable, zero persistence.
- **Cluster picker** — Deep Dives "From my cards" tab (`ddRenderClusterPicker`): available clusters, ripe-first, tap to run active recall; plus "Assemble a new concept" (`dd-assemble-btn`).
- **Capture at seams** — `quizMissCapture(q,a)` (inline "Keep this?" once per miss, deterministic card, no API) and `proposeReadCandidates(mountEl, text, source)` (2-3 candidates at end of Stoic passage + history rabbit hole, one-tap keep, silent on error/3.2s timeout). Both dedupe via `cardExists(front)` and mint through `srsCreate`.

### `navigateToActivity(slug, skipLoad)`
Central routing — shows the right screen, triggers load function if not skipLoad.

### `showScreen(id)`
Shows `#screen-{id}`, hides all others. Dispatches `screenchange` CustomEvent (used for FAB visibility).

---

## Activity list

### Claude-powered cards (use `makeLoader`)
`fun-fact`, `introspection`, `new-word`, `new-term`, `finance-term`, `geography-fact`, `logical-fallacy`, `on-this-day`, `thought-experiment`, `etymology`, `health-insight`, `brain-teaser`, `cognitive-bias`, `stoic-reminder`

### Static/scripted
`breathe`, `mindfulness`, `reading`, `mental-math`, `stoic`, `journal`

### Quiz activities (separate system)
`history`, `geography`, `trivia`, `cooking`
- History & Geography: jService.io → Claude fallback
- Trivia: Open Trivia DB → Claude fallback
- Cooking: Claude only
- Adaptive difficulty 1–5, streak±3 shifts difficulty, rolling hit rate over last 20

### Special screens
`srs-review` — Spaced repetition flashcard review. Default mode is **Ladder** (presentation follows the card's `ladder_level`, see Mastery ladder above); Flip and MC are manual overrides that pin rung 0.
`anki-input` — Add Flashcard (3 modes: both sides / I have front / I have back, Claude generates missing side)
`recs` — Recs screen: horizontal tab strip (Listen, Books, Articles, Movies, TV, Music, Other; active tab in `localStorage['recs_active_tab']`). Listen tab = the existing Listen feature, logic unchanged (`#screen-listen` now nested as the Listen pane, no longer a routed `.screen`). Other tabs render from `recommendations` filtered by media_type. Long-press / right-click a row → action sheet (Mark consumed / Skip / Delete). Podcasts captured as recs land in the Other tab.
`rec-add` — Recommendation capture (reached from Add menu `data-add="rec"` and Recs `+ Add`). **Fire-and-forget** (like Listen Later): "Look it up" saves the raw entry immediately (`captureRec`), returns home with a toast, then `recEnrich` runs a two-pass Claude lookup in the background (pass 1 knowledge-only; pass 2 adds `web_search_20250305` only when pass 1 returns `needs_search`) and patches the row on a confident match. Ambiguous/no-match/error leaves the raw row — fix via the Recs action-sheet **Edit** modal (`openRecEditModal`). Dedicated fetch (NOT `callClaude`), model `claude-sonnet-4-5`. Media-type chip is an **authoritative** filter (movie↔tv the only allowed fuzziness; titles read literally, not expanded to famous superstrings). Region assumed **US** for streaming/links. Action sheet: Mark consumed / Edit / Skip / Delete.

**JustWatch (movie/TV source of truth):** `supabase/functions/justwatch/` is a Deno Edge Function proxying JustWatch's unofficial GraphQL (no CORS otherwise), trimming to a small US `where_to_find` (FLATRATE-first, rent/buy collapsed to one JustWatch link), cached 7d in `justwatch_cache` via service role. In `recEnrich`, movie/tv recs → `jwLookup()` supplies title/year/type/`where_to_find` (Claude summary as fallback); non-film/TV stays the Claude path. Function deployed with `--no-verify-jwt` (browser-CORS) but gates on the anon key in-code. Client calls `SB_URL + '/functions/v1/justwatch'` with the anon key. Redeploy: `supabase functions deploy justwatch --project-ref xsmnfcmtbpeaccnyinkr --no-verify-jwt`.
~~`mantra` / `mantra-manage`~~ — removed in Citrine redesign

---

## Today's Five, the shelf, journeys, the library (2026-11-27)
Nate: "the saved learning content is by far the strongest part ... the backlog felt bad."
The app had no way to end and opened on a countdown from 207, so it stopped being opened
(last grade 11/11). Four changes, one PR:

- **Today's Five** is the default sitting (`flowOrder()` = `five` | `mix` | `sequence`,
  cycled from home ⋯ "Sitting:"; a device that had picked an order before is moved to
  Five once via `break_five_migrated`). `fivePlan()` builds a fixed plan at open: two
  due cards, one **Re-meet** off the shelf, one journey step, one **new arrival** (a
  `status='new'` card under `FIVE_ARRIVAL_DAYS` old), then a `flow-mark` with
  `data.five` ("That's five." / Five more / Wander / Library). **Nothing restocks**
  (`flowTopUp` returns in Five) and the loading sentinel is removed once the ending
  card is mounted, so "done" is real. The rail is five ticks and `n of 5`: position,
  never a count of what is owed. `fiveSeen` keeps "Five more" from re-dealing today's
  cards. Needs a session; signed out, `flowFive()` is false and the old Flow runs.
- **The shelf** replaces "the backlog stays due behind the cap". `shelfSweep()` (once a
  day, on a Five open) stamps `flashcards.shelved_at` on every live card more than
  `SHELF_AFTER_DAYS` (7) overdue. The schedule is untouched, so clearing the stamp
  undoes it. Every due query carries `SHELF_OFF` (`&shelved_at=is.null`), `shelfGet(n)`
  deals Re-meets, and `ladderApply` clears the stamp on any grade. **Never show a
  number of shelved or overdue cards anywhere.** The Break MCP's `due=true` listing
  does not know about the shelf yet.
- **Provenance.** `cardProv(card)` is one quiet line under every flashcard prompt:
  where it came from and when ("Kindle lookup · Nov 27", "Re-meet · ...", "New · ...").
  `cardShelf(card)` files a card on a library shelf from its `source`. Kindle cards
  carry no book title today; the Beelink sync would have to send it.
- **Journeys** are channels whose lessons end on **doors** (see the `// ── Journeys`
  block). Onward = the next unit of the course plan, which is now a hidden spine (no
  "4 of 12" chip). Deeper and Sideways are written per step by one `FEED_MODEL` call
  in `jrnyEnsureDoors`, made while the sitting is planned and saved to
  `course_units.doors` only when whole. Taking one (`jrnyTakeDoor`) creates a side step:
  a `course_units` row with `parent_id` and a position past 1000, `picked_at` stamped,
  built in the background. `jrnyNextStep()` serves the picked step next time, else each
  started journey's frontier in turn; a suggested channel never opened stays out.
  Canonical courses get Onward only. "Keep going now" waits for the build and deals the
  step next; "Keep a flashcard from this step" deals the offer card. The **trail**
  (`#screen-trail`, Journeys → Trail) lists steps walked with passed doors still open.
  `chanTeach` stamps `taught_at`; a journey step never auto-deals an offer card.
- **Library home.** Home = Today's five (the one fill), Capture, shelves
  (`libRender`, one thin query, cached `LIB_TTL_MS`), Journeys / Look-ups / Dives, and
  **Wander**, which holds the whole previous home (Scroll, Courses, Crux, pillars,
  grid; `break_home_wander`). A shelf (`#screen-shelf`) is a list; "Go through what
  needs a look" runs only its due and shelved cards through the Cards screen
  (`srsQueueOverride`), so browsing never writes an early grade.
- **Games (2026-11-29).** One slot of the Five (the third) is a `game` card when a
  followed topic has a set in `GAME_SETS` (`when(chans)` gates it; no set, no slot, the
  sitting is as before). Questions come from fixed lists, never a model, with one
  deliberate exception: the `worked` set (see Work it out), whose right and wrong answers
  both come from a conversation Nate had, so the wrong ones are models he really held.
  Never add another model-written set. The first set
  is the US presidents: `GAME_PRESIDENTS` (Wikidata Q11696 with full term dates; add the
  next president by hand) and `GAME_PRES_EVENTS` (a dated event is matched to a
  president by date in `gamePresOn`, never by memory). `GAME_MAKERS` = `year`, `event`,
  `neighbour`, `order` (tap four in order; a drag would fight the feed's swipe).
  Cleveland and Trump are left out of `order` and are never the named man in
  `neighbour`. Misses weight the next deal (`break_game_pres`, device-local); a game
  never touches a flashcard's schedule. A new set = one `GAME_SETS` entry.
- **`journeySetlist1129()`** is a one-time, per-device data change Nate asked for (five
  journeys dropped, three added with fixed syllabi), keyed on `break_journeys_20261129`
  and on his having the journey "Japan's western front". Safe to delete once every
  device of his has opened the app; `tests/five-stub.js` switches it off unless
  `setlist: true`.
- **Deeplinks** are hashes (a hash never reaches the service worker): `#home`, `#five`,
  `#card=<flashcard id>` (leads the sitting with that card; if it is not due it is a
  `_peek`: answer shown, no grade row). Manifest shortcuts use them.
- Migration `supabase/migrations/20261127_shelf_and_journeys.sql` is **already applied**
  to prod (additive columns only).
- Tests: `tests/five.spec.js` + `tests/five-stub.js`. `tests/helper.js` pins the old
  defaults (mixed Flow, Wander open) for every older suite; a test opts into the new
  ones by setting `break_flow_order` / `break_home_wander` itself.

## Work it out (2026-11-30)
Nate wants more conversations like one he had about clouds: he built the model, the other
side checked it. See the `// ── Work it out` block in `index.html`.
- **Offer**: "Do you understand how ___ works?" with Chart it / Not yet, show me / A different
  one. It sits inside the Five's ending card (`[data-work-offer]`, so the ending is still the
  last card) and on the library row "Work it out" (`#screen-work`, `workOpenList`). Three
  topics a day from `workTopics()`: one model call, made behind a sitting and never awaited,
  cached in `localStorage.break_work_topics`. Phrased from something visible, never a
  syllabus heading.
- **Thread**: `workSend` posts to the Claude proxy with `workSystem()` = the topic +
  `WORK_RULES` (verdict word first, his correct parts in his words, one fix, one analogy,
  numbers with a comparison, a kicker, never a question). Replies come back as JSON
  `{verdict, reply, wrong}`; `wrong` is a mistaken belief he held that turn. Park files the
  question in Look-ups; Done closes.
- **`WORK_RULES` is section 9 of the clouds debrief**, its ten rules in priority order.
  Replies may use `**bold**` lead-ins (rule 10); `workMd` renders only that. The debrief is
  on the Beelink under `~/.claude/uploads/` ("Debrief the clouds conversation").
- **Clouds game set** (`GAME_CLOUDS`, set id `clouds`): the debrief's ten quiz questions word
  for word, dealt while the weather journey is followed, each once before repeats
  (`break_game_clouds`). Adds game type `say` (explain or predict to yourself, then check;
  never graded) beside `pick` and `order`.
- **`WEATHER_GUIDANCE`**: his eight takeaways and the analogies that landed, as standing
  guidance on the "How weather works" course (also written to the live row on 11/30).
- **Close** (`workClose`): one call writes "what you'd say you learned" in his phrasing, up
  to three cards, and the wrong models. Cards are **offered** (Keep / Edit / Skip); nothing
  is saved without a tap. Done after only reading writes nothing up and leaves the thread
  OPEN (not counted, can be charted later). A failed write-up also leaves it open, so Done
  can be tapped again; `closed_at` is stamped only after a write-up with something learned.
- **Saves** (`workSave`) run one at a time per thread and flip `saved` only once the insert
  lands. A started topic is dropped from the day's list so it cannot open a second thread.
  The offer's buttons act on the topic shown (`data-work-q`), not on the cache.
- `coAppendGuidance` caps his own steer at 2,000 characters ON TOP of whatever guidance a
  course started with (the weather journey's standing text is about 1,700).
- **Storage**: `card_threads` rows with `card_slug = 'work-out'`, plus `wrong_models`,
  `learned`, `closed_at` (columns ALREADY APPLIED to prod, additive).
- **Game slot**: `GAME_SETS` entry `worked` deals a closed thread as a question whose right
  answer is one of `learned` and whose wrong answers are his `wrong_models`. Needs both.
- **Look-up backfill** (`lulBackfill`): research used to fire once, from the Add screen, with
  errors swallowed, so a failed or off-app question stayed unanswered forever. Now up to two
  unanswered pending questions are researched behind a sitting, once a day per device. A
  question that fails twice (`break_lul_tries`) is left for "Look it up now" so it cannot
  block newer ones. Migration `supabase/migrations/20261130_work_it_out.sql`.
- Never reuse the Crux prompt here. Tests: `tests/work.spec.js` (stub option `claude: true`).

## Boot
`boot()` opens **Today's Five** straight away (a Flow in `five` order), not home. Home is the **Break** wordmark in the feed's top-left; opening at `#home` lands on home (the Playwright helper `boot(page)` defaults to `/#home`; pass `'/'` to test the real boot).

## Home screen layout
**Superseded 2026-11-27 by the library home above.** Everything listed below still
exists with the same ids, inside `#home-wander`, except Flow (now the "Today's five"
fill at the top) and Capture (outlined, second).
- **Header**: "Break" wordmark + date; timer icon
- **Capture button** (full-width, `--ink`) → opens the **Add menu** modal: Add Card / Recommendation / Look Up Later / Listen Later
- **Flow button** (outlined, accent border, directly below Capture) → `openFlow()`. Same feed engine as Scroll in `feedMode = 'flow'`: drains `due-card` (Cards) → **Channels** (`chan-unit`/`chan-recall` drained from `chanBuffer`, max `FLOW_CHAN_MAX`=6, phase has `slugs` not `slug`; match with `flowPhaseHas`) → `due-lul` (Queue) → `due-dive` (max `FLOW_DIVE_MAX`=2 per sitting; capped phases slice each batch to what's left of the cap) → `ground` (Ink mantras/insights + `reflections` tagged `book-review`, 3 per sitting, 14-day rest in `localStorage.flow_ground_seen`) → hands over to the ordinary scroll. No caps on the due phases. `flowTopUp()` replaces the every-6th due cadence; `feedTake()` returns nothing until Discover; `flow-mark` cards separate phases that served something; the rail (`flowRenderRail`) follows the on-screen card's `data-flow-phase`, and the step you are in shows an `n / N` counter (`flowDone` graded this sitting over `flowCounts` owed at open; `feedRetireDue` ticks it). `FLOW_ONLY` slugs never enter `feedEligible()`. Sub-line follows the Queue/Flashcards pillar numbers via a MutationObserver.
- **Scroll button** (outlined, below Flow) → `openFeed()`, the vertical card feed (see below)
- **Pillars row**: 3 equal columns — Review (`--accent`), Queue (`--accent-2`), Recs (`--accent-4`). Recs number = `listening_queue` unlistened + `recommendations` saved, via `updateRecsBadge()` (`updateListenBadge()` now just delegates to it; no home element of its own). Tapping Recs → `recs` screen.
- **Filter pills** (Reflect / Informational / Activity / Random)
- **Activity grid**: 2-column card grid
- Quiz cards use `data-quiz` attribute (not `data-activity`) — guard: `if (!card.dataset.activity) return`

---

## Learning feed: go deeper + channels (`break-feed-spec.md`)

**Go deeper (phase 1).** Every content card has a "Go deeper ↑" link (front) and
a "Go deeper" action (back); due flashcards and queue answers have it too.
`deeperOpen(item)` raises `#deeper` over the feed: one JSON call for
`{more, questions[3]}`, then `deeperAsk` per question (prose, Sonnet, grounded in
the card). Threads persist in `card_threads` (`deeperSave`: insert with a client
uuid, then PATCH) and an existing row for the same `card_key` is reused with no
model call. `DEEPER_SLUGS_SKIP` lists cards where going deeper would spoil an
answer. Actions: Make a flashcard (preview, never auto-saved), Save as deep dive,
Start a channel on this.

**Channels (phase 2).** Table `channels` (one per followed topic, `course_id` →
`courses`, `weight`, `status` following|muted). `channelStartFromTopic(topic,
brief, from)` = `coPlan` → `coCommitPlan` → channel row → background build.
Entry points: Add menu "Topic to follow", home ⋯ → Channels (`#screen-channels`:
follow, mute, unfollow, your unfollowed courses, model suggestions cached 7 days
in `localStorage.chan_suggest`), the go-deeper sheet, and "Follow this?" cards
for flashcard clusters with 3+ cards.
- Feed cards: `chan-unit` (guess first via the unit's `hook`, then the teach;
  marks the unit `taught`, `next_review` tomorrow, counts toward `new_per_day`),
  `chan-recall` (a due unit: why-prompt, key points, Miss/Hard/Easy through
  `cuSchedule`), `card-offer` (the unit's candidate `cards`, Keep/Edit/Skip,
  nothing saved without Keep, max one per `CHAN_OFFER_EVERY`=10), `chan-offer`.
- **Only BUILT units are served.** `chanTopUp` builds up to `CHAN_BUILD_MAX`
  units in the background and serves them on a later sweep. A sweep that adds
  nothing backs off (`CHAN_QUIET_MS`), or it re-queries on every scroll.
- Composer: `chanTake` is called at the top of `feedTake` (Discover / Scroll
  only, never inside a Flow's due phases) and wins `chanShare()` of slots: 0.7,
  dropping to 0.6 / 0.5 when the last 20 channel cards were mostly skipped
  (`localStorage.chan_log`). Channel weights move per card: skip (under 2s,
  untouched) ×0.9, engage ×1.15, go deeper ×1.3, "More from this channel" ×1.5.
- `COURSE_CANON` treats a bare "all the presidents" as the US list (Wikidata).
**Phase 3: guess first + interests.**
- `CARD_QUIZ` turns bundled cards (bias, fallacy, new-word, etymology) into a
  three-way "which one is this?" `QUIZ_SHARE` (0.5) of the time, decided at
  mount in `feedItemNode` (`feedQuizFor`). Distractors come from the same list;
  AI-made variants (not in the list) never quiz. A miss offers "Keep as a
  flashcard" (one tap, `srsCreate`); nothing is saved otherwise. No model calls.
- `interestBump(topic, amt)` keeps `localStorage.interest_topics` (title →
  decayed score, half-life 14 days, top 60): go deeper +1, a question +2,
  dwell >9s +0.5, guess answered +0.5, thumbs ±1. `interestPromptCtx()` adds the
  top 6 to `feedGenerateViaClaude`'s prompt ("a third of the time, something
  related").
- `deeperMaybeOfferFollow` queues a "Follow this?" (`chan-offer`) after a sheet
  closes with 2+ questions on a non-channel card; "Not now" is remembered as
  `topic:<name>` in `chan_follow_dismissed`.
- Tests: `tests/phase3.spec.js`.
- Tests: `tests/deeper.spec.js`, `tests/channels.spec.js` (the `reach()` helper
  scrolls the feed forward, since only `FEED_AHEAD` cards are mounted).

## Scroll feed (`#screen-feed`)

A vertical, snap-scrolling feed of activity cards — the grid is for when you know
what you want, the feed is for when you don't. Entered from the home **Scroll**
button (`openFeed()`), left via the back arrow. No end, no counter.

### The two refactors it needed
- **`CARD_SPECS`** — `makeLoader(slug, prompt, render, fallbackData)` now files
  `{slug, prompt, render, fallbackData}` into `CARD_SPECS[slug]` as a side effect.
  The feed needs those three pieces without makeLoader's DOM coupling (it renders
  into feed items, not `#<slug>-content`). 25 activities register this way;
  `stoic` predates makeLoader and registers its spec by hand in the feed section.
- **`cardKey(data)`** — the "what is this card about" lookup, extracted out of
  makeLoader so both paths share it. `feedKey(slug, data)` wraps it to give
  stoic passages a stable identity (`cardKey` has no `passage` case).

### How it stays ahead of a thumb
| Mechanism | Where |
|---|---|
| **Batch fetch** — one Claude call returns `FEED_BATCH` (3) cards, not one | `feedGenerate()` appends "Return a JSON ARRAY of N…" to the spec's own prompt |
| **Read-ahead** — keep `FEED_AHEAD` (3) cards mounted past the active one | `feedFill()` |
| **Warm start** — the unmounted buffer persists and refills on the home screen | `feedPersist()` / `feedRestore()` / `feedPrewarm()` (4s after landing on home) |
| **DOM windowing** — only `FEED_WINDOW` (10) items stay mounted | `feedTrim()` |
| **Implicit ranking** — dwell time reweights which activity comes next | `feedScoreExit()`; `<2s` → ×0.88, `>9s` → ×1.18; thumbs → ×1.5 / ×0.6 |
| **Forced variety** — no activity repeat within `FEED_LOOKBACK` (4) cards | `feedPickSlug()` at generation, `feedTake()` at mount |

Weights live in `localStorage['feed_weights']`, clamped to 0.25–4 so no activity
can die out or take over. Buffer in `localStorage['feed_buffer']`, filter in
`localStorage['feed_bucket']`.

### Landmines
- **Active card comes from `scrollTop`, not an IntersectionObserver**
  (`feedOnScroll()`). Every item is exactly one track-height tall (`--feed-h`,
  set in JS), so it's one division — and an observer needs the tab to be
  rendering, which silently breaks headless/background verification.
- **`scroll-snap-type: y mandatory` re-anchors to its snapped element.** Two
  consequences: (1) on a cold open the sentinel is the snap target, so inserting
  cards above it scrolls *to the sentinel* — `feedFill()` forces `scrollTop = 0`
  on the first fill; (2) `feedTrim()` must re-pin to `active.offsetTop`, never
  subtract the removed height by hand (that lands a full card off).
- **`openFeed()` is synchronous, not `requestAnimationFrame`** — rAF never fires
  in a backgrounded tab and the feed would open empty.
- **The rail keeps `class="card-actions"`** so the existing global `[data-thumb]`
  handler still finds it (it calls `thumb.closest('.card-actions')` and would
  throw on null). `.feed-rail` resets that class's row styling.
- **Batches arrive three-of-a-kind.** `feedTake()` returns `null` rather than
  mounting a third in a row while another batch is in flight; `feedFill()` breaks
  on null and refills when that batch lands. Observed max run is 2.
- There is **no `reflection` bucket** in DURATION_ACTIVITIES (removed with the
  mantra/stoic screens). Feed filters are All / Learn / Do / Quick →
  `random` / `informational` / `activity` / `1min`. "All" deliberately means
  *every* `CARD_SPECS` key, not `DURATION_ACTIVITIES.random`, because a few
  activities (stoic, psychology) have specs but sit in no bucket.

### Card sources — not every card costs a model call

`CARD_SOURCES[slug]` is a function returning finished card objects shaped for
that slug's `spec.render()`, or `null` to fall through to Claude. Three tiers:

| Tier | What | Slugs |
|---|---|---|
| 1. Bundled data | Canonical finite sets, in-repo. Instant, free, works offline and signed out. | `cognitive-bias`, `logical-fallacy`, `thought-experiment`, `etymology`, `new-word`, `stoic` |
| 2. Free keyless API | Real data that changes. CORS-open, no key. | `on-this-day` (Wikimedia On This Day), `fun-fact` (Wikipedia "Did you know") |
| 3. Claude | Genuinely generative, no source of truth. | everything else |

### Source-only activities (`sourceOnly: true`)

Four activities are served **entirely** from public APIs and have **no Claude
prompt at all** — Artwork, Country, From the Literature, Palette.

| Activity | Source | Notes |
|---|---|---|
| `artwork` | Art Institute of Chicago + The Met | Public-domain works **only** (`is_public_domain` / `isPublicDomain`), so images are safe to display. Picks a museum at random, falls back to the other. |
| `country` | Wikidata SPARQL | One query cached per session. Density is derived client-side — the kind of thing a structured source makes trivial and a model gets subtly wrong. |
| `study` | PubMed E-utilities | Shows the **citation, not a summary**. Turning a title into "one evidence-based tip" is exactly where a model overstates a single study, so the card stops at the paper and links out. |
| `palette` | thecolorapi | Random seed each call, so this pool never exhausts. |

`sourceOnly` means `feedGenerate` **never** falls through to the model for
these — a model asked for "a recent study" or "an artwork" invents a plausible
one. If the API is down the card is skipped, not faked. They also carry no
`fallbackData`, so the feed's fallback push is guarded on it existing.

All four share one standalone-screen loader, `loadSourceCard(slug)`, dispatched
from a single generic branch in `navigateToActivity` — no per-slug wiring.

**PubMed landmine:** search the phrase quoted and scoped, i.e.
`"resistance training"[Title/Abstract]`. Unquoted, PubMed treats the words
separately and returns junk — during testing "resistance training" returned a
paper on the freeze-thaw resistance of mortar. NCBI also rate-limits to ~3
requests/sec without an API key; the source returns `null` on failure and the
card is skipped.

`wikiFeatured()` fetches `api.wikimedia.org/feed/v1/wikipedia/en/featured/Y/M/D`
once per day. It returns **six** sections — `tfa`, `dyk`, `image`, `news`,
`mostread`, `onthisday` — so more card types can come off the same cached call.
Only `dyk` is wired up: `tfa` would suit `history` and `image` (which has a real
photo + description) would suit `beautiful-place`, but **both are bespoke
loaders that never registered a `CARD_SPEC`, so the feed cannot serve them.**
Registering those two as specs is the cheapest next win.

**Why bundled beats a model for tier 1:** named biases, fallacies, thought
experiments and etymologies are *lists*. Asking a model for one makes it
recite from memory and occasionally invent an entry. A real list is more
accurate and ~1000x faster.

- `pickUnseen(slug, pool, n, keyOf)` draws from a bundled set, preferring
  entries the exclusion list hasn't recorded, reshuffling the whole pool once
  exhausted rather than returning nothing.
- **Sources are pulled ONE card at a time, not `FEED_BATCH`.** Batching exists
  to amortise a model round trip; bundled data has none, and pulling three at
  once makes the mount-time interleave land three of a kind.
- `FEED_INSTANT_TARGET` (0.4) is the share of cards the feed tries to serve
  from instant sources. It's a taste dial: higher = cheaper/faster but only 7
  activities have sources, so the feed narrows.
- `on-this-day` caches the day's Wikimedia payload in `onThisDayCache`.
  Without it every batch refetched the same list.

**Landmines around the source layer:**
- **Don't key `preferInstant` on `feedBuffer.length === 0`.** Sources yield one
  card at a time, so the buffer sits at zero most of the time and that
  condition latches on permanently — the model then never runs and the feed
  serves only the 7 sourced activities forever. It's keyed on
  `feedMounted.length === 0` (true cold start) plus the share target.
- **Wikipedia DYK is curated for interest, not tone.** A live pull served
  "Police investigating rapist ..." as a Fun Fact. `GRIM_TERMS` filters it —
  coarse, will miss things. Deliberately *not* applied to `on-this-day`, where
  historical weight is the point.
- **Daily API pools are small** (~9 DYK items/day). `unseenOnly()` returns
  `null` once they're spent so `feedGenerate` falls through to Claude instead
  of recycling the same nine facts. Bundled sets use `pickUnseen`, which
  reshuffles instead — they're big enough that it rarely bites.
- DYK entries carry no `pages`/summary of their own (unlike onthisday events);
  the article link is only in the `html` field. `wikiSummary()` pulls the
  linked article's extract for the card's context line, cached per title.
- Sources are consulted by **the feed only**. The single-activity screens
  still go through `makeLoader` → Claude, unchanged. Promoting sources into
  `makeLoader` so those screens get them too is a clean follow-up.
- Because tier-1 cards need neither network nor session, `feedEligible()`
  narrows to sourced slugs when `hasSession()` is false — **the feed works
  signed out and offline**, on bundled content only.

### Models

`CLAUDE_MODEL` (`claude-sonnet-4-6`) is the default for quality-sensitive,
once-per-user-action calls. `FEED_MODEL` (`claude-haiku-4-5`) is used only by
`feedGenerateViaClaude` — the feed is where token spend actually lives, and
Haiku is ~3x cheaper and faster. `callClaude(prompt, {model})` takes the
override; everything that omits it gets `CLAUDE_MODEL`.

> **Unverified:** the deployed `claude` edge function is not in this repo. It's
> assumed to forward the request body's `model` field through. If it pins or
> allowlists the model server-side, the Haiku swap silently does nothing (or
> 400s) and you'll see it in the proxy response, not in this code.

### Rail actions (right side, per card)
▲/▼ (global handler + weight nudge) · ☆ Remember It (`generateRememberCard` →
`openRememberPreview`) · ↷ Look up later (`lulCreate` + `updateLulBadge`) ·
↑ Share. The activity name at the top of each card opens that full activity screen.
Glyphs are geometric, not emoji — the pre-existing `.card-actions` footer uses
emoji, the feed rail deliberately does not.

---

## DURATION_ACTIVITIES buckets
Activities are bucketed by duration (`1min`, `5min`, `10min`, `random`). `anki-input` and quiz activities are NOT in any bucket — only accessible by tapping their home card directly.

## INFORMATIONAL_SCREENS
Array of slugs that get "Google it", "Ask Claude", "Remember It" buttons injected automatically.

---

## Design: black and white (see `DESIGN.md`, read it before any visual change)
WikiTok owns the frame and content cards, Vocabulary owns the flashcard, palette is
black and white only. Tokens keep their old names (`--accent*` are now white/grey)
so old rules compile; `--yes-*` / `--no-*` replace the red/green right-wrong pairs.
Two faces: **Source Serif 4** = something you are learning or wrote yourself;
**Instrument Sans** = everything else. `break-redesign-spec.md` (Citrine) is history.
**Light mode** = `html.light`, the same tokens inverted. `localStorage.break_theme` is
`sun` (default, flips at local sunrise/sunset via `resolveSun`), `dark` or `light`,
cycled from the home `⋯` menu. No colour literals in CSS, tokens only.

---

## Offline support
- Card creation queued to `localStorage['offline_card_queue']` when offline
- Syncs automatically on `window online` event
- Quiz + Mantra sessions show toast and return to home if offline

---

## Deploy workflow
1. Edit `index.html` (and `sw.js`/`manifest.json` if needed)
2. Bump `CACHE_NAME` version in `sw.js` whenever deploying
3. `git add . && git commit -m "..." && git push`
4. GitHub Pages deploys within ~1 minute

---

## Pending / known issues
- `dev-config.js` must be recreated manually if the project is cloned fresh (contains the Anthropic API key — gitignored)
- Mantra offline add not supported (v1 decision)
