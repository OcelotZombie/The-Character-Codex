# The Character Codex

The Character Codex is a web prototype for documenting original characters (OCs). It gives writers, roleplayers, and worldbuilders a place to keep character profiles, lore, and relationships together.

## What you can do

- Create, edit, search, and filter character profiles with biographies, aliases, races, and key events.
- Add portraits and gallery images with captions, and reorder gallery photos after the portrait.
- Link relationships to characters in your archive or enter a name manually for someone without a profile.
- Record alternate forms in the character editor’s **Transformations** tab by entering them manually or selecting a reusable transformation.
- Manage races, timelines/worlds, attributes, and reusable transformations in separate **User-Creations** tabs. Manage categories inside **Attributes**, and edit, delete, or hide descriptions for reusable transformations in **Transformations**.
- Create timelines and worlds, assign characters to them, and filter or collapse groups on the Characters page.
- Switch between light and dark mode and export your archive. Signed-in users of the hosted version can restore a JSON backup from their profile.

## Run locally

Open `index.html` in a browser or visit the GitHub Pages demo. Both save the archive in the current browser.

The hosted version uses a Worker backed by a database and object storage. The Worker source and database migrations are included. To compile the Worker bundle, run `node worker/build.mjs` from the repository root. The bundle is written to `worker/generated.mjs`.
