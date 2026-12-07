# The Character Codex

The Character Codex is a web prototype for documenting original characters (OCs). It gives writers, roleplayers, and worldbuilders a place to keep character profiles, lore, and relationships together.

## What you can do

- Create, edit, search, and filter character profiles with biographies, aliases, races, and key events.
- Add portraits and gallery images with captions.
- Link relationships to characters in your archive or enter a name manually for someone without a profile.
- Record alternate forms in the character editor’s **Transformations** tab, with a name and optional description for each form.
- Define reusable races, attributes, and attribute categories in **User-Creations**.
- Create timelines and worlds, assign characters to them, and filter or collapse groups on the Characters page.
- Switch between light and dark mode and export your archive. Signed-in users of the hosted version can restore a JSON backup from their profile.

## Run locally

Open `index.html` in a browser to use the prototype with browser-local storage.

The hosted version uses a Worker backed by a database and object storage. The Worker source and database migrations are included. To compile the Worker bundle, run `node worker/build.mjs` from the repository root. The bundle is written to `worker/generated.mjs`.
