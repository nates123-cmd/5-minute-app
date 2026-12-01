# Break: design

Read this before any visual change. It supersedes the "Citrine softened" look in
`break-redesign-spec.md` (cream, terracotta, Fraunces). That file is history now.

## References, and who owns what

Nate's moodboard slide (App-moodboard-v2, last slide, 2026-09-30): "wikitok;
vocabulary scroll; colors: black, white".

| Reference | Owns | What was taken |
|---|---|---|
| **WikiTok** (wikitok.io) | Structure, ground, content cards | The app opens straight into the feed, no menu in the way. Black ground. Wordmark top-left, text-only navigation top-right. Content cards: bold sans headline, left-aligned body, sitting low on the card, "Read more →" links. Photos go edge to edge. |
| **Vocabulary** (Monkey Taps, iOS) | The flashcard | One prompt, dead centre, heavy book serif. Under it, small sans definition. The `0/5` progress pill at the top. Quiet row of actions under the word. |
| **Nate** | Palette | Black and white. No hue anywhere. |

Vocabulary's own palette (cream, coral, teal) was **not** used: Nate's palette
note wins the ground, and WikiTok agrees with it.

**The motif that does real work:** Vocabulary's `0/5` pill is the Flow rail's
counter. It counts DOWN (`27 left`, 2026-10-05): cards owed when the sitting
opened minus cards actually graded (`flowCounts` minus `flowDone`). The pill
styling sits only on the step you are in; the number shows on every step that
owes something, and again under the prompt of the flashcard on screen. It is
data, never decoration.

**Flow order (2026-10-05):** Mixed is the default: one card at a time from
every phase that still has something, so the rail starts with `Mix` and each
step is a tab you can narrow to. In sequence (home menu, `Flow:`) is the old
drain-each-phase order.

## Register

Quiet and fast, like a feed you flick through at a bus stop, not a study app.
**If a change makes it feel more like homework (badges, streak flames, coloured
progress bars, encouragement copy), it is wrong.**

## Behaviour that belongs to the design

- **A sitting ends (2026-11-27).** The default open is Today's Five: five items, then a
  card that says "That's five." and offers Five more, Wander, Library. Nothing loads
  after it. The rail is five hairline ticks and `2 of 5`: where you are, never what
  you owe. No number of overdue or shelved cards appears anywhere in the app.
- **Every flashcard says where it came from.** One faint sans line under the prompt
  (`.due-prov`): source, then date, led by `New` or `Re-meet` when that applies. This
  is provenance, not a kind label; the ban on kind labels stands.
- **Doors are hairline rows**, the step's title in sans 600 on the left, its role
  (`ONWARD`, `DEEPER`, `SIDEWAYS`) as small caps chrome on the right. A door you did
  not take is dimmed, never struck through: it stays open on the trail.
- **Work it out** is a plain thread, not a chat app: no bubbles, no avatars. His turns are
  white sans 700, replies are muted body text, both left-aligned. The ending card may carry
  one offer block (small caps label, the question in sans 700, Chart it as the one white
  fill). What he learned is set in the serif because he wrote it; where he started is faint.
- **Home is a library.** One white fill (Today's five), Capture outlined, then
  hairline rows: shelves with a faint count, Journeys, Look-ups, Dives, Wander. A shelf
  count is how much you have saved, not how much is due.

- `boot()` opens **Today's Five**, not home. The older open-ended Flows (Mixed, In
  sequence: Cards, then Queue, Dive, Ground, Discover) are on the home `⋯` menu.
- Home is one tap away on the **Break** wordmark. Opening the app at `#home`
  lands on home instead (the test harness boots that way).

## Colour tokens

| Token | Value | Role |
|---|---|---|
| `--bg` | `#000000` | Ground everywhere |
| `--surface` | `#141414` | Tiles, inputs, grid cards |
| `--surface-2` | `#232323` | Second surface, skeletons |
| `--text` | `#FFFFFF` | Headlines, the word being learned |
| `--text-muted` | white 64% | Body copy, definitions |
| `--text-faint` | white 40% | Chrome: labels, hints, inactive nav |
| `--accent`, `--accent-3`, `--ink` | `#FFFFFF` | The one white fill (primary action) |
| `--accent-2` | `#BDBDBD` | Legacy accent slot, grey |
| `--accent-4` | `#8C8C8C` | Legacy accent slot, grey |
| `--ink-on` | `#000000` | Text on a white fill |
| `--yes-bg` / `--yes-fg` | white / black | Right answer, Easy |
| `--no-bg` / `--no-fg` | `#262626` / white 55% | Wrong answer, offline banner |
| `--border` / `--border-strong` | white 14% / 34% | Hairlines / outlines |

The accent names survive only so the old rules keep compiling. Never add a hue
back through them.

### Light mode: the exact inverse, by the sun

`html.light` redefines the same tokens inverted (white ground `#FFFFFF`, black
ink, black is the one fill, `--surface` `#F2F2F2`). Nothing else changes, so
every rule here holds in both. Theme lives in `localStorage.break_theme`:
`sun` (default) / `dark` / `light`, cycled from the home `⋯` menu.

Sun mode uses Ink's offline NOAA sunrise/sunset maths (`sunTimes`,
`resolveSun`). It asks for location once (`break_geo`) and falls back to
Brooklyn coordinates if refused. It re-applies at the next sun event and when
the app comes back to the foreground. A pre-paint script in `<head>` reads the
last answer (`break_sun_light`) so there is no flash.
**Never use a colour literal in CSS**; use a token, or light mode breaks.

## Type: two faces, two jobs

- **Source Serif 4** (600/700): *something you are learning or wrote yourself.*
  Flashcard prompts and answers' headwords, Ground (mantras, book one-pagers),
  Flow phase markers' `.due-done`.
- **Instrument Sans** (400–700): *everything else.* Content card headlines
  (700, WikiTok), body, the wordmark, counts, navigation, buttons.

If you are about to set chrome in the serif, or a flashcard in the sans, stop.

Scale: flashcard headword 38–52px (`.due-word`, prompts of 28 chars or fewer),
longer prompts 24–30px, content headlines 24–32px, body 16–17px, chrome
10.5–13px.

## Devices to reach for first

- Text-only nav: words that go white when active, grey when not, struck through
  when done. No pills, except the one counter pill.
- The single white fill: one primary per screen (Easy, Capture, the Flashcards
  pillar). Everything else is an outline or plain text.
- Hairline rows (`border-bottom: 1px solid var(--border)`) for lists of actions,
  not stacks of tiles.
- Edge-to-edge, square-cornered photos on content cards.
- Content cards bottom-anchored; flashcards and Flow markers centred.

## Banned

- Any hue: no terracotta, sage, red/green right-wrong, purple gradients.
- Bare system font stack; Inter / Roboto / Poppins as display.
- Fraunces (the old look's face).
- Bordered rounded cards as the default grouping; uniform radius on everything.
- A kind label on a flashcard (the counter already says what it is).
- Icons beside every label. Unicode ★/☆.
- Drop shadows (one exists, on the overflow menu, to lift it off black).

## Honesty rules that outrank the design

- The counter shows graded cards over cards owed **at open**. Never fake
  progress, never count a scroll-past as done.
- Flow phase markers say "Nothing else due." only in the sense the engine means
  it (the source ran dry or you skipped ahead). Do not reword them into stronger
  claims ("No cards left today") that a skip would make false.
- Wrong answers are dimmed and struck through, never hidden: the miss is data.

## Looking at it

Never ship a visual change you have not seen. The app needs a session and live
Supabase to reach the feed, so render a stubbed copy:

1. Generate a scratch `preview.html` at the repo root: `index.html` with a
   `<script>` injected right after `<head>` that (a) writes a fake session to
   `localStorage['sb-xsmnfcmtbpeaccnyinkr-auth-token']` (`expires_at: 4102444800`),
   (b) stubs `navigator.serviceWorker.register`, and (c) replaces `window.fetch`
   for `supabase.co` URLs: `/auth/v1/` returns a session object (else the app
   clears the fake token), `/rest/v1/flashcards` returns due rows, everything
   else `[]`. Non-Supabase URLs pass through so pictures load. See
   `tests/flow.spec.js` `stubFlow()` for row shapes.
   **Injecting with `document.write` from a loader page does not work** (the
   stub never runs); bake the stub into a static copy.
2. A scratch `phone.html` with a 390x844 `<iframe src="preview.html">`, scaled
   with CSS `transform` if the Chrome viewport is short.
3. `python3 -m http.server 5199 --bind 127.0.0.1`, open `phone.html`, drive the
   iframe with `contentWindow` calls (`feedToggleFlip(item)`, `flowSkipTo(4)`,
   set `#feed-track` `scrollTop` then dispatch `scroll`).
4. Delete both scratch files before committing.
