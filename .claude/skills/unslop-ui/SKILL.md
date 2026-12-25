---
name: unslop-ui
description: Find and fix the ten details that make an interface look AI-generated - coloured left borders, filler text, stacked modals, cute copy, decorative stats, badges on everything, layout shift, "View" buttons on rows, unstudied layouts and messy loading states. Use when building or restyling any screen, when asked to unslop, declutter, simplify or polish the UI, or as a last check before shipping UI changes.
---

# Unslop the UI

Ten checks, after "How to unslop your UI, part 1" by gokhan (@gkurttech):
https://x.com/gkurttech/status/2136014514784989589. The original is a video. These are the rules as
others wrote them down, reworded, with what applying them to this app taught.

## How to run it

1. **Read `CLAUDE.md` first.** Choices recorded there as Alex's win over any rule below. If a rule
   argues with one, leave it and say so.
2. **Look before editing.** Screenshot every screen the change could touch, at 390px and about 1200px,
   with realistic data: long names, empty lists, many rows, a failed state. Never use real bookings.
3. **Go rule by rule** and list what you find as `file:line`, the rule, and the fix. A rule with
   nothing to fix is a result too; don't invent work for it.
4. **Fix, then screenshot the same screens again** and compare. Look for anything that lost its
   meaning, not only for what looks cleaner.
5. **Ask before removing a whole feature, panel or number someone may rely on.** Wording, boxes and
   duplicates can just go.
6. Run `npm test` and `npm run build`, and update `CLAUDE.md` where it describes what changed.

## The ten rules

### Cut what does no work

1. **No coloured stripe down the left of a card or row.** Use spacing, or put the colour on something
   that already carries the meaning, like the icon. If the colour is a key to something else on the
   screen (a map, a chart), use a small swatch that matches its legend.
   *Fine:* plain dividers, table borders, a calendar's own blocks.
2. **Delete text that repeats what's next to it.** Helper lines under a clear label, a name shown
   twice, "Settlement" under "You paid Bo back", "you can change this later".
   *Keep* what prevents a mistake: what can't be undone, who will see it, units, formats, the key to
   a symbol, and a gesture nothing on screen hints at.
3. **One modal at a time.** A modal never opens another on top. Swap what's inside it with a way
   back, or do the side task inline. Confirm a delete on the button itself.
4. **Plain names.** Call a thing what it is: "Files", "Friend requests", "Name". No slogans, jokes,
   personality or exclamation marks in labels and headings.
5. **Critique the screen, then delete more.** For each block ask what someone would no longer know if
   it were gone. Greetings, decorative stats, a number that already shows right below, and empty
   stats ("no goal set") go. *Keep* numbers people came to read.
6. **Badges are for exceptions.** Normal states are plain text. Only what needs doing or has gone
   wrong gets a filled box. If most rows have a badge, none of them do.

### Fix how it behaves

7. **Nothing moves under the finger.** Reserve the line for a message that comes and goes, keep the
   main button where it was when a field opens or an error appears, and give images a size.
8. **The whole row is the target.** No "View" or "Open" button whose only job is to open its row. Use
   a real link or button, or handle Enter and Space, with a hover and a visible focus. Controls
   inside a row keep their own clicks and keys. *Fine:* a button that does something else (Accept,
   Mark paid).
9. **Study real apps before laying out a common flow.** Look at how two or three good ones do it and
   take the structure, not the look: related fields grouped, the main action pinned at the bottom of
   a long form.
10. **One skeleton.** One loading component, shaped like the content on its way and about its height.
    No "Loading…" lines, no spinner per panel, and never the empty message ("No trips yet") before
    the data has arrived.

## In this app

- `.state` is an ordinary status or role, as words. `.pill.tag` is the "To book" tag, the only one a
  booking gets (`StatusMark`). `.chip` with `bad` or `warn` is a sync that needs a look.
- `Meta` in `components/ui.tsx` puts small facts side by side with space between, never "·".
- `Skeleton` in `components/ui.tsx` is the only loading state for lists.
- `.row-actions.save` pins Save to the bottom of a form in a sheet; put the form's error inside it as
  `.err`.
- `.sw.v-*` is the map's swatch, for a list that matches the map.
- One `Sheet` holds everything modal, through the `View` union in `TripApp.tsx`.

## Report

Say what changed under each rule, which rules needed nothing, what was left because `CLAUDE.md` says
so, and anything you'd remove but want a decision on.
