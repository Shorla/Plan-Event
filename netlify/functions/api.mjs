import { getStore } from "@netlify/blobs";

export const config = { path: ["/api/events", "/api/events/:id"] };

const clean = (v, max = 60) => String(v ?? "").trim().slice(0, max);
const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const reply = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const newAct = (name, day, items = []) => ({ id: uid(), name, day, items: items.map(n => ({ id: uid(), name: n, by: "" })) });

const GUEST_WEEK = [
  ["Pencil painting at the beach", ["Regular pencils", "Coloured pencils", "Drawing books", "Snacks"]],
  ["Football or other sport", ["Water", "Ball", "Venue"]],
  ["Get-together: getting to know each other", ["Host and question organiser", "Potluck dish 1", "Potluck dish 2", "Potluck dish 3", "Snacks"]],
  ["Hangout: cards, charades and more", ["Card games", "Charades prompts", "Snacks"]],
  ["Electronic games evening", ["PS4 or other console", "Games and controllers", "TV or screen", "Snacks"]],
  ["Dance party, karaoke and presentations", ["Song playlist", "Mic", "Speaker"]],
];

// One small change at a time, so two people ticking together don't wipe each other out.
function apply(ev, op) {
  const act = ev.acts.find(a => a.id === op.act);
  const item = act?.items.find(i => i.id === op.item);
  const name = clean(op.name);
  if (op.type === "claim" && item && name) {
    if (item.by && item.by !== name) return `${item.by} already has that one.`;
    item.by = name;
  } else if (op.type === "unclaim" && item) item.by = "";
  else if (op.type === "move" && act && Number.isInteger(op.day) && op.day >= 0 && op.day < ev.days) act.day = op.day;
  else if (op.type === "addItem" && act && name && act.items.length < 50) act.items.push({ id: uid(), name, by: "" });
  else if (op.type === "addAct" && name && ev.acts.length < 60) ev.acts.push(newAct(name, 0));
  else if (op.type === "removeItem" && item) act.items = act.items.filter(i => i !== item);
  else if (op.type === "removeAct" && act) ev.acts = ev.acts.filter(a => a !== act);
  else return "That change did not work. It may have been removed already.";
}

export default async (req, context) => {
  const store = getStore({ name: "events", consistency: "strong" });
  const { id } = context.params;
  let body = {};
  if (req.method === "POST") {
    try { body = (await req.json()) || {}; } catch { return reply({ error: "Bad request" }, 400); }
  }

  if (!id) {
    if (req.method !== "POST") return reply({ error: "Not found" }, 404);
    const days = Math.min(31, Math.max(1, parseInt(body.days) || 7));
    const acts = body.template ? GUEST_WEEK.map(([n, items], i) => newAct(n, Math.min(i, days - 1), items)) : [];
    const newId = uid();
    await store.setJSON(newId, { title: clean(body.title) || "Our event", start: clean(body.start, 10), days, acts });
    return reply({ id: newId }, 201);
  }

  // If someone else saved in between, read again and redo our change.
  for (let attempt = 0; attempt < 6; attempt++) {
    const found = await store.getWithMetadata(id, { type: "json" });
    if (!found) return reply({ error: "We can't find that event. Check the link." }, 404);
    if (req.method !== "POST") return reply(found.data);
    const problem = apply(found.data, body);
    if (problem) return reply({ error: problem }, 409);
    const { modified } = await store.setJSON(id, found.data, { onlyIfMatch: found.etag });
    if (modified) return reply(found.data);
  }
  return reply({ error: "Lots of people are saving at once. Please try again." }, 503);
};
