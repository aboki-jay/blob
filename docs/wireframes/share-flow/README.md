# Share flow wireframes (Milestone 2, step 3)

Eight wireframes of sharing a comment, each drawn as Blob's drawer at its real size, 600 × 800. They are **wireframes, not the design**: they fix what is on each screen, in what order, at true sizes, so the maintainer can do the visual design in Figma. Nothing here is built in the extension yet.

Made 3 December 2026 from the rules in [MILESTONE-2.md](../../MILESTONE-2.md) ("2. Sharing a comment" and "Changing the name in the share panel") and a look at how other products do it (references below).

## The frames

Each frame is one plain web page: no script, every style written inline on its element, text as real text. Open the `.html` in a browser, or see the `.png` (rendered at twice the size, 1200 × 1600).

| # | File | Picture | What it shows |
| --- | --- | --- | --- |
| 1 | [1-conversation.html](1-conversation.html) | [png](png/1-conversation.png) | A conversation the person owns, before sharing. **Share** sits with Resolve and Show on page. |
| 2 | [2-share-panel.html](2-share-panel.html) | [png](png/2-share-panel.png) | The share panel: who you share as, what will be uploaded, the four expiry choices, one button that shares and copies the link. Shown with **7 days** chosen so the dated explanation is visible; the default is **Until I stop sharing**. |
| 3 | [3-share-failed.html](3-share-failed.html) | [png](png/3-share-failed.png) | Sharing did not go through: nothing was uploaded, **Try again**. |
| 4 | [4-shared.html](4-shared.html) | [png](png/4-shared.png) | Shared. The link with **Copied** shown in place, the expiry date, who can open it, how many replies from others, and **Stop sharing** kept quiet at the bottom-left. The conversation's label reads **Open · Shared**. |
| 5 | [5-stop-sharing.html](5-stop-sharing.html) | [png](png/5-stop-sharing.png) | The warning before stopping, with a separate note that other people's replies are deleted too. |
| 6 | [6-share-again.html](6-share-again.html) | [png](png/6-share-again.png) | After sharing ended (label **Open · No longer shared**): sharing again makes a new link, with an unticked box for including other people's earlier replies. |
| 7 | [7-sign-in-first.html](7-sign-in-first.html) | [png](png/7-sign-in-first.png) | A guest presses Share: sign in first, and nothing is uploaded until they then press Share. |
| 8 | [8-change-name.html](8-change-name.html) | [png](png/8-change-name.png) | The share panel after **Change name** is pressed: a field with Cancel and Save, and **Share** switched off until the name is saved. Also how the panel opens for someone who has never chosen a name. |

## Measurements used

Taken from `overlay/style.css`, so the frames match the real drawer.

| Part | Size |
| --- | --- |
| Drawer | 600 × 800, 12 px corners, 1 px border |
| Header | 44 px tall; the close button is 64 px wide |
| Rail, on the right | 64 px wide |
| Content area | 536 px wide, 16 px padding, 14 to 16 px between blocks |
| Share panel | A sheet across the full 600 px, rising from the bottom over a dimmed conversation; 16 px top corners; 20 px padding; 16 px between blocks |
| Buttons, fields, expiry choices | At least 44 px tall, 8 px corners |
| Text | 18 px semibold sheet title; 16 px semibold conversation heading; 14 px body and buttons; 13 px secondary; 12 px captions |

Colours are Blob's own tokens: text `#26272c`, secondary text `#676a79`, borders `#dedfe3` and `#e9eaec`, fills `#f9fafa` and `#f4f4f6`, primary `#623df5`, primary tint `#ece8fc`, error `#d92626`. The amber of the warning note (`#fff4e0` with `#6b4200` text) and the pale red behind an error (`#fdeeee`) are **not** existing tokens; they are placeholders for the design pass. Font: Inter. Icons are simple placeholders, not Blob's icon set, and the mascot and rail icons are plain shapes.

## What is decided, and where it is recorded

The wording is a first draft. These behaviours are decisions, in MILESTONE-2.md:

- Before anything is sent, the panel says what will be uploaded: the comments and replies, the page's address and title, and the description of the pinned element. Nothing else, and never a screenshot.
- **Link expires** has four choices: Until I stop sharing (the default), 7 days, 14 days, 30 days. For a timed link the panel shows the end date and says that expiry works like Stop sharing.
- **Stop sharing** deletes the server's copy, other people's replies included, and says so before it is done.
- Sharing again always makes a new link, and leaves other people's earlier replies out unless the box is ticked.
- **Change name**, not "Switch account" (3 December 2026). The name changes everywhere, not for one share. Share is off while the name field is open. A first share uses the same panel with the field already open.
- A guest who presses Share signs in first, returns to the conversation, and shares only on pressing Share.

Choices these wireframes make that are **not** yet decisions, and are the maintainer's to change in Figma:

- The share panel is a sheet inside the drawer, not a separate dialog.
- One press both shares and copies the link.
- Where Share sits among the conversation's buttons.

## Not drawn

- The moment of sending (the button reads "Sharing…" and cannot be pressed twice).
- A failed name save ("Couldn't save your name. Try again.").
- A very long name, and long page titles.
- The drawer at narrow widths (it shrinks to the window below 616 px wide) and in the dark theme.
- Sharing from the on-page comment card (450 px wide) rather than the drawer.
- Where the **Shared** label appears in Activity and History.

## References

From Mobbin; each is the nearest existing pattern for one part.

- Share panel: [Craft, publishing with a secret link](https://mobbin.com/flows/37ced04e-41cd-4f69-ad40-354c97a7939f?tab=screens); caution before a public link: [Salesforce](https://mobbin.com/screens/22cc7945-039e-4890-a111-56b648bd4127).
- Expiry as preset choices: [Frame.io](https://mobbin.com/flows/c537e383-521f-4785-8478-0ba54a3e6f74?tab=screens), without its calendar.
- Copied, shown in place: [ClickUp](https://mobbin.com/flows/c303a0dc-84b4-4368-85b4-372c235c0411?tab=screens). A share panel at about the comment card's width: [Voicenotes](https://mobbin.com/flows/a5f7d5ba-f162-43ab-849a-1ce273df2d95?tab=screens).
- Stop sharing: wording from [Proton Drive](https://mobbin.com/screens/0e684d51-d002-42eb-8149-2058cdadc7e8); a separate note for what cannot be undone from [Sketch](https://mobbin.com/screens/3defa20a-7686-457a-bab2-f5c575ff6b49); the quiet bottom-left placement from [Dropbox](https://mobbin.com/flows/8fee942f-3bba-4b19-949e-9011dfee633f?tab=screens).
- After it ends: [Pitch](https://mobbin.com/flows/f8c57219-f699-4f11-903c-36c055b4188c?tab=screens).

No reference was found for a failed upload, for sharing again with other people's replies, or for the name row; those come from the plan alone.

## Bringing them into Figma

For whoever imports these into the [Blob Figma file](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob):

- Put them on a **new page** (for example "Milestone 2 · Share flow wireframes"), one 600 × 800 frame per file, named as in the table, in order, left to right. Do not touch the Approved for Implementation page: these are not approved designs.
- Bring the `.html` in as editable layers, not as pictures: text stays text, and each flex row or column becomes auto layout. Use the `.png` only to compare the result.
- Where a colour or text size matches one of the file's existing variables or styles, use the variable. Leave the two placeholder colours named above as plain values and mark them for the maintainer.
- Replace the placeholder shapes (mascot, rail icons, the small line icons) with the file's own components where they exist.
- Change no wording and no layout while importing. Differences from these files are for the maintainer to make.

The maintainer also has these on a private Claude design canvas, where they were drawn; the files in this folder are the copy to work from.
