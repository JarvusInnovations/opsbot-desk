---
status: done
depends: [attachment-open]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 11
---

# Plan: Markdown in full, and no white flash

## Scope

The bot writes long Markdown documents that are read on a phone. Draw all of Markdown, in the sheet that shows a file and in messages. Also stop the white flash a dark device shows when the page starts.

Out: coloring code, footnotes, math, links between attachments, and pictures inside a document.

## Implements

- `specs/model.md`: Markdown; Thread, on a tap on an attachment.
- `specs/architecture.md`: Stores, on words that are never trusted; What is painted before the page.

## Approach

1. `client/src/lib/markdown.ts` reads text into a tree with `markdown-it`, HTML off. `client/src/components/Markdown.tsx` makes the elements. They replace the reader that knew only bold, code and links.
2. Blocks are read in one pass, and the words of a block when it is drawn. A file is drawn 40 blocks first, then in doubling steps that give way to the person.
3. The type and spacing are in `client/src/index.css`, on the design's tokens.
4. The flash: a `color-scheme` meta tag, the page color on `html`, and the dark color in the manifest.

## Validation

- [x] Every mark is a real element, in the sheet and in a message, at phone and desktop width.
- [x] A table or a code block wider than the screen scrolls by itself, and the page does not.
- [x] HTML is shown as typed wherever it stands, and no attribute of it is made.
- [x] Links other than `http`, `https` and `mailto` lead nowhere, in every case and encoding tried.
- [x] A picture in a document makes no request and no `img`.
- [x] Hostile text at a message's longest is read in under a second and never nests without limit.
- [x] A file of 1 MB opens, can be read while the rest follows, and closes.
- [x] `html` and `body` have the scheme's color, and a dark page is dark with no stylesheet at all. The last fails on the version before.
- [x] The repository's checks pass in CI.

## Notes

- **Messages got it too.** The old reader's reason was safety, and this one keeps that by making no HTML. Nothing in the specs asked for messages to stay plain.
- **Why `markdown-it`.** `react-markdown` with `remark-gfm` needed about 50 seconds for 1 MB and is the largest. `marked` is 19 kB smaller after gzip, but it ran out of stack on a long run of `>`, and it has no limit on the cells of a hostile table. `markdown-it` bounds both, has HTML off as a mode, and asks one function about every link. Version 15.3.0 or later is needed: earlier ones of 15 have known slow inputs.
- **Size**: the script went from 336 kB to 441 kB (107 to 150 kB with gzip), and the stylesheet from 24 to 29 kB.
- **What changed for a message**: several empty lines in a row are one gap, and a fence with no end runs to the end of the message, both as CommonMark says.
- **What caused the flash**: until its stylesheet arrived, the document did not say it could be dark, so the browser painted white. The installed app painted the manifest's light color before that. A walk through the app in the dark found no white frame after the start, in desktop Chrome. It was not watched on a phone.
- An installed app takes a new manifest when the browser next checks it, which can be a day, or when it is installed again.
