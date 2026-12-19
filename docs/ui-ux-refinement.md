# Workspace UI refinement

The workspace keeps its existing navigation, note list, reader and optional
details panel. The favicon and Import dropdown from PR #87 are unchanged.

## Layout and keyboard controls

- Drag the navigation and note list separators to resize them. Navigation is
  bounded to 180–320px; the note list is bounded to 240–480px. Desktop layouts
  reserve at least 280px for the reader and reduce panel widths as needed.
- Focus a separator and use Left/Right to move it 8px, Shift+Left/Right for
  32px steps, or Home/End for its current minimum/maximum.
- Widths and existing panel visibility preferences survive reloads. Focus Mode
  preserves them. Mobile retains the drawer and single-pane navigation.
- Ctrl/Cmd+K reveals and focuses global search, including from Focus Mode or
  an editor. Search still requires Enter or the submit button.
- Up/Down moves focus between note rows; Enter/Space opens the focused note.
  Focus movement alone does not fetch note details.
- Alt+Shift+N creates a note when focus is outside text inputs. Existing draft
  and discard protections still apply. The header plus button exposes the same
  action, tooltip and accessible label.

## Reading and search

The existing sans-serif UI font is used throughout, with 30–32px note titles,
16px Markdown body text and 14px monospace code/editor text. The reader stays
centered and shares Markdown rendering with the editor preview. Tables and code
blocks scroll within their containers; long links and titles wrap.

Note rows show up to two title lines, one preview line, a date and collection.
The selected row keeps a visible background and border without moving its text.
Edit is the primary reader action. Favorite, Focus Mode and panel controls retain
accessible icon buttons; Delete remains in the overflow menu. Semantic indexing
appears beside the note metadata as Indexed, Indexing pending or Indexing failed.

Search explicitly covers all notes. Results show the submitted query and a return
action for the previous navigation view. Loading, error and empty states remain
available; the pass also corrects an existing conditional that suppressed the
empty message outside Favorites.

Desktop restores only the current account's last opened note ID. Explicit
`?note=ID` or `#note=ID` navigation takes precedence. Mobile starts in browsing
unless a note URL was supplied. Storage failure remains nonfatal, and a deleted
last note is forgotten. No note content is stored by this preference.

## Screenshots

Captured with mocked workspace data at 1440×940 and 390×844. These show the merged
baseline and the refined reader in both themes.

| View           | Before                                                          | After                                                         |
| -------------- | --------------------------------------------------------------- | ------------------------------------------------------------- |
| Desktop, light | [Before](screenshots/ui-ux-refinement/before-desktop-light.png) | [After](screenshots/ui-ux-refinement/after-desktop-light.png) |
| Desktop, dark  | [Before](screenshots/ui-ux-refinement/before-desktop-dark.png)  | [After](screenshots/ui-ux-refinement/after-desktop-dark.png)  |
| Mobile, light  | [Before](screenshots/ui-ux-refinement/before-mobile-light.png)  | [After](screenshots/ui-ux-refinement/after-mobile-light.png)  |
| Mobile, dark   | [Before](screenshots/ui-ux-refinement/before-mobile-dark.png)   | [After](screenshots/ui-ux-refinement/after-mobile-dark.png)   |

Reproduce the workspace captures with:

```sh
DEVMIND_WORKSPACE_SCREENSHOTS=/tmp/devmind-workspace pnpm --dir client test workspace.spec.ts --grep captures
```

## Scope and limitations

Backend contracts, pagination, request scope, authentication and semantic ranking
are unchanged. Resizing is a desktop interaction; mobile keeps its responsive
layout. Share remains the existing disabled placeholder. Browser tests cover the
interactive behavior and Chromium rendering; native scrollbar appearance can vary
by operating system. No new packages, fonts or architectural migration are needed.
