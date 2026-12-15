"use strict";

const app = document.querySelector("#app");
const status = document.querySelector("#status");
const newUserPreview = document.documentElement.dataset.preview === "new-user";
const storageKey = "character-codex-v1";
const starterCharacterIds = new Set(["lyra", "rowan", "nyx", "maren", "imani", "sable"]);
const starterAttributeId = "echo";
const initial = {
  characters: [],
  races: [],
  worlds: [],
  forms: [],
  categories: [{ id: "powers", name: "Powers" }, { id: "equipment", name: "Equipment" }],
  attributes: []
};

let toastTimer;
let toastCleanupTimer;
let state = structuredClone(initial);
let profileData = { name: "", bio: "", avatar: "" };
try {
  const stored = newUserPreview ? null : JSON.parse(localStorage.getItem(storageKey));
  const saved = stored?.archive ?? stored;
  if (stored?.archive && stored.profile) profileData = stored.profile;
  if (saved?.characters && saved.categories && saved.attributes) {
    const hasStarterData = saved.characters.some(c => starterCharacterIds.has(c.id) || c.attributes.includes(starterAttributeId)) ||
      saved.attributes.some(a => a.id === starterAttributeId);
    state = saved;
    if (hasStarterData) {
      state = {
        ...saved,
        characters: saved.characters.filter(c => !starterCharacterIds.has(c.id)).map(c => ({
          ...c, attributes: c.attributes.filter(id => id !== starterAttributeId)
        })),
        attributes: saved.attributes.filter(a => a.id !== starterAttributeId)
      };
    }
    if (!Array.isArray(state.races)) {
      const names = new Set(state.characters.flatMap(characterRaces));
      state = { ...state, races: [...names].map(name => ({ name })) };
    }
    if (state !== saved) localStorage.setItem(storageKey, JSON.stringify({ archive: state, profile: profileData }));
  }
} catch {
  report("Saved data could not be read. An empty archive is available.");
}
const browserArchive = state;
const localArchive = location.protocol === "file:" || location.hostname.endsWith(".github.io");
let cloudStatus = newUserPreview ? "preview" : localArchive ? "local" : "loading";
let revision = 0;
let saving = false;
let filters = { query: "", race: "", world: "", sort: "recent" };
const collapsedWorlds = new Set();

function report(message) {
  clearTimeout(toastTimer);
  clearTimeout(toastCleanupTimer);
  status.classList.remove("fading");
  status.textContent = message;
  if (!message) return;

  toastTimer = setTimeout(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      status.textContent = "";
      return;
    }
    status.classList.add("fading");
    toastCleanupTimer = setTimeout(() => {
      status.textContent = "";
      status.classList.remove("fading");
    }, 250);
  }, 5000);
}
async function save(next, nextProfile = profileData) {
  if (saving) {
    report("A save is already in progress.");
    return false;
  }
  saving = true;
  try {
    if (cloudStatus === "ready") {
      const response = await fetch("/api/account", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, archive: next, profile: nextProfile })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Cloud save failed.");
      ({ revision, archive: state, profile: profileData } = result);
    } else if (cloudStatus === "local" || newUserPreview) {
      if (!newUserPreview) {
        try {
          localStorage.setItem(storageKey, JSON.stringify({ archive: next, profile: nextProfile }));
        } catch (error) {
          if (error.name === "QuotaExceededError") throw new Error("This archive is too large to save in this browser.");
          throw error;
        }
      }
      state = next;
      profileData = nextProfile;
    } else {
      throw new Error("Connect to your account before saving.");
    }
    updateAccountLink();
    return true;
  } catch (error) {
    report(error.message || "Changes could not be saved.");
    return false;
  } finally {
    saving = false;
  }
}
function updateAccountLink() {
  const name = profileData.name || (cloudStatus === "ready" ? "My account" : cloudStatus === "local" || newUserPreview ? "Guest workspace" : "Account");
  const label = document.querySelector("#workspace-name");
  label.textContent = name;
  label.title = name;
  document.querySelector("#workspace-initial").textContent = Array.from(name)[0].toLocaleUpperCase();

  const avatar = document.querySelector("#workspace-avatar");
  if (profileData.avatar === avatar.getAttribute("src")) return;
  avatar.hidden = true;
  if (profileData.avatar) avatar.src = profileData.avatar;
  else avatar.removeAttribute("src");
}

async function loadAccount() {
  if (cloudStatus === "local" || newUserPreview) return;
  try {
    const response = await fetch("/api/account");
    if (response.status === 401) {
      cloudStatus = "signed-out";
    } else {
      if (!response.ok) throw new Error("Could not load your account.");
      const account = await response.json();
      revision = account.revision;
      state = account.archive || structuredClone(initial);
      profileData = account.profile || profileData;
      cloudStatus = "ready";
    }
  } catch {
    cloudStatus = "error";
  }
  updateAccountLink();
  render();
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
const e = escapeHtml;
const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const charLink = id => "#character/" + encodeURIComponent(id);
const empty = message => '<p class="muted">' + e(message) + '</p>';

function deleteButton(kind, record) {
  return `<button class="danger" type="button" data-delete-kind="${kind}" data-delete-id="${e(record.id)}"
    aria-label="Delete ${kind} ${e(record.name)}">Delete ${kind}</button>`;
}

function confirmDelete(kind, id, onDeleted) {
  const key = { character: "characters", attribute: "attributes", category: "categories", race: "races", transformation: "forms" }[kind];
  const matches = item => (kind === "race" ? item.name : item.id) === id;
  const record = state[key].find(matches);
  if (!record) return;
  const consequence = {
    character: " Relationships in other profiles will keep this character’s name as plain text.",
    attribute: " It will also be removed from every character profile that uses it.",
    category: " Its attributes will move to Uncategorized and stay attached to character profiles.",
    race: " This race will be removed from characters that use it.",
    transformation: " It will also be removed from every character profile that uses this reusable form."
  }[kind];

  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "delete-title");
  dialog.setAttribute("aria-describedby", "delete-description");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="delete-title">Delete ${kind}?</h2>
    <p id="delete-description">${e(record.name)} will be permanently deleted.${consequence}</p>
    <div class="actions"><button value="cancel" autofocus>Cancel</button><button class="danger" value="delete">Delete ${kind}</button></div>
  </form>`;
  dialog.addEventListener("close", async () => {
    dialog.remove();
    if (dialog.returnValue !== "delete") return;
    const next = { ...state, [key]: state[key].filter(item => !matches(item)) };
    if (kind === "character") {
      next.characters = next.characters.map(c => ({
        ...c, relationships: (c.relationships || []).map(r => r.characterId === id ?
          { ...r, characterId: "", name: record.name } : r)
      }));
    }
    if (kind === "attribute") {
      next.characters = state.characters.map(c => c.attributes.includes(id) ?
        { ...c, attributes: c.attributes.filter(attributeId => attributeId !== id) } : c);
    }
    if (kind === "category") {
      next.attributes = state.attributes.map(a => a.category === id ? { ...a, category: "" } : a);
    }
    if (kind === "race") {
      next.characters = state.characters.map(c => characterRaces(c).includes(id) ? { ...c, races: characterRaces(c).filter(name => name !== id) } : c);
    }
    if (kind === "transformation") {
      next.characters = state.characters.map(c => c.transformations?.some(form => form.formId === id) ?
        { ...c, transformations: c.transformations.filter(form => form.formId !== id) } : c);
    }
    if (!await save(next)) return;

    if (onDeleted) onDeleted();
    else if (kind === "character" && location.hash.startsWith("#character/")) changeRoute("#characters");
    else {
      render();
      focusPage();
    }
    report(kind[0].toUpperCase() + kind.slice(1) + " deleted.");
  }, { once: true });
  app.append(dialog);
  dialog.showModal();
}

function characterAliases(character) {
  return character.aliases ?? (character.alias ? [character.alias] : []);
}

function characterRaces(character) {
  return character.races ?? (character.race ? [character.race] : []);
}

function raceNames() {
  return state.races.map(race => race.name).sort((a, b) => a.localeCompare(b));
}

function portrait(character) {
  const letters = character.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
  return '<div class="portrait"><span class="monogram" aria-hidden="true">' + e(letters || "✧") + '</span>' +
    (character.image ? '<img src="' + e(character.image) + '" alt="">' : "") + '</div>';
}
function validImageFallbacks() {
  for (const image of app.querySelectorAll(".portrait img")) {
    image.addEventListener("error", () => image.remove(), { once: true });
    if (image.complete && image.naturalWidth === 0) image.remove();
  }
}
function archiveWorlds() {
  return [...(state.worlds ?? [])].sort((a, b) => a.name.localeCompare(b.name));
}

function worldOptions(worlds) {
  return worlds.map(world => `<option value="${e(world.id)}">${e(world.name)}</option>`).join("");
}

function list() {
  app.append(document.querySelector("#archive").content.cloneNode(true));
  app.querySelector("#first-character-prompt").hidden = state.characters.length > 0;
  const query = document.querySelector("#query");
  const race = document.querySelector("#race-filter");
  const world = document.querySelector("#world-filter");
  const sort = document.querySelector("#sort");
  const results = document.querySelector("#results");
  const worlds = archiveWorlds();
  const worldIds = new Set(worlds.map(entry => entry.id));
  const groups = [...worlds, { id: "", name: "Unassigned" }];
  const groupId = character => worldIds.has(character.worldId) ? character.worldId : "";
  world.innerHTML = '<option value="">All timelines/worlds</option><option value="unassigned">Unassigned</option>' + worldOptions(worlds);
  world.value = filters.world === "unassigned" || worldIds.has(filters.world) ? filters.world : "";
  const races = [...new Set(state.characters.flatMap(characterRaces))].sort((a,b) => a.localeCompare(b));
  race.innerHTML = '<option value="">All races</option>' + races.map(name => '<option>' + e(name) + '</option>').join("");
  if (!races.includes(filters.race)) filters.race = "";
  query.value = filters.query;
  race.value = filters.race;
  sort.value = filters.sort;
  function update() {
    filters = { query: query.value, race: race.value, world: world.value, sort: sort.value };
    const term = filters.query.trim().toLocaleLowerCase();
    const matches = state.characters.filter(c =>
      (!filters.race || characterRaces(c).includes(filters.race)) &&
      (!filters.world || (groupId(c) || "unassigned") === filters.world) &&
      [c.name, ...characterAliases(c), ...characterRaces(c), c.bio, ...state.attributes.filter(a => c.attributes.includes(a.id)).map(a => a.name)]
        .some(value => value.toLocaleLowerCase().includes(term))
    );
    matches.sort((a,b) => {
      if (filters.sort === "az") return a.name.localeCompare(b.name);
      if (filters.sort === "za") return b.name.localeCompare(a.name);
      return b.updated - a.updated;
    });
    document.querySelector("#count").textContent = matches.length + (matches.length === 1 ? " character" : " characters");
    const cards = characters => characters.map(c => `
      <article class="card">${portrait(c)}<div class="card-body"><h3>${e(c.name)}</h3>
      <p class="meta">${e([characterRaces(c).join(", ") || "Race unspecified", c.age !== "" ? "Age: " + c.age : "Age unspecified"].join(" · "))}</p>
      <div class="card-actions"><a class="button" href="${charLink(c.id)}" aria-label="View full profile for ${e(c.name)}">View full profile</a>${deleteButton("character", c)}</div></div></article>`).join("");
    if (matches.length && worlds.length) {
      const grouped = new Map();
      for (const character of matches) {
        const id = groupId(character);
        if (!grouped.has(id)) grouped.set(id, []);
        grouped.get(id).push(character);
      }
      results.innerHTML = groups.map(group => {
        const members = grouped.get(group.id);
        if (!members) return "";
        return `<details class="panel world-group" data-world-group="${e(group.id)}"${collapsedWorlds.has(group.id) ? "" : " open"}>
          <summary><h3>${e(group.name)}</h3> <span class="count">${members.length}</span></summary>
          <div class="grid">${cards(members)}</div></details>`;
      }).join("");
    } else {
      results.innerHTML = matches.length ? `<div class="grid">${cards(matches)}</div>` :
      '<div class="panel empty">' + (state.characters.length ? '<p>No characters match your filters.</p><button data-action="clear">Clear filters</button>' :
      '<p>Your archive is empty.</p><button class="primary" data-action="new">Create a character</button>') + '</div>';
    }
    validImageFallbacks();
  }
  query.addEventListener("input", update);
  race.addEventListener("change", update);
  sort.addEventListener("change", update);
  world.addEventListener("change", update);
  results.addEventListener("toggle", event => {
    const id = event.target.dataset.worldGroup;
    if (id === undefined) return;
    if (event.target.open) collapsedWorlds.delete(id);
    else collapsedWorlds.add(id);
  }, true);
  results.addEventListener("click", event => {
    if (event.target.dataset.action !== "clear") return;
    query.value = race.value = world.value = "";
    update();
    query.focus();
  });
  update();
}

function pageTitle(title, backLabel = "Back to characters", back = "#characters") {
  return `<div class="page-heading"><a class="back" href="${back}">${backLabel}</a><h1>${e(title)}</h1></div>`;
}
function photoGallery(character, editable = false) {
  const photos = character.gallery.map((src, index) => ({
    src, index, caption: character.galleryCaptions?.[index] || ""
  }));
  if (character.image) photos.unshift({ src: character.image, caption: "Character portrait" });
  return '<div class="gallery">' + photos.map(({ src, index, caption }, position) => {
    const portrait = index === undefined;
    const label = portrait ? "Character portrait" : "Gallery image " + (position + 1);
    return `<figure class="gallery-photo"><button class="gallery-preview" type="button" data-preview-image
      data-caption="${e(caption)}" aria-label="Open ${label.toLowerCase()}">
      <img src="${e(src)}" alt="${label}"></button>
      ${editable && !portrait ? `<label class="gallery-caption-field">Caption
        <textarea rows="2" maxlength="200" data-photo-caption="${index}" aria-label="Caption for gallery image ${position + 1}">${e(caption)}</textarea></label>
        <div class="gallery-order">
          <button type="button" data-move-photo="${index}" data-step="-1" aria-label="Move gallery image ${index + 1} earlier"${index === 0 ? " disabled" : ""}><span aria-hidden="true">←</span></button>
          <button type="button" data-move-photo="${index}" data-step="1" aria-label="Move gallery image ${index + 1} later"${index === character.gallery.length - 1 ? " disabled" : ""}><span aria-hidden="true">→</span></button>
        </div>
        <button type="button" data-remove-photo="${index}" aria-label="Remove gallery image ${position + 1}">Remove</button>` :
        caption ? `<figcaption>${e(caption)}</figcaption>` : ""}
      ${editable && portrait ? '<button type="button" data-remove-portrait>Remove portrait</button>' : ""}</figure>`;
  }).join("") + '</div>';
}
function profile(c) {
  const forms = new Map((state.forms ?? []).map(entry => [entry.id, entry]));
  const categories = new Map(state.categories.map(category => [category.id, category.name]));
  const categoryLabel = attribute => categories.get(attribute.category) || "Uncategorized";
  const attributes = state.attributes.filter(a => c.attributes.includes(a.id))
    .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
  const relationships = [...(c.relationships || [])].sort((a, b) =>
    a.relation.localeCompare(b.relation, undefined, { sensitivity: "base" }) || a.name.localeCompare(b.name));
  const races = characterRaces(c);
  const raceDetails = races.map(name => state.races.find(r => r.name === name)).filter(r => r?.description);
  const world = archiveWorlds().find(entry => entry.id === c.worldId);
  const facts = [[races.length > 1 ? "Races" : "Race", races.join(", ")], ["Age", c.age], ["Birthday", c.birthday]];
  if (world) facts.push(["Timeline/World", world.name]);
  app.innerHTML = pageTitle(c.name) + `<div class="profile"><aside class="panel">${portrait(c)}
    ${characterAliases(c).length ? `<dl class="profile-aliases"><dt>Also known as</dt><dd><ul>
      ${characterAliases(c).map(alias => `<li>${e(alias)}</li>`).join("")}</ul></dd></dl>` : ""}
    <dl class="facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${e(value || "Unspecified")}</dd></div>`).join("")}</dl>
    ${raceDetails.map(r => `<p class="muted">${races.length > 1 ? `<strong>${e(r.name)}</strong> · ` : ""}${e(r.description)}</p>`).join("")}
    <div class="actions"><a class="button primary" href="#edit/${encodeURIComponent(c.id)}">Edit character</a>${deleteButton("character", c)}</div></aside>
    <div><section class="panel"><h2>Biography</h2>${c.bio ? (c.bio.length > 420 ?
      `<p>${e(c.bio.slice(0, 420))}…</p><details><summary>Read full biography</summary><p>${e(c.bio)}</p></details>` :
      `<p>${e(c.bio)}</p>`) : empty("No biography added.")}
      ${(c.image || c.gallery.length) ? '<h3>Gallery</h3>' + photoGallery(c) : ""}</section>
    <details class="panel profile-disclosure" open><summary><h2>Key events</h2></summary>${c.events.length ? c.events.map(event => `<div class="event"><strong>${e(event.title)}</strong>
      ${event.date ? `<small> · ${e(event.date)}</small>` : ""}<p>${e(event.description)}</p></div>`).join("") : empty("No events added.")}</details>
    <details class="panel profile-disclosure" open><summary><h2>Relationships</h2></summary>${relationships.length ? `<div class="relationship-grid">${relationships.map(r => {
      const related = state.characters.find(person => person.id === r.characterId);
      const name = related ? `<a href="${charLink(related.id)}">${e(related.name)}</a>` : e(r.name);
      return `<div class="event"><strong>${name}</strong><p>${e(r.relation)}</p></div>`;
    }).join("")}</div>` : empty("No relationships added.")}</details>
    <details class="panel profile-disclosure" open><summary><h2>Other info</h2></summary>${attributes.length ? attributes.map(a => `<div class="event"><strong>${e(a.name)}</strong>
      <small> · ${e(categoryLabel(a))}</small><p>${e(a.description)}</p></div>`).join("") : empty("No custom attributes attached.")}</details>
    <details class="panel profile-disclosure" open><summary><h2>Transformations</h2></summary>
      ${c.transformations?.length ? c.transformations.map(form => forms.get(form.formId) ?? form).map(form => `<div class="event"><strong>${e(form.name)}</strong>
        ${form.description ? `<p>${e(form.description)}</p>` : ""}</div>`).join("") : empty("No transformations added.")}</details></div></div>`;
  validImageFallbacks();
}

function encodeImage(image, { x, y, width, height }) {
  const scale = Math.min(1, 900 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/webp", .82);
}

function adjustCrop(crop, imageWidth, imageHeight, dx, dy, corner) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  if (!corner) {
    return {
      ...crop,
      x: clamp(crop.x + dx, 0, imageWidth - crop.width),
      y: clamp(crop.y + dy, 0, imageHeight - crop.height)
    };
  }

  const east = corner.endsWith("e");
  const south = corner.startsWith("s");
  const anchorX = east ? crop.x : crop.x + crop.width;
  const anchorY = south ? crop.y : crop.y + crop.height;
  const roomX = east ? imageWidth - anchorX : anchorX;
  const roomY = south ? imageHeight - anchorY : anchorY;
  const ratio = crop.width / crop.height;
  const maxWidth = Math.min(roomX, roomY * ratio);
  // Project the pointer movement onto the corner's resize direction.
  const slope = 1 / ratio;
  const change = ((east ? dx : -dx) + (south ? dy : -dy) * slope) / (1 + slope ** 2);
  const minWidth = Math.min(imageWidth, imageHeight * ratio) / 8;
  const width = clamp(crop.width + change, Math.min(minWidth, maxWidth), maxWidth);
  const height = width * slope;
  return { x: east ? anchorX : anchorX - width, y: south ? anchorY : anchorY - height, width, height };
}

function chooseCrop(image, filename, gallery, label) {
  const ratio = label === "avatar" ? 1 : gallery ? 4 / 3 : 4 / 5;
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const cropWidth = Math.min(width, height * ratio);
  const cropHeight = cropWidth / ratio;
  const initialCrop = { x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
  let crop = initialCrop;
  const dialog = document.createElement("dialog");
  dialog.className = "crop-dialog";
  dialog.setAttribute("aria-labelledby", "crop-title");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="crop-title">Crop ${label || (gallery ? "gallery photo" : "portrait")}</h2>
    <p class="crop-filename">${e(filename)}</p>
    <p id="crop-help">Drag inside the frame to move it. Drag a corner to resize. You can also focus the frame or a corner and use the arrow keys.</p>
    <div class="crop-stage">
      <div class="crop-frame">
        <button class="crop-move" type="button" aria-label="Move crop frame" aria-describedby="crop-help"></button>
        <button class="crop-handle" data-corner="nw" type="button" aria-label="Resize top left corner" aria-describedby="crop-help"></button>
        <button class="crop-handle" data-corner="ne" type="button" aria-label="Resize top right corner" aria-describedby="crop-help"></button>
        <button class="crop-handle" data-corner="sw" type="button" aria-label="Resize bottom left corner" aria-describedby="crop-help"></button>
        <button class="crop-handle" data-corner="se" type="button" aria-label="Resize bottom right corner" aria-describedby="crop-help"></button>
      </div>
    </div>
    <div class="actions">
      <button value="cancel" autofocus>Cancel</button>
      <button type="button" data-reset-crop>Reset</button>
      <button value="original">Keep full image</button>
      <button class="primary" value="crop">Use crop</button>
    </div>
  </form>`;
  const stage = dialog.querySelector(".crop-stage");
  const frame = dialog.querySelector(".crop-frame");
  const preview = image.cloneNode();
  preview.alt = "";
  preview.draggable = false;
  stage.prepend(preview);
  stage.style.setProperty("--image-ratio", width / height);

  function drawFrame() {
    frame.style.left = (crop.x / width * 100) + "%";
    frame.style.top = (crop.y / height * 100) + "%";
    frame.style.width = (crop.width / width * 100) + "%";
    frame.style.height = (crop.height / height * 100) + "%";
  }
  drawFrame();

  let drag;
  frame.addEventListener("pointerdown", event => {
    if (drag || event.button !== 0) return;
    const bounds = stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, crop, bounds, corner: event.target.dataset.corner };
    frame.setPointerCapture(event.pointerId);
  });
  frame.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = (event.clientX - drag.x) * width / drag.bounds.width;
    const dy = (event.clientY - drag.y) * height / drag.bounds.height;
    crop = adjustCrop(drag.crop, width, height, dx, dy, drag.corner);
    drawFrame();
  });
  frame.addEventListener("lostpointercapture", event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
  frame.addEventListener("keydown", event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const step = Math.max(1, Math.min(width, height) / (event.shiftKey ? 20 : 150));
    crop = adjustCrop(crop, width, height, direction[0] * step, direction[1] * step, event.target.dataset.corner);
    drawFrame();
  });
  dialog.querySelector("[data-reset-crop]").addEventListener("click", () => {
    crop = initialCrop;
    drawFrame();
  });
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      const choice = dialog.returnValue;
      dialog.remove();
      resolve(choice === "crop" ? crop : choice === "original" ? { x: 0, y: 0, width, height } : null);
    }, { once: true });
    app.append(dialog);
    dialog.showModal();
  });
}

async function imageFile(file, gallery, form, label) {
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    throw new Error("Choose a JPEG, PNG, WebP, or GIF image.");
  }
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image under 12 MB.");

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error("The image could not be opened.");
    }
    if (!form.isConnected) return null;
    const crop = await chooseCrop(image, file.name, gallery, label);
    return crop && form.isConnected ? encodeImage(image, crop) : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bindTabs(container) {
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
  function selectTab(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(index));
    tab.addEventListener("keydown", event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (typeof next !== "number") return;
      event.preventDefault();
      selectTab(next);
      tabs[next].focus();
    });
  });
  if (container.matches("form")) container.addEventListener("invalid", event => {
    const index = panels.findIndex(panel => panel.contains(event.target));
    if (index !== -1 && panels[index].hidden && !container.querySelector('[role="tabpanel"]:not([hidden]) :invalid')) {
      selectTab(index);
    }
  }, true);

  return selectTab;
}

function relationshipEditor(form, draft, selectTab) {
  const list = form.querySelector("#relationship-list");
  const add = form.querySelector("#add-relationship");
  const options = state.characters.filter(c => c.id !== draft.id).sort((a, b) => a.name.localeCompare(b.name));
  function addRow(record = {}, focus = false) {
    const row = document.createElement("fieldset");
    row.className = "event-row";
    row.innerHTML = `<legend>Relationship</legend><div class="fields">
      <label>Character<select name="related-character"><option value="">Enter a name manually</option>
        ${options.map(c => `<option value="${e(c.id)}">${e(c.name)}</option>`).join("")}
      </select></label>
      <label>Name<input name="related-name" maxlength="100" value="${e(record.name)}"></label>
      <label class="full">Relation<input name="relation" maxlength="300" required placeholder="e.g. Older sibling" value="${e(record.relation)}"></label>
      </div><button type="button">Remove relationship</button>`;
    const character = row.querySelector("select");
    const name = row.querySelector('[name="related-name"]');
    character.value = options.some(c => c.id === record.characterId) ? record.characterId : "";
    function updateName() {
      name.disabled = !!character.value;
      name.required = !name.disabled;
      name.closest("label").hidden = name.disabled;
      name.setCustomValidity("");
    }
    character.addEventListener("change", updateName);
    updateName();
    row.querySelector("button").addEventListener("click", () => {
      row.remove();
      add.disabled = false;
      add.focus();
    });
    list.append(row);
    add.disabled = list.children.length >= 100;
    if (focus) character.focus();
  }
  (draft.relationships || []).forEach(record => addRow(record));
  add.addEventListener("click", () => addRow({}, true));

  return () => {
    const relationships = [];
    for (const row of list.children) {
      const characterId = row.querySelector("select").value;
      const fields = [row.querySelector('[name="related-name"]'), row.querySelector('[name="relation"]')];
      const [name, relation] = fields.map(field => field.value.trim());
      const invalid = !characterId && !name ? fields[0] : !relation ? fields[1] : null;
      if (invalid) {
        selectTab(1);
        invalid.setCustomValidity("Enter " + (invalid === fields[0] ? "a name." : "a relation."));
        invalid.reportValidity();
        return null;
      }
      relationships.push({ characterId, name: options.find(c => c.id === characterId)?.name || name, relation });
    }
    return relationships;
  };
}

function transformationEditor(form, draft) {
  const list = form.querySelector("#transformation-list");
  const add = form.querySelector("#add-transformation");
  const limit = 100;
  const forms = new Map(reusableForms().map(entry => [entry.id, entry]));
  function addRow(record = {}, focus = false) {
    const row = document.createElement("fieldset");
    row.className = "event-row";
    row.innerHTML = `<legend>Transformation</legend><div class="fields">
      <label class="full">Form<select><option value="">Enter a form manually</option>
        ${[...forms.values()].map(entry => `<option value="${e(entry.id)}">${e(entry.name)}</option>`).join("")}
      </select></label>
      <label class="full">Name<input name="transformation-name" required maxlength="100" value="${e(record.name)}"></label>
      <label class="full">Description<textarea name="transformation-description" rows="3" maxlength="4000">${e(record.description)}</textarea></label>
      </div><button type="button">Remove transformation</button>`;
    const name = row.querySelector("input");
    const description = row.querySelector("textarea");
    const source = row.querySelector("select");
    source.value = forms.has(record.formId) ? record.formId : "";
    function updateSource() {
      const linked = !!source.value;
      name.disabled = description.disabled = linked;
      name.closest("label").hidden = description.closest("label").hidden = linked;
      name.setCustomValidity("");
    }
    source.addEventListener("change", updateSource);
    updateSource();
    name.addEventListener("input", () => name.setCustomValidity(""));
    row.querySelector("button").addEventListener("click", () => {
      row.remove();
      add.disabled = false;
      add.focus();
    });
    list.append(row);
    add.disabled = list.children.length >= limit;
    if (focus) source.focus();
  }
  (draft.transformations || []).forEach(record => addRow(record));
  add.addEventListener("click", () => addRow({}, true));
  return () => {
    const transformations = [];
    for (const row of list.children) {
      const formId = row.querySelector("select").value;
      const entry = forms.get(formId);
      if (entry) {
        transformations.push({ formId, name: entry.name, description: entry.description });
        continue;
      }
      const name = row.querySelector("input");
      if (!name.value.trim()) {
        form.querySelector("#transformations-tab").click();
        name.setCustomValidity("Enter a transformation name.");
        name.reportValidity();
        return null;
      }
      transformations.push({ name: name.value.trim(), description: row.querySelector("textarea").value.trim() });
    }
    return transformations;
  };
}

let firstEntryDraft;
let tutorialOffered = false;

function firstEntryGuide(form, selectTab, draft, refreshOptions) {
  const steps = [
    ["Character identity", "Every character has a name.", "Start by documenting your character's identity. Give them a name and add any other information you know about them. You can always return to these details later.", "#entry-identity", 0],
    ["Biography", "Give your character a story.", "Use the biography to document your character's background, personality, motivations, or lore. Write as much or as little as you'd like.", "#entry-bio", 0],
    ["Images", "Bring your character to life.", "Upload a portrait to represent your character. You can also add reference images, artwork, or alternate appearances to their gallery.", "#entry-images", 0],
    ["Races", "Define their origins.", "Select a race for your character or create your own through User-Creations. Custom races can be reused across multiple characters, helping you maintain consistent worldbuilding.", ".race-field", 0, "race"],
    ["Attributes", "Make your character unique.", "Categories organize your character's attributes. Attributes can represent anything from powers and skills to personality traits, equipment, or other important details.", "#entry-attributes", 0, "attribute"],
    ["Relationships", "Connect your character to others.", "Add a relationship to record who matters to your character. You can enter a name even if that person has no profile yet.", "#relationships-panel", 1],
    ["Transformations", "Explore your character's other forms.", "A transformation is a change in your character’s form that can alter how they look, what they can do, or both. For example, a mage might turn into a raven to fly. Select Add transformation to describe a form yourself or choose one from User-Creations.", "#transformations-panel", 2],
    ["Save your entry", "Save your first entry.", "Review your character and select Create character when you're ready. Only a name is required. You can edit this entry and add key events later.", "#entry-submit", 0]
  ];
  let step = 0;
  let active = false;
  const checklist = document.createElement("details");
  checklist.className = "panel entry-checklist";
  checklist.open = true;
  checklist.innerHTML = '<summary>Your First Entry checklist</summary><ul></ul>';
  form.before(checklist);
  const tip = document.createElement("aside");
  tip.className = "entry-tip panel";
  tip.setAttribute("aria-label", "Your First Entry tutorial");
  const shade = document.createElement("div");
  shade.className = "entry-shade";
  shade.setAttribute("aria-hidden", "true");
  let target;
  function updateChecklist() {
    const hasEntry = selector => [...form.querySelectorAll(selector)].some(row =>
      row.querySelector("select")?.value || row.querySelector("input")?.value.trim());
    const checked = [
      form.elements.name.value.trim(), form.elements.bio.value.trim(), draft.image || draft.gallery.length,
      form.querySelector('[name="race"]:checked'), form.querySelector('[name="attribute"]:checked'),
      hasEntry("#relationship-list fieldset"), hasEntry("#transformation-list fieldset"), false
    ];
    checklist.querySelector("ul").innerHTML = steps.map(([name], index) =>
      '<li>' + (checked[index] ? '✓ Done: ' : '○ To do: ') + name +
      (index > 0 && index < steps.length - 1 ? ' (optional)' : '') + '</li>').join("");
  }
  function clearSpotlight() {
    target?.classList.remove("entry-spotlight");
    tip.remove();
    shade.remove();
  }
  function stop() {
    active = false;
    clearSpotlight();
    form.querySelector('[role="tab"][aria-selected="true"]').focus();
  }
  function showStep(scroll = true) {
    clearSpotlight();
    const [label, title, description, selector, tab, exercise] = steps[step];
    selectTab(tab);
    target = form.querySelector(selector);
    target.classList.add("entry-spotlight");
    form.prepend(shade);
    tip.innerHTML = `<p class="eyebrow">Your First Entry · Step ${step + 1} of ${steps.length} · ${label}</p>
      <h2 tabindex="-1">${title}</h2><p>${description}</p>
      <div class="actions">
        <button type="button" data-entry-action="back"${step === 0 ? " disabled" : ""}>Back</button>
        <button type="button" class="primary" data-entry-action="next">${step === steps.length - 1 ? "Finish guide" : "Next"}</button>
        ${exercise ? `<button type="button" data-entry-action="walkthrough">Walk me through creating ${exercise === "race" ? "a race" : "an attribute"}</button>` : ""}
        <button type="button" data-entry-action="skip">Skip Tutorial</button>
      </div>`;
    target.before(tip);
    if (scroll) {
      tip.querySelector("h2").focus({ preventScroll: true });
      tip.scrollIntoView({ block: "start" });
    }
  }
  tip.addEventListener("click", event => {
    const action = event.target.closest("[data-entry-action]")?.dataset.entryAction;
    if (action === "skip" || (action === "next" && step === steps.length - 1)) {
      stop();
      if (action === "next") form.querySelector("#entry-submit button").focus();
    } else if (action === "walkthrough") {
      firstEntryDraft.exercise = { kind: steps[step][5], stage: "create" };
      changeRoute("#creations");
    } else if (action === "back" || action === "next") {
      step += action === "back" ? -1 : 1;
      showStep();
    }
  });
  form.querySelector(".editor-tabs").addEventListener("click", () => {
    if (active) {
      clearSpotlight();
      const resume = document.createElement("button");
      resume.type = "button";
      resume.textContent = "Resume tutorial";
      resume.addEventListener("click", () => showStep());
      tip.replaceChildren(resume);
      form.querySelector(".editor-tabs").after(tip);
    }
  });
  form.addEventListener("input", updateChecklist);
  form.addEventListener("change", updateChecklist);
  form.addEventListener("click", () => queueMicrotask(updateChecklist));
  form.addEventListener("entry-media-change", updateChecklist);
  form.addEventListener("invalid", () => {
    if (active) {
      const invalidTab = form.querySelector('[role="tab"][aria-selected="true"]');
      const panel = invalidTab?.getAttribute("aria-controls");
      step = Math.max(0, steps.findIndex(item => item[3] === "#" + panel));
      showStep(false);
    }
  }, true);
  updateChecklist();

  let seen = false;
  try { seen = !newUserPreview && localStorage.getItem("character-codex-first-entry") === "seen"; } catch {}
  firstEntryDraft = {
    form, nodes: [...app.childNodes], exercise: null,
    resume() {
      refreshOptions();
      const exercise = this.exercise;
      this.exercise = null;
      if (exercise?.value) {
        const field = exercise.kind === "race" ? "race" : "attribute";
        const option = [...form.querySelectorAll('[name="' + field + '"]')].find(input => input.value === exercise.value);
        if (option) {
          if (field === "race") form.querySelector(".race-picker").open = true;
          option.closest("details").open = true;
        }
      }
      updateChecklist();
      if (active) requestAnimationFrame(() => {
        if (form.isConnected) showStep();
      });
    }
  };
  if (seen || tutorialOffered) return;
  tutorialOffered = true;
  if (!newUserPreview) {
    try { localStorage.setItem("character-codex-first-entry", "seen"); } catch {}
  }
  const welcome = document.createElement("dialog");
  welcome.setAttribute("aria-labelledby", "first-entry-title");
  welcome.innerHTML = `<form method="dialog">
    <h2 id="first-entry-title">Your First Entry</h2>
    <p><em>Every character has a story. Let's document yours.</em></p>
    <p>Learn how to create and customize your first character in The Character Codex. You can skip any step and return to your character whenever you want.</p>
    <div class="actions"><button class="primary" value="start">Start Tutorial</button><button value="skip">Skip Tutorial</button></div>
  </form>`;
  welcome.addEventListener("close", () => {
    welcome.remove();
    if (welcome.returnValue === "start") {
      active = true;
      if (form.isConnected) showStep();
    } else if (form.isConnected) stop();
  }, { once: true });
  app.append(welcome);
  welcome.showModal();
}

function creationWalkthrough() {
  const exercise = firstEntryDraft?.exercise;
  if (!firstEntryDraft) return;
  app.querySelector(".entry-exercise")?.remove();
  if (!exercise) {
    const back = document.createElement("a");
    back.className = "button entry-exercise";
    back.href = "#new";
    back.textContent = "Return to character editor";
    app.querySelector(".page-heading").after(back);
    return;
  }
  const kind = exercise.kind;
  const complete = exercise.stage === "return";
  const category = kind === "attribute" && exercise.stage === "create";
  const target = app.querySelector(complete ? ".page-heading" :
    kind === "race" ? "#race-form" : category ? "#category-form" : "#attribute-form");
  const pane = target.closest('[role="tabpanel"]');
  if (pane) document.getElementById(pane.getAttribute("aria-labelledby")).click();
  const instruction = complete ?
    (kind === "race" ? "Return to the editor and check your new race in the Races dropdown." : "Return to the editor and check your new attribute under its category.") :
    kind === "race" ? "Enter a race name and select Create race. You can add a description if you like." :
    category ? "Give your category a name and select Create category." :
    "Name your attribute, keep your new category selected, and select Create attribute.";
  const note = document.createElement("aside");
  note.className = "entry-exercise panel";
  note.innerHTML = `<h2 tabindex="-1">Your First Entry</h2><p>${instruction}</p><a class="button" href="#new">Return to character editor</a>`;
  target.before(note);
  const choice = target.querySelector('select[name="category"]');
  if (choice && exercise.categoryId) choice.value = exercise.categoryId;
  requestAnimationFrame(() => {
    if (!note.isConnected) return;
    if (note.getClientRects().length) {
      note.querySelector("h2").focus({ preventScroll: true });
      note.scrollIntoView({ block: "start" });
    }
  });
}

function editor(existing) {
  const draft = existing ? structuredClone(existing) : {
    id: uid(), name: "", aliases: [], races: [], age: "", birthday: "", bio: "", image: "", gallery: [], events: [], attributes: []
  };
  draft.galleryCaptions = draft.gallery.map((_, i) => draft.galleryCaptions?.[i] || "");
  const back = existing ? charLink(existing.id) : "#characters";
  const submitText = existing ? "Save character" : "Create character";
  const worlds = archiveWorlds();
  const assignedRaces = characterRaces(draft);
  function raceOptions(selected) {
    const names = [...new Set([...raceNames(), ...selected])].sort((a, b) => a.localeCompare(b));
    return names.length ? names.map(name =>
      `<label><input type="checkbox" name="race" value="${e(name)}"${selected.includes(name) ? " checked" : ""}> ${e(name)}</label>`).join("") :
      '<p class="muted">No races created yet.</p>';
  }
  function attributeOptions(selected) {
    const categoryIds = new Set(state.categories.map(category => category.id));
    const attributeGroups = [...state.categories, { id: "", name: "Uncategorized" }].map(category => ({
      name: category.name,
      items: state.attributes.filter(attribute => (categoryIds.has(attribute.category) ? attribute.category : "") === category.id)
        .sort((a, b) => a.name.localeCompare(b.name))
    })).filter(group => group.items.length);
    return attributeGroups.length ? attributeGroups.map(group => `<details class="editor-attribute-group event" open>
        <summary>${e(group.name)}</summary>
        ${group.items.map(a => `<label class="attribute-option"><input type="checkbox" name="attribute" value="${e(a.id)}"${selected.includes(a.id) ? " checked" : ""}> <span>${e(a.name)}</span></label>`).join("")}
      </details>`).join("") : empty("Create attributes in User-Creations to attach them here.");
  }
  const input = (label, name, extra = "") => `<label>${label}<input name="${name}" value="${e(draft[name])}" ${extra}></label>`;
  app.innerHTML = pageTitle(existing ? "Edit character" : "New character", existing ? "Back to profile" : "Back to characters", back) +
    `<form id="editor">
    <div class="editor-tabs" role="tablist" aria-label="Character editor">
      <button type="button" role="tab" id="details-tab" aria-selected="true" aria-controls="details-panel">Details</button>
      <button type="button" role="tab" id="relationships-tab" aria-selected="false" aria-controls="relationships-panel" tabindex="-1">Relationships</button>
      <button type="button" role="tab" id="transformations-tab" aria-selected="false" aria-controls="transformations-panel" tabindex="-1">Transformations</button>
    </div><div role="tabpanel" id="details-panel" aria-labelledby="details-tab"><section class="panel"><h2>Character details</h2><div class="fields character-details">
      <div class="fields full" id="entry-identity">${input("Name", "name", 'required maxlength="100"')}<label>Aliases<textarea name="aliases" rows="3" aria-describedby="alias-help">${e(characterAliases(draft).join("\n"))}</textarea>
      <small id="alias-help">Enter one alias per line. Up to 20 aliases, 100 characters each.</small></label>
      ${input("Age", "age", 'maxlength="100"')}
      ${input("Birthday", "birthday", 'placeholder="Date or in-world calendar" maxlength="80"')}</div>
      <div class="race-field"><span class="race-label" id="race-label">Races</span>
        <details class="race-picker">
          <summary aria-labelledby="race-label race-selection"><span id="race-selection">${e(assignedRaces.join(", ") || "Unspecified")}</span></summary>
          <div role="group" aria-labelledby="race-label">${raceOptions(assignedRaces)}</div>
        </details>
        <small id="race-help">Add race options in User-Creations.</small></div>
      <label>Timeline/World<select name="worldId"><option value="">Unassigned</option>${worldOptions(worlds)}</select>
        ${worlds.length ? "" : "<small>Add timelines/worlds in User-Creations.</small>"}</label>
      <label class="full" id="entry-bio">Biography<textarea name="bio" rows="6" maxlength="40000">${e(draft.bio)}</textarea></label></div></section>
    <section class="panel" id="entry-images"><h2>Images</h2><div class="fields">
      <label>Character portrait<input type="file" id="portrait-file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
      <label>Gallery photos<input type="file" id="gallery-files" multiple accept="image/jpeg,image/png,image/webp,image/gif"></label></div>
      <div id="media"></div></section>
    <section class="panel"><h2>Key events</h2><div id="event-list"></div><button type="button" id="add-event">＋ Add event</button></section>
    <section class="panel" id="entry-attributes"><h2>Custom attributes</h2>
      <div id="entry-attribute-options">${attributeOptions(draft.attributes)}</div></section>
    </div><section class="panel" role="tabpanel" id="relationships-panel" aria-labelledby="relationships-tab" hidden>
      <h2>Relationships</h2><div id="relationship-list" class="editor-card-grid"></div>
      <div class="actions"><button type="button" id="add-relationship">＋ Add relationship</button></div>
    </section>
    <section class="panel" role="tabpanel" id="transformations-panel" aria-labelledby="transformations-tab" hidden>
      <h2>Transformations</h2><div id="transformation-list" class="editor-card-grid"></div>
      <div class="actions"><button type="button" id="add-transformation">＋ Add transformation</button></div>
    </section>
    <div class="actions" id="entry-submit"><button class="primary" type="submit">${submitText}</button><a class="button" href="${back}">${existing ? "Cancel edit" : "Return to characters"}</a></div></form>`;
  const form = document.querySelector("#editor");
  form.elements.worldId.value = worlds.some(world => world.id === draft.worldId) ? draft.worldId : "";
  const selectTab = bindTabs(form);
  const readRelationships = relationshipEditor(form, draft, selectTab);
  const readTransformations = transformationEditor(form, draft);
  const racePicker = form.querySelector(".race-picker");
  racePicker.addEventListener("change", () => {
    const selected = [...racePicker.querySelectorAll("input:checked")].map(input => input.value);
    racePicker.querySelector("#race-selection").textContent = selected.join(", ") || "Unspecified";
  });
  const media = document.querySelector("#media");
  const imageInputs = [...form.querySelectorAll('input[type="file"]')];
  const submit = form.querySelector('[type="submit"]');
  let busy = false;
  function updateMedia() {
    media.innerHTML = photoGallery(draft, true);
    form.dispatchEvent(new Event("entry-media-change"));
  }
  media.addEventListener("input", event => {
    const field = event.target.closest("[data-photo-caption]");
    if (!field) return;
    draft.galleryCaptions[Number(field.dataset.photoCaption)] = field.value;
    field.closest("figure").querySelector("[data-preview-image]").dataset.caption = field.value;
  });
  media.addEventListener("click", event => {
    const move = event.target.closest("[data-move-photo]");
    if (move) {
      const from = Number(move.dataset.movePhoto);
      const to = from + Number(move.dataset.step);
      if (to < 0 || to >= draft.gallery.length) return;
      for (const items of [draft.gallery, draft.galleryCaptions]) {
        const [item] = items.splice(from, 1);
        items.splice(to, 0, item);
      }
      updateMedia();
      const controls = media.querySelectorAll(`[data-move-photo="${to}"]:enabled`);
      const nextControl = [...controls].find(button => button.dataset.step === move.dataset.step);
      (nextControl || controls[0])?.focus();
      report(`Gallery photo moved to position ${to + 1} of ${draft.gallery.length}.`);
      return;
    }
    if (event.target.hasAttribute("data-remove-portrait")) draft.image = "";
    else if (event.target.hasAttribute("data-remove-photo")) {
      const index = Number(event.target.dataset.removePhoto);
      draft.gallery.splice(index, 1);
      draft.galleryCaptions.splice(index, 1);
    }
    else return;
    updateMedia();
  });
  updateMedia();
  async function loadImages(inputElement, multiple) {
    const files = [...inputElement.files];
    if (busy || !files.length) return;
    if (multiple && draft.gallery.length + files.length > 8) {
      report("A gallery can hold up to eight images.");
      inputElement.value = "";
      return;
    }
    busy = true;
    imageInputs.forEach(input => { input.disabled = true; });
    submit.disabled = true;
    try {
      const images = [];
      for (const file of files) {
        const image = await imageFile(file, multiple, form);
        if (!form.isConnected) return;
        if (image) images.push(image);
      }
      if (multiple) {
        draft.gallery.push(...images);
        draft.galleryCaptions.push(...images.map(() => ""));
      }
      else if (images.length) draft.image = images[0];
      updateMedia();
      if (form.isConnected) report("");
    } catch (error) {
      if (form.isConnected) report(error.message);
    } finally {
      busy = false;
      inputElement.value = "";
      imageInputs.forEach(input => { input.disabled = false; });
      submit.disabled = false;
      if (form.isConnected) inputElement.focus();
    }
  }
  document.querySelector("#portrait-file").addEventListener("change", event => loadImages(event.target, false));
  document.querySelector("#gallery-files").addEventListener("change", event => loadImages(event.target, true));

  const events = document.querySelector("#event-list");
  function addEvent(item = {}, focus = false) {
    const row = document.createElement("div");
    row.className = "event-row";
    row.innerHTML = `<div class="fields">
      <label>Event title<input name="event-title" maxlength="140" value="${e(item.title)}" required></label>
      <label>Event date<input name="event-date" maxlength="80" value="${e(item.date)}" placeholder="Date or in-world calendar"></label>
      <label class="full">Description<textarea name="event-description" maxlength="5000">${e(item.description)}</textarea></label></div>
      <button type="button">Remove event</button>`;
    row.querySelector("button").addEventListener("click", () => {
      row.remove();
      document.querySelector("#add-event").focus();
    });
    events.append(row);
    if (focus) row.querySelector("input").focus();
  }
  draft.events.forEach(item => addEvent(item));
  document.querySelector("#add-event").addEventListener("click", () => addEvent({}, true));
  form.addEventListener("input", event => event.target.setCustomValidity?.(""));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(form);
    for (const name of ["name", "age", "birthday", "bio"]) draft[name] = values.get(name).trim();
    if (!draft.name) {
      form.querySelector("#details-tab").click();
      form.elements.name.setCustomValidity("Enter a character name.");
      form.elements.name.reportValidity();
      return;
    }
    const aliases = [...new Set(values.get("aliases").split(/\r?\n/).map(alias => alias.trim()).filter(Boolean))];
    if (aliases.length > 20 || aliases.some(alias => alias.length > 100)) {
      form.querySelector("#details-tab").click();
      form.elements.aliases.setCustomValidity("Use up to 20 aliases, with 100 characters or fewer per alias.");
      form.elements.aliases.reportValidity();
      return;
    }
    draft.aliases = aliases;
    delete draft.alias;
    draft.events = [];
    for (const row of events.children) {
      const titleInput = row.querySelector('[name="event-title"]');
      if (!titleInput.value.trim()) {
        form.querySelector("#details-tab").click();
        titleInput.setCustomValidity("Enter an event title.");
        titleInput.reportValidity();
        return;
      }
      draft.events.push({
        title: titleInput.value.trim(),
        date: row.querySelector('[name="event-date"]').value.trim(),
        description: row.querySelector('[name="event-description"]').value.trim()
      });
    }
    const relationships = readRelationships();
    if (!relationships) return;
    const transformations = readTransformations();
    if (!transformations) return;
    draft.relationships = relationships;
    draft.transformations = transformations;
    draft.races = values.getAll("race");
    draft.worldId = values.get("worldId");
    delete draft.race;
    draft.attributes = values.getAll("attribute");
    draft.galleryCaptions = draft.galleryCaptions.map(caption => caption.trim());
    draft.updated = Date.now();
    const characters = existing ? state.characters.map(c => c.id === draft.id ? draft : c) : [...state.characters, draft];
    if (await save({ ...state, characters })) {
      if (firstEntryDraft?.form === form) firstEntryDraft = undefined;
      if (form.isConnected) changeRoute(charLink(draft.id));
      report(existing ? "Character saved." : "Character created.");
    }
  });
  if (!existing && !state.characters.length) {
    firstEntryGuide(form, selectTab, draft, () => {
      const values = new FormData(form);
      form.querySelector(".race-picker [role=group]").innerHTML = raceOptions(values.getAll("race"));
      form.querySelector("#entry-attribute-options").innerHTML = attributeOptions(values.getAll("attribute"));
    });
  }
}

function chooseCreationToDelete(trigger, onDeleted, kind) {
  const racesOnly = kind === "race";
  const formsOnly = kind === "transformation";
  const title = racesOnly ? "Delete a race" : formsOnly ? "Delete a transformation" : "Delete an attribute or category";
  const categoryName = id => state.categories.find(category => category.id === id)?.name || "Uncategorized";
  const options = (kind, items, label) => items.map(item =>
    `<option value="${kind}:${e(item.id)}">${e(label(item))}</option>`).join("");
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "delete-picker-title");
  dialog.innerHTML = `<form method="dialog" class="stack">
    <h2 id="delete-picker-title">${title}</h2>
    <div class="fields"><label class="full">Item to delete<select name="item" required autofocus>
      <option value="">Choose an item</option>
      ${racesOnly ? raceNames().map(name => `<option value="race:${e(name)}">${e(name)}</option>`).join("") : formsOnly ? options("transformation", reusableForms(), form => form.name) : `
      ${state.attributes.length ? `<optgroup label="Attributes">${options("attribute", state.attributes, a => a.name + " · " + categoryName(a.category))}</optgroup>` : ""}
      ${state.categories.length ? `<optgroup label="Categories">${options("category", state.categories, c => c.name)}</optgroup>` : ""}`}
    </select></label></div>
    <div class="actions"><button value="cancel" formnovalidate>Cancel</button><button class="danger" value="continue">Continue</button></div>
  </form>`;
  dialog.addEventListener("close", () => {
    const selection = dialog.querySelector("select").value;
    dialog.remove();
    trigger.focus();
    if (dialog.returnValue !== "continue" || !selection) return;
    const separator = selection.indexOf(":");
    const kind = selection.slice(0, separator);
    const id = selection.slice(separator + 1);
    confirmDelete(kind, id, onDeleted);
  }, { once: true });
  app.append(dialog);
  dialog.showModal();
}

function duplicateCreation(items, record, previous) {
  return items.some(item => item !== previous &&
    item.name.toLocaleLowerCase() === record.name.toLocaleLowerCase() && item.category === record.category);
}

function chooseCreationToEdit(kind, title, getItems, refresh) {
  const items = getItems();
  if (!items.length) return;
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "edit-picker-title");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="edit-picker-title">${e(title)}</h2>
    <div class="fields"><label class="full">${kind === "attribute" ? "Attribute" : "Transformation"}<select required autofocus>
      <option value="">Choose ${kind === "attribute" ? "an attribute" : "a transformation"}</option>
      ${items.map(a => `<option value="${e(a.id)}">${e(a.name)}</option>`).join("")}
    </select></label></div>
    <div class="actions"><button value="cancel" formnovalidate>Cancel</button>
      <button class="primary" value="continue">Continue</button></div>
  </form>`;
  dialog.addEventListener("close", () => {
    const id = dialog.querySelector("select").value;
    dialog.remove();
    if (dialog.returnValue !== "continue") return;
    const record = getItems().find(item => item.id === id);
    if (record) editCreation(kind, record, refresh);
  }, { once: true });
  app.append(dialog);
  dialog.showModal();
}

function editCreation(kind, record, refresh) {
  const race = kind === "race";
  const attribute = kind === "attribute";
  const key = { race: "races", attribute: "attributes", transformation: "forms" }[kind];
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "edit-creation-title");
  dialog.innerHTML = `<form>
    <h2 id="edit-creation-title">Edit ${kind}</h2>
    <div class="fields">
      <label>Name<input name="name" maxlength="${race ? 80 : 100}" value="${e(record.name)}" required autofocus></label>
      ${attribute ? `<label>Category<select name="category"><option value="">Uncategorized</option>
        ${state.categories.map(c => `<option value="${e(c.id)}">${e(c.name)}</option>`).join("")}</select></label>` : ""}
      <label class="full">Description<textarea name="description" maxlength="4000">${e(record.description || "")}</textarea></label>
    </div>
    <div class="actions"><button type="button" data-cancel-edit>Cancel</button><button type="submit" class="primary">Save ${kind}</button></div>
  </form>`;
  const form = dialog.querySelector("form");
  const submit = form.querySelector('[type="submit"]');
  if (attribute) form.elements.category.value = record.category;
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.querySelector("[data-cancel-edit]").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => form.elements.name.setCustomValidity(""));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const values = new FormData(form);
    const updated = { ...record, name: values.get("name").trim(), description: values.get("description").trim() };
    if (attribute) updated.category = values.get("category");
    const current = state[key].find(item => race ? item.name === record.name : item.id === record.id);
    if (!current) {
      report("This item is no longer available.");
      return;
    }
    if (!updated.name || duplicateCreation(state[key], updated, current)) {
      form.elements.name.setCustomValidity(updated.name ? "That name already exists here." : "Enter a name.");
      form.elements.name.reportValidity();
      return;
    }
    const next = { ...state, [key]: state[key].map(item => item === current ? updated : item) };
    if (race && record.name !== updated.name) {
      next.characters = state.characters.map(c => characterRaces(c).includes(record.name) ? { ...c, races: [...new Set(characterRaces(c).map(name => name === record.name ? updated.name : name))] } : c);
    }
    submit.disabled = true;
    if (await save(next)) {
      if (race && filters.race === record.name) filters.race = updated.name;
      dialog.close();
      if (dialog.isConnected) refresh();
      report(kind[0].toUpperCase() + kind.slice(1) + " saved.");
    }
    submit.disabled = false;
  });
  app.append(dialog);
  dialog.showModal();
}

const collapsedCreationLists = new Set();
const collapsedCategories = new Set();
const hiddenDescriptionLists = new Set();

function reusableForms() {
  return [...(state.forms ?? [])].sort((a, b) => a.name.localeCompare(b.name));
}

function trackCreationCompletion(key, record) {
  if (key !== "categories" && (key !== "attributes" || !record.category)) return;
  const categoryId = key === "categories" ? record.id : record.category;
  const timerKey = "character-codex-category-start:" + categoryId;
  let started;
  try {
    if (key === "categories") {
      sessionStorage.setItem(timerKey, String(Date.now()));
      return;
    }
    started = sessionStorage.getItem(timerKey);
    if (started === null) return;
    sessionStorage.removeItem(timerKey);
  } catch {
    return;
  }

  const elapsed = Math.max(0, Date.now() - Number(started));
  if (!Number.isFinite(elapsed) || typeof window.clarity !== "function") return;
  const bucket = elapsed < 10_000 ? "0-10s" : elapsed < 30_000 ? "10-30s" : elapsed < 60_000 ? "30-60s" : "60s+";
  window.clarity("set", "time_to_complete", bucket);
  window.clarity("event", "completed");
}

function creations() {
  const stacked = document.documentElement.dataset.creationsVariant === "B";
  const panel = index => stacked ? "" :
    `role="tabpanel" id="creation-panel-${index}" aria-labelledby="creation-tab-${index}"${index ? " hidden" : ""}`;
  const tabs = ["Races", "Timelines/Worlds", "Attributes", "Transformations"];
  app.innerHTML = pageTitle("User-Creations") + `<p class="muted">Create races, timelines/worlds, attributes, and reusable transformations for your characters.</p>
    ${stacked ? "" : `<div class="editor-tabs" role="tablist" aria-label="User creations">
      ${tabs.map((name, i) => `<button type="button" role="tab" id="creation-tab-${i}" aria-selected="${i === 0}" aria-controls="creation-panel-${i}" tabindex="${i === 0 ? 0 : -1}">${name}</button>`).join("")}
    </div>`}
    <section class="panel" ${panel(0)}><div class="section-heading creations-heading"><h2 id="races-heading">Races</h2>
    <button class="danger" id="delete-race" type="button">Delete race</button></div>
    <form id="race-form"><div class="fields"><label>Race name<input name="name" required maxlength="80"></label>
    <label class="full">Description<textarea name="description" maxlength="4000"></textarea></label></div>
    <button class="primary">Create race</button></form>
    <div class="section-heading creations-heading creation-list-heading">
      <button class="category-toggle race-list-toggle" data-creation-disclosure type="button" aria-expanded="${!collapsedCreationLists.has("race-list")}" aria-controls="race-list">Race list</button>
      <button type="button" data-description-toggle aria-controls="race-list">Hide descriptions</button>
    </div><div id="race-list"${collapsedCreationLists.has("race-list") ? " hidden" : ""}></div></section>
    <section class="panel" ${panel(1)}><h2>Timelines/Worlds</h2>
    <form id="world-form"><div class="fields"><label>Timeline/World name<input name="name" required maxlength="100"></label>
    <label class="full">Description<textarea name="description" maxlength="4000"></textarea></label></div>
    <button class="primary">Create timeline/world</button></form>
    <div class="section-heading creations-heading creation-list-heading">
      <button class="category-toggle race-list-toggle" data-creation-disclosure type="button" aria-expanded="${!collapsedCreationLists.has("world-list")}" aria-controls="world-list">Timeline/World list</button>
    </div><div id="world-list"${collapsedCreationLists.has("world-list") ? " hidden" : ""}></div></section>
    <div ${panel(2)}><section class="panel"><h2>Add a category</h2><form id="category-form"><div class="fields">
    <label>Category name<input name="name" required maxlength="80"></label></div><button class="primary">Create category</button></form></section>
    <section class="panel"><h2>Add an attribute</h2><form id="attribute-form"><div class="fields">
    <label>Attribute name<input name="name" required maxlength="100"></label>
    <label>Category<select name="category"><option value="">Uncategorized</option></select></label>
    <label class="full">Description<textarea name="description" maxlength="4000"></textarea></label></div>
    <button class="primary">Create attribute</button></form></section>
    <section class="panel"><div class="section-heading creations-heading"><h2>Attributes</h2>
    <div class="creation-actions"><button type="button" data-description-toggle aria-controls="groups">Hide descriptions</button><button class="danger" id="delete-creation" type="button">Delete attribute or category</button></div></div><div class="fields"><label class="search"><span aria-hidden="true">⌕</span>
    <input type="search" id="attribute-query" aria-label="Search attributes" placeholder="Search attributes…"></label></div><div id="groups"></div></section></div>
    <section class="panel" ${panel(3)}>
      <div class="section-heading creations-heading"><h2>Transformations</h2>
        <div class="creation-actions"><button type="button" data-description-toggle aria-controls="reusable-form-list">Hide descriptions</button><button class="danger" id="delete-reusable-form" type="button">Delete transformation</button></div>
      </div>
      <form id="reusable-form"><div class="fields">
        <label>Form name<input name="name" required maxlength="100"></label>
        <label class="full">Description<textarea name="description" maxlength="4000"></textarea></label>
      </div><button class="primary">Create transformation</button></form>
      <section class="event"><div class="section-heading creations-heading"><h3>Transformation list</h3>
        <button type="button" id="edit-reusable-form" aria-label="Edit a transformation">Edit</button></div>
        <div id="reusable-form-list"></div>
      </section>
    </section>`;
  if (!stacked) bindTabs(app);
  const search = document.querySelector("#attribute-query");
  const categoryForm = document.querySelector("#category-form");
  const attributeForm = document.querySelector("#attribute-form");
  const deleteCreation = document.querySelector("#delete-creation");
  app.querySelectorAll("[data-description-toggle]").forEach(button => {
    const id = button.getAttribute("aria-controls");
    const list = document.getElementById(id);
    function update() {
      const hidden = hiddenDescriptionLists.has(id);
      list.classList.toggle("descriptions-hidden", hidden);
      button.textContent = hidden ? "Show descriptions" : "Hide descriptions";
    }
    button.addEventListener("click", () => {
      if (hiddenDescriptionLists.has(id)) hiddenDescriptionLists.delete(id);
      else hiddenDescriptionLists.add(id);
      update();
    });
    update();
  });
  function groups() {
    const categorySelect = attributeForm.elements.category;
    const selected = categorySelect.value;
    categorySelect.innerHTML = '<option value="">Uncategorized</option>' + state.categories.map(c =>
      `<option value="${e(c.id)}">${e(c.name)}</option>`).join("");
    categorySelect.value = state.categories.some(c => c.id === selected) ? selected : "";
    deleteCreation.disabled = !state.attributes.length && !state.categories.length;
    const term = search.value.trim().toLocaleLowerCase();
    const markup = [...state.categories, { id: "", name: "Uncategorized" }].map(c => {
      const items = state.attributes.filter(a => a.category === c.id &&
        [a.name, a.description, c.name].some(value => value.toLocaleLowerCase().includes(term)));
      if (term && !items.length) return "";
      const label = c.id ? "Edit a " + c.name + " attribute" : "Edit an uncategorized attribute";
      const expanded = !!term || !collapsedCategories.has(c.id);
      const panelId = "category-items-" + encodeURIComponent(c.id);
      return `<section class="event"><div class="section-heading creations-heading">
        <h3><button class="category-toggle" type="button" data-toggle-category="${e(c.id)}" aria-expanded="${expanded}" aria-controls="${e(panelId)}">${e(c.name)}</button></h3>
        ${items.length ? `<button type="button" data-edit-category-attribute="${e(c.id)}" aria-label="${e(label)}">Edit</button>` : ""}
        </div><div id="${e(panelId)}"${expanded ? "" : " hidden"}>${items.length ? items.map(a => `<div class="creation-row"><div class="attribute-copy"><strong>${e(a.name)}</strong>
        ${a.description ? `<p class="attribute-description"><span aria-hidden="true">·</span>${e(a.description)}</p>` : ""}</div></div>`).join("") : empty("No attributes in this category.")}</div></section>`;
    }).join("");
    document.querySelector("#groups").innerHTML = markup || empty("No attributes match your search.");
  }
  app.querySelectorAll("[data-creation-disclosure]").forEach(button => {
    const id = button.getAttribute("aria-controls");
    const list = document.getElementById(id);
    button.addEventListener("click", () => {
      const collapse = !list.hidden;
      if (collapse) collapsedCreationLists.add(id);
      else collapsedCreationLists.delete(id);
      button.setAttribute("aria-expanded", String(!collapse));
      list.hidden = collapse;
    });
  });
  const raceForm = document.querySelector("#race-form");
  const deleteRace = document.querySelector("#delete-race");
  function showRaces() {
    deleteRace.disabled = !state.races.length;
    const races = [...state.races].sort((a, b) => a.name.localeCompare(b.name));
    document.querySelector("#race-list").innerHTML = races.length ? races.map(r =>
      `<div class="creation-row"><p><strong>${e(r.name)}</strong>${r.description ? `<span class="race-description"> · ${e(r.description)}</span>` : ""}</p>
        <button type="button" data-edit-race="${e(r.name)}" aria-label="Edit race ${e(r.name)}">Edit</button></div>`).join("") :
      empty("No races created yet.");
  }
  function bind(form, key, makeRecord, created, refresh = () => {
    search.value = "";
    groups();
  }) {
    form.addEventListener("input", () => form.elements.name.setCustomValidity(""));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const values = new FormData(form);
      const name = values.get("name").trim();
      const record = makeRecord(values, name);
      if (!name || duplicateCreation(state[key] ?? [], record)) {
        form.elements.name.setCustomValidity(!name ? "Enter a name." : "That name already exists here.");
        form.elements.name.reportValidity();
        return;
      }
      if (await save({ ...state, [key]: [...(state[key] ?? []), record] })) {
        trackCreationCompletion(key, record);
        form.reset();
        refresh();
        report(created);
        const exercise = firstEntryDraft?.exercise;
        if (!form.isConnected || !exercise) return;
        if (exercise.kind === "race" && key === "races" && exercise.stage === "create") {
          Object.assign(exercise, { stage: "return", value: record.name });
        } else if (exercise.kind === "attribute" && key === "categories" && exercise.stage === "create") {
          Object.assign(exercise, { stage: "attribute", categoryId: record.id });
        } else if (exercise.kind === "attribute" && key === "attributes" && exercise.stage === "attribute" &&
            record.category === exercise.categoryId) {
          Object.assign(exercise, { stage: "return", value: record.id });
        } else return;
        creationWalkthrough();
      }
    });
  }
  bind(raceForm, "races", (values, name) => ({ name, description: values.get("description").trim() }), "Race created.", showRaces);
  showRaces();
  const worldList = document.querySelector("#world-list");
  function showWorlds() {
    const worlds = archiveWorlds();
    worldList.innerHTML = worlds.length ? worlds.map(world =>
      `<div class="event"><strong>${e(world.name)}</strong>${world.description ? `<p>${e(world.description)}</p>` : ""}</div>`).join("") :
      empty("No timelines/worlds created yet.");
  }
  bind(document.querySelector("#world-form"), "worlds",
    (values, name) => ({ id: uid(), name, description: values.get("description").trim() }),
    "Timeline/world created.", showWorlds);
  showWorlds();
  const formList = app.querySelector("#reusable-form-list");
  const deleteForm = app.querySelector("#delete-reusable-form");
  const editForm = app.querySelector("#edit-reusable-form");
  const reusableForm = app.querySelector("#reusable-form");
  function showForms() {
    const forms = reusableForms();
    deleteForm.disabled = !forms.length;
    editForm.hidden = !forms.length;
    formList.innerHTML = forms.length ? forms.map(entry =>
      `<div class="creation-row"><div class="attribute-copy"><strong>${e(entry.name)}</strong>
        ${entry.description ? `<p class="attribute-description"><span aria-hidden="true">·</span>${e(entry.description)}</p>` : ""}</div></div>`).join("") :
      empty("No reusable transformations yet.");
  }
  bind(reusableForm, "forms",
    (values, name) => ({ id: uid(), name, description: values.get("description").trim() }),
    "Transformation created.", showForms);
  showForms();
  deleteForm.addEventListener("click", () => chooseCreationToDelete(deleteForm, () => {
    showForms();
    (deleteForm.disabled ? reusableForm.elements.name : deleteForm).focus();
  }, "transformation"));
  editForm.addEventListener("click", () => chooseCreationToEdit("transformation", "Edit a transformation", reusableForms, () => {
    showForms();
    editForm.focus();
  }));
  deleteRace.addEventListener("click", () => chooseCreationToDelete(deleteRace, () => {
    showRaces();
    (deleteRace.disabled ? raceForm.elements.name : deleteRace).focus();
  }, "race"));
  bind(categoryForm, "categories", (_, name) => ({ id: uid(), name }), "Category created.");
  bind(attributeForm, "attributes", (values, name) => ({
    id: uid(), name, category: values.get("category"), description: values.get("description").trim()
  }), "Attribute created.");
  deleteCreation.addEventListener("click", () => chooseCreationToDelete(deleteCreation, () => {
    groups();
    (deleteCreation.disabled ? search : deleteCreation).focus();
  }));
  document.querySelector("#race-list").addEventListener("click", event => {
    const button = event.target.closest("[data-edit-race]");
    const record = state.races.find(r => r.name === button?.dataset.editRace);
    if (record) editCreation("race", record, () => {
      showRaces();
      raceForm.elements.name.focus();
    });
  });
  document.querySelector("#groups").addEventListener("click", event => {
    const toggle = event.target.closest("[data-toggle-category]");
    if (toggle) {
      const expanded = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(expanded));
      document.getElementById(toggle.getAttribute("aria-controls")).hidden = !expanded;
      if (!search.value.trim()) {
        const id = toggle.dataset.toggleCategory;
        if (expanded) collapsedCategories.delete(id);
        else collapsedCategories.add(id);
      }
      return;
    }
    const button = event.target.closest("[data-edit-category-attribute]");
    if (!button) return;
    const id = button.dataset.editCategoryAttribute;
    const name = state.categories.find(c => c.id === id)?.name || "Uncategorized";
    chooseCreationToEdit("attribute", "Edit an attribute in " + name, () => state.attributes.filter(a => a.category === id), () => {
      groups();
      search.focus();
    });
  });
  search.addEventListener("input", groups);
  groups();
  creationWalkthrough();
}

function archiveHasData(archive) {
  return !!(archive.characters.length || archive.attributes.length || archive.races.length || archive.worlds?.length || archive.forms?.length ||
    JSON.stringify(archive.categories) !== JSON.stringify(initial.categories));
}

async function exportArchive(archive, profile) {
  const backup = structuredClone({ format: "character-codex", version: 1, archive, profile });
  async function portableImage(source) {
    if (!source.startsWith("/api/image/")) return source;
    const response = await fetch(source);
    if (!response.ok) throw new Error("An image could not be downloaded. Try exporting again.");
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("An image could not be read."));
      reader.readAsDataURL(blob);
    });
  }
  backup.profile.avatar = await portableImage(backup.profile.avatar);
  for (const character of backup.archive.characters) {
    character.image = await portableImage(character.image);
    character.gallery = await Promise.all(character.gallery.map(portableImage));
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "character-codex-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function validBrowserBackup({ archive, profile }) {
  const strings = (record, keys) => !!record && keys.every(key => typeof record[key] === "string");
  const list = (items, test) => Array.isArray(items) && items.every(test);
  const text = value => typeof value === "string";
  const image = value => typeof value === "string" &&
    (value === "" || /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/]+={0,2}$/i.test(value));
  const entry = record => strings(record, ["name", "description"]);
  return strings(profile, ["name", "bio"]) && image(profile.avatar) &&
    list(archive.characters, c => strings(c, ["id", "name", "age", "birthday", "bio"]) &&
      image(c.image) && list(c.gallery, image) && list(c.galleryCaptions ?? [], text) &&
      list(c.aliases ?? (c.alias ? [c.alias] : []), text) &&
      list(c.races ?? (c.race ? [c.race] : []), text) &&
      list(c.attributes, text) &&
      list(c.events, event => strings(event, ["title", "date", "description"])) &&
      list(c.relationships ?? [], relation => strings(relation, ["name", "relation"])) &&
      list(c.transformations ?? [], entry)) &&
    list(archive.races ?? [], race => strings(race, ["name"]) && text(race.description ?? "")) &&
    list(archive.categories, category => strings(category, ["id", "name"])) &&
    list(archive.attributes, attribute => entry(attribute) && strings(attribute, ["id", "category"])) &&
    list(archive.worlds ?? [], world => entry(world) && strings(world, ["id"])) &&
    list(archive.forms ?? [], form => entry(form) && strings(form, ["id"]));
}

function bindArchiveImport(trigger) {
  trigger.addEventListener("click", () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "archive-import-title");
    dialog.innerHTML = `<form class="stack">
      <h2 id="archive-import-title">Import archive</h2>
      <p>Choose a JSON backup exported from The Character Codex. Importing replaces your current profile and archive with the contents of the backup. Export your current archive first if you want to keep a copy.</p>
      <label>Backup file<input type="file" accept=".json,application/json" required></label>
      <p role="alert" hidden></p>
      <div class="actions">
        <button class="primary" type="submit">Replace profile and archive</button>
        <button type="button" data-cancel>Cancel</button>
      </div>
    </form>`;
    const form = dialog.querySelector("form");
    const input = form.querySelector("input");
    const submit = form.querySelector('[type="submit"]');
    const cancel = form.querySelector("[data-cancel]");
    const error = form.querySelector('[role="alert"]');
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => {
      if (submit.disabled) event.preventDefault();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus();
    }, { once: true });
    input.addEventListener("change", () => { error.hidden = true; });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const [file] = input.files;
      if (!file || submit.disabled) return;
      input.disabled = submit.disabled = cancel.disabled = true;
      error.hidden = true;
      try {
        if (file.size > 24_000_000) throw new Error("Choose a backup under 24 MB.");
        let backup;
        try {
          backup = JSON.parse(await file.text());
        } catch {
          throw new Error("This file could not be read as JSON.");
        }
        if (backup?.format !== "character-codex" || backup.version !== 1 ||
            !backup.archive || !backup.profile) {
          throw new Error("Choose a JSON backup exported from The Character Codex.");
        }
        if (cloudStatus === "local") {
          if (!validBrowserBackup(backup)) throw new Error("The backup contains invalid archive data.");
          backup.archive = { ...structuredClone(initial), ...backup.archive };
        }
        if (!await save(backup.archive, backup.profile)) {
          throw new Error(status.textContent || "The backup could not be imported.");
        }
        dialog.close();
        if (trigger.isConnected) {
          render();
          app.querySelector("#import-archive").focus();
        }
        report("Profile and archive imported.");
      } catch (failure) {
        error.textContent = failure.message;
        error.hidden = false;
      } finally {
        input.disabled = submit.disabled = cancel.disabled = false;
      }
    });
    app.append(dialog);
    dialog.showModal();
  });
}

function accountPage() {
  const ready = cloudStatus === "ready";
  const local = cloudStatus === "local";
  const canManageBackup = ready || local;
  const hasBrowserData = archiveHasData(browserArchive);
  app.innerHTML = pageTitle(ready ? "My account" : "Guest workspace") + `
    ${canManageBackup ? `<section class="panel"><h2>Profile</h2>
      <form id="account-profile">
        <div class="gallery"><img id="avatar-preview" alt="Profile avatar"><button type="button" id="remove-avatar">Remove avatar</button></div>
        <div class="fields">
          <label>Display name<input name="displayName" maxlength="100" value="${e(profileData.name)}"></label>
          <label>Avatar<input type="file" name="avatar" accept="image/jpeg,image/png,image/webp,image/gif"></label>
          <label class="full">Bio<textarea name="bio" maxlength="4000">${e(profileData.bio)}</textarea></label>
        </div>
        <button class="primary">Save profile</button>
      </form></section>` : ""}
    <section class="panel" aria-labelledby="appearance-title">
      <h2 id="appearance-title">Appearance</h2>
      <label class="theme-setting"><input id="dark-mode" type="checkbox" role="switch"> Dark mode</label>
    </section>
    ${newUserPreview ? "" : `<section class="panel"><h2>New user preview</h2>
      <p>Try the site with an empty archive in a separate tab.</p>
      <a class="button" href="?preview=new-user#characters" target="_blank" rel="noopener">Preview as new user</a>
    </section>
    <section class="panel"><h2>Archive backup</h2>
      <p>${ready ? "Your archive is saved to your account. Export a JSON backup of your profile, characters, custom creations, and images, or import a Codex backup to restore them." : local ? "Export a JSON backup or import a Codex backup. Your profile and archive are saved in this browser." : "Download a JSON copy of your browser archive."}</p>
      <div class="actions">
        ${canManageBackup ? '<button id="export-account">Export archive</button>' : ""}
        ${canManageBackup ? '<button type="button" id="import-archive">Import archive</button>' : ""}
        ${ready && hasBrowserData ? '<button id="import-browser">Import from this browser</button>' : ""}
        ${hasBrowserData && cloudStatus !== "local" ? '<button id="export-browser">Export browser archive</button>' : ""}
      </div>
      ${ready && hasBrowserData ? '<p class="muted">Import copies this browser’s characters and custom creations into an empty account archive. Your browser copy stays available as a backup.</p>' : ""}
    </section>`}`;

  const darkMode = app.querySelector("#dark-mode");
  darkMode.checked = document.documentElement.dataset.theme === "dark";
  darkMode.addEventListener("change", () => {
    const theme = darkMode.checked ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    try {
      if (!newUserPreview) localStorage.setItem("character-codex-theme", theme);
    } catch {
      report("The theme changed for this visit. Your browser couldn’t save the preference.");
    }
  });

  function bindExport(selector, getData) {
    const button = app.querySelector(selector);
    button?.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await exportArchive(...getData());
        report("Archive exported.");
      } catch (error) {
        report(error.message || "Export failed.");
      } finally {
        button.disabled = false;
      }
    });
  }
  bindExport("#export-account", () => [state, profileData]);
  bindExport("#export-browser", () => [browserArchive, { name: "", bio: "", avatar: "" }]);
  const archiveImport = app.querySelector("#import-archive");
  if (archiveImport) bindArchiveImport(archiveImport);

  const importButton = app.querySelector("#import-browser");
  if (importButton) {
    importButton.disabled = archiveHasData(state);
    importButton.addEventListener("click", async () => {
      if (archiveHasData(state)) return;
      importButton.disabled = true;
      if (await save(browserArchive)) report("Browser archive imported.");
      importButton.disabled = archiveHasData(state);
    });
  }

  const form = app.querySelector("#account-profile");
  if (!form) return;
  let avatar = profileData.avatar;
  const avatarInput = form.elements.avatar;
  const avatarPreview = form.querySelector("#avatar-preview");
  const removeAvatar = form.querySelector("#remove-avatar");
  const submit = form.querySelector('button:not([type])');
  function showAvatar() {
    avatarPreview.hidden = removeAvatar.hidden = !avatar;
    if (avatar) avatarPreview.src = avatar;
    else avatarPreview.removeAttribute("src");
  }
  showAvatar();
  removeAvatar.addEventListener("click", () => {
    avatar = "";
    showAvatar();
  });
  avatarInput.addEventListener("change", async () => {
    const [file] = avatarInput.files;
    if (!file) return;
    avatarInput.disabled = submit.disabled = removeAvatar.disabled = true;
    try {
      const image = await imageFile(file, false, form, "avatar");
      if (image) avatar = image;
      if (form.isConnected) showAvatar();
    } catch (error) {
      if (form.isConnected) report(error.message);
    } finally {
      avatarInput.value = "";
      avatarInput.disabled = submit.disabled = removeAvatar.disabled = false;
      if (form.isConnected) avatarInput.focus();
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const values = new FormData(form);
    submit.disabled = avatarInput.disabled = removeAvatar.disabled = true;
    if (await save(state, { name: values.get("displayName").trim(), bio: values.get("bio").trim(), avatar })) {
      avatar = profileData.avatar;
      showAvatar();
      report("Profile saved.");
    }
    submit.disabled = avatarInput.disabled = removeAvatar.disabled = false;
  });
}

function render() {
  const [route, id] = location.hash.slice(1).split("/");
  const character = state.characters.find(c => encodeURIComponent(c.id) === id);
  app.querySelector(".crop-dialog[open]")?.close();
  app.replaceChildren();
  document.querySelectorAll("nav a").forEach(link => link.removeAttribute("aria-current"));
  if (route === "creations") document.querySelector("#nav-creations").setAttribute("aria-current", "page");
  else if (route !== "workspace") document.querySelector("#nav-characters").setAttribute("aria-current", "page");

  if (cloudStatus === "loading") {
    app.innerHTML = '<h1>Loading your archive</h1>';
  } else if (route === "workspace") {
    accountPage();
  } else if (cloudStatus === "signed-out" || cloudStatus === "error") {
    app.innerHTML = `<h1>${cloudStatus === "signed-out" ? "Sign in to The Character Codex" : "Cloud archive unavailable"}</h1>
      <p>${cloudStatus === "signed-out" ? '<a class="button" href="/signin-with-chatgpt?return_to=%2F" target="_top">Sign in with ChatGPT</a>' : "Reload the page to try again."}</p>`;
  } else if (route === "new" && firstEntryDraft) {
    app.append(...firstEntryDraft.nodes);
    firstEntryDraft.resume();
  } else if (route === "new") editor();
  else if (route === "edit" && character) editor(character);
  else if (route === "character" && character) profile(character);
  else if (route === "creations") creations();
  else if (route === "edit" || route === "character") {
    app.innerHTML = pageTitle("Character unavailable") + empty("This character could not be found in this workspace.");
  } else list();
  const heading = app.querySelector("h1");
  const pageName = heading.textContent || heading.querySelector("img").alt;
  document.title = pageName === "The Character Codex" ? pageName : pageName + " | The Character Codex";
}
function focusPage() {
  window.scrollTo(0, 0);
  const heading = app.querySelector("h1");
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}
function changeRoute(hash) {
  history.pushState(null, "", hash);
  render();
  focusPage();
}
function openGalleryViewer(preview) {
  const thumbnails = [...preview.closest(".gallery").querySelectorAll("[data-preview-image] img")];
  let index = thumbnails.indexOf(preview.querySelector("img"));
  if (index < 0) return;
  const dialog = document.createElement("dialog");
  dialog.className = "gallery-viewer";
  dialog.setAttribute("aria-label", "Gallery image viewer");
  dialog.innerHTML = `<img alt="">
    <p class="gallery-viewer-caption" hidden></p>
    <div class="gallery-viewer-controls">
      ${thumbnails.length > 1 ? `<button type="button" data-step="-1" aria-label="Previous image">←</button>
      <span role="status"></span><button type="button" data-step="1" aria-label="Next image">→</button>` : ""}
      <button type="button" data-close-image autofocus>Close image</button>
    </div>`;
  const image = dialog.querySelector("img");
  const counter = dialog.querySelector('[role="status"]');
  const caption = dialog.querySelector(".gallery-viewer-caption");
  function showImage(step) {
    index = (index + step + thumbnails.length) % thumbnails.length;
    image.src = thumbnails[index].src;
    image.alt = thumbnails[index].alt;
    caption.textContent = thumbnails[index].closest("[data-preview-image]").dataset.caption || "";
    caption.hidden = !caption.textContent.trim();
    if (counter) counter.textContent = (index + 1) + " of " + thumbnails.length;
  }
  showImage(0);
  dialog.querySelectorAll("[data-step]").forEach(button => {
    button.addEventListener("click", () => showImage(Number(button.dataset.step)));
  });
  dialog.addEventListener("keydown", event => {
    if (!counter || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    showImage(event.key === "ArrowLeft" ? -1 : 1);
  });
  dialog.querySelector("[data-close-image]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (preview.isConnected) preview.focus();
  }, { once: true });
  app.append(dialog);
  dialog.showModal();
}

document.addEventListener("click", event => {
  const racePicker = app.querySelector(".race-picker[open]");
  if (racePicker && !racePicker.contains(event.target)) racePicker.open = false;
}, true);

app.addEventListener("click", event => {
  if (event.target.closest('[data-action="new"]')) changeRoute("#new");
  const deletion = event.target.closest("[data-delete-kind]");
  if (deletion) confirmDelete(deletion.dataset.deleteKind, deletion.dataset.deleteId);
  const preview = event.target.closest("[data-preview-image]");
  if (preview) openGalleryViewer(preview);
});
window.addEventListener("hashchange", () => {
  report("");
  render();
  focusPage();
});
const headerAvatar = document.querySelector("#workspace-avatar");
headerAvatar.addEventListener("load", () => { headerAvatar.hidden = false; });
headerAvatar.addEventListener("error", () => { headerAvatar.hidden = true; });
document.querySelector("#new-user-banner").hidden = !newUserPreview;
render();
loadAccount();
