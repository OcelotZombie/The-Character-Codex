const mediaPath = /^\/api\/image\/([a-f0-9]{64})$/;
const inlineImage = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+=*)$/;
const noCache = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function json(data, status = 200) {
  return Response.json(data, { status, headers: noCache });
}
function bytes(base64) {
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}
function invalid() {
  throw new RangeError("The archive contains an unsupported value or exceeds the storage limit.");
}
function str(value, limit) {
  if (typeof value !== "string" || value.length > limit) invalid();
  return value;
}
function rows(value, limit, map) {
  if (!Array.isArray(value) || value.length > limit) invalid();
  return value.map(map);
}

// Validate and project the browser's records before saving them.
function prepare(data) {
  const pending = [];
  function image(target, key) {
    const source = str(target[key], 2_000_000);
    if (!source || mediaPath.test(source)) return;
    const match = inlineImage.exec(source);
    if (!match) invalid();
    pending.push({ target, key, match });
  }
  const profile = {
    name: str(data?.profile?.name, 100),
    bio: str(data.profile.bio, 4000),
    avatar: data.profile.avatar
  };
  image(profile, "avatar");
  const archive = {
    characters: rows(data.archive?.characters, 3000, c => {
      const character = {
        id: str(c?.id, 100), name: str(c.name, 100), aliases: [...new Set(rows(c.aliases ?? (c.alias ? [c.alias] : []), 20, alias => str(alias, 100)))],
        races: [...new Set(rows(c.races ?? (c.race ? [c.race] : []), 3000, name => str(name, 80)))], age: str(c.age, 100), birthday: str(c.birthday, 80),
        bio: str(c.bio, 40000), updated: Number.isFinite(c.updated) ? c.updated : 0,
        image: c.image, gallery: rows(c.gallery, 8, value => value),
        worldId: str(c.worldId ?? "", 100),
        attributes: rows(c.attributes, 3000, value => str(value, 100)),
        relationships: rows(c.relationships ?? [], 100, r => ({
          characterId: str(r?.characterId, 100), name: str(r.name, 100), relation: str(r.relation, 300)
        })),
        transformations: rows(c.transformations ?? [], 100, form => ({
          formId: str(form?.formId ?? "", 100), name: str(form?.name, 100), description: str(form.description, 4000)
        })),
        events: rows(c.events, 1000, event => ({
          date: str(event?.date, 80), title: str(event.title, 140), description: str(event.description, 5000)
        }))
      };
      const captions = rows(c.galleryCaptions ?? [], 8, value => str(value, 200));
      character.galleryCaptions = character.gallery.map((_, index) => captions[index] || "");
      image(character, "image");
      character.gallery.forEach((_, index) => image(character.gallery, index));
      return character;
    }),
    races: rows(data.archive.races, 3000, r => ({ name: str(r?.name, 80), description: str(r.description ?? "", 4000) })),
    worlds: rows(data.archive.worlds ?? [], 3000, world => ({
      id: str(world?.id, 100), name: str(world.name, 100), description: str(world.description, 4000)
    })),
    forms: rows(data.archive.forms ?? [], 3000, form => ({
      id: str(form?.id, 100), name: str(form.name, 100), description: str(form.description, 4000)
    })),
    categories: rows(data.archive.categories, 3000, c => ({ id: str(c?.id, 100), name: str(c.name, 80) })),
    attributes: rows(data.archive.attributes, 3000, a => ({
      id: str(a?.id, 100), name: str(a.name, 100), category: str(a.category, 100), description: str(a.description, 4000)
    }))
  };
  return { archive, profile, pending };
}

async function storeImages(pending, bucket, owner) {
  for (const { target, key, match } of pending) {
    const body = bytes(match[2]);
    const signature = String.fromCharCode(...body.slice(0, 12));
    const valid = match[1] === "webp" ? signature.startsWith("RIFF") && signature.slice(8) === "WEBP" :
      match[1] === "png" ? signature.startsWith("\x89PNG\r\n\x1a\n") :
      body[0] === 255 && body[1] === 216 && body[2] === 255;
    if (!valid) invalid();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
    const hash = [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
    const path = owner + "/" + hash;
    if (!await bucket.head(path)) {
      await bucket.put(path, body, { httpMetadata: { contentType: "image/" + match[1] } });
    }
    target[key] = "/api/image/" + hash;
  }
}

async function account(request, env, owner) {
  if (request.method === "GET") {
    const record = await env.DB.prepare("SELECT revision, data FROM codex_accounts WHERE user_id = ?").bind(owner).first();
    return json(record ? { revision: record.revision, ...JSON.parse(record.data) } : { revision: 0 });
  }
  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  const origin = request.headers.get("Origin");
  if (!origin || origin !== new URL(request.url).origin ||
      request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
    return json({ error: "The request must come from The Character Codex." }, 403);
  }
  const maxRequestBytes = 24_000_000;
  if (Number(request.headers.get("Content-Length")) > maxRequestBytes) {
    return json({ error: "This upload exceeds 24 MB." }, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "Missing archive." }, 400);
  const decoder = new TextDecoder();
  let input = "", total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxRequestBytes) {
      await reader.cancel();
      return json({ error: "This upload exceeds 24 MB." }, 413);
    }
    input += decoder.decode(value, { stream: true });
  }
  input += decoder.decode();
  try {
    const data = JSON.parse(input);
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0) invalid();
    const { archive, profile, pending } = prepare(data);
    const current = await env.DB.prepare("SELECT revision FROM codex_accounts WHERE user_id = ?").bind(owner).first();
    if ((current?.revision ?? 0) !== data.revision) return conflict();
    await storeImages(pending, env.BUCKET, owner);
    const serialized = JSON.stringify({ archive, profile });
    if (new TextEncoder().encode(serialized).length > 1_800_000) invalid();
    const result = data.revision === 0 ?
      await env.DB.prepare("INSERT INTO codex_accounts (user_id, revision, data) VALUES (?, 1, ?) ON CONFLICT(user_id) DO NOTHING").bind(owner, serialized).run() :
      await env.DB.prepare("UPDATE codex_accounts SET data = ?, revision = revision + 1 WHERE user_id = ? AND revision = ?").bind(serialized, owner, data.revision).run();
    return result.meta.changes ? json({ revision: data.revision + 1, archive, profile }) : conflict();
  } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError || error instanceof TypeError) {
      return json({ error: "The archive contains an unsupported value or exceeds the storage limit." }, 400);
    }
    throw error;
  }
}

function conflict() {
  return json({ error: "Your account changed in another tab or device. Reload before saving again." }, 409);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) {
      const identity = request.headers.get("oai-authenticated-user-id");
      if (!identity) return json({ error: "Sign in to access your account." }, 401);
      const owner = encodeURIComponent(identity);
      try {
        if (pathname === "/api/account") return await account(request, env, owner);
        const image = mediaPath.exec(pathname);
        if (image && request.method === "GET") {
          const object = await env.BUCKET.get(owner + "/" + image[1]);
          return object ? new Response(object.body, { headers: {
            ...noCache, "Content-Type": object.httpMetadata.contentType
          } }) : json({ error: "Image not found." }, 404);
        }
        return json({ error: "Not found." }, 404);
      } catch (error) {
        console.error("Codex storage request failed", error);
        return json({ error: "Cloud storage is temporarily unavailable. Try again shortly." }, 503);
      }
    }
    const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : null;
    if (!asset) return new Response("Not found", { status: 404 });
    return new Response(asset.type.startsWith("text/") ? asset.body : bytes(asset.body), {
      headers: { "Content-Type": asset.type, ...noCache }
    });
  }
};
