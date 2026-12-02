import { evalCondition } from "./story.js?v=r16.4.1";
import { chapterNum } from "./save.js?v=r16.4.1";

/** Companion tutorial and any objective marked side/tutorial stay off the main HUD. */
export function isSideObjective(o) {
  if (!o) return false;
  if (o.side === true || o.optional === true || o.track === "side" || o.track === "optional" || o.kind === "side") return true;
  if (o.quest && /^q_companion|tutorial/i.test(o.quest)) return true;
  const t = String(o.text || o.id || "");
  if (/^optional\b|companion tutorial|feed wraith/i.test(t)) return true;
  return false;
}

export function isObjectiveComplete(o, ctx) {
  if (!o) return true;
  if (o._forceDone || o._priorChapter) return true;
  if (o.completeWhen) return !!evalCondition(o.completeWhen, ctx);
  return false;
}

export function isObjectiveStarted(o, ctx) {
  if (!o) return false;
  if (o.startWhen && !evalCondition(o.startWhen, ctx)) return false;
  return true;
}

export function flagsOf(when) {
  const out = [];
  const walk = (w) => {
    if (!w) return;
    if (Array.isArray(w)) return w.forEach(walk);
    if (typeof w === "string") return out.push(w);
    if (typeof w === "object") {
      if (w.flag) out.push(w.flag);
      for (const k of ["all", "any", "and", "or", "allOf", "anyOf"]) if (w[k]) walk(w[k]);
    }
  };
  walk(when);
  return out;
}

function questDef(game, id) {
  const defs = game.story?.quests || game.story?.questDefs || {};
  if (Array.isArray(defs)) return defs.find((q) => q.id === id) || null;
  return (id && defs[id]) || null;
}

function flagLabel(flag) {
  return String(flag || "")
    .replace(/^(ch\d+_)/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function listLevelObjectives(game) {
  return ((game.levelRuntime?.L?.objectives) || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
}

function chapterOfLevel(L) {
  return chapterNum(L?.chapter || L?.id);
}

/** Objectives from earlier chapters — shown under Completed after a jump, rescue, or advance. */
export function listPriorObjectives(game) {
  const destN = chapterNum(game?.flags?.chapter);
  const per = game?.levels?.perChapter || {};
  const current = game?.levelRuntime?.L;
  const currentId = current && (current.id || current.chapter);
  const out = [];
  const seen = new Set();
  for (const L of Object.values(per)) {
    const n = chapterOfLevel(L);
    if (!n || n >= destN) continue;
    if (current && (L === current || (currentId && (L.id === currentId || L.chapter === currentId)))) continue;
    for (const o of (L.objectives || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0))) {
      const key = n + ":" + (o.quest || "") + ":" + (o.text || o.id || "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...o, _priorChapter: n });
    }
  }
  return out;
}

export function partitionObjectives(game) {
  const ctx = game._storyCtx ? game._storyCtx() : { flags: game.flags || {} };
  const all = listLevelObjectives(game);
  const main = [], side = [], doneMain = [], doneSide = [];
  const used = new Set();
  const currentN = chapterNum(game?.flags?.chapter);
  for (const o of all) {
    if (!isObjectiveStarted(o, ctx)) continue;
    const done = isObjectiveComplete(o, ctx);
    const sideish = isSideObjective(o);
    if (done) (sideish ? doneSide : doneMain).push(o);
    else (sideish ? side : main).push(o);
    used.add(currentN + ":" + (o.quest || "") + ":" + (o.text || o.id || ""));
  }
  // Prior-chapter objectives belong under Completed even if a flag was missed on a jump.
  // Do not key on bare ids like "o1" — every chapter reuses those.
  for (const o of listPriorObjectives(game)) {
    const key = (o._priorChapter || 0) + ":" + (o.quest || "") + ":" + (o.text || o.id || "");
    if (used.has(key)) continue;
    used.add(key);
    const sideish = isSideObjective(o);
    (sideish ? doneSide : doneMain).push({ ...o, _forceDone: true });
  }
  return { main, side, doneMain, doneSide, ctx };
}

export function currentMainObjective(game) {
  return partitionObjectives(game).main[0] || null;
}

export function currentSideObjective(game) {
  const sides = partitionObjectives(game).side;
  // Prefer a side job that is gated on an accept/start flag (e.g. diesel)
  // over always-on optionals (e.g. "see Carly") so the offered job is the
  // one the tracker line follows.
  const gated = sides.filter((o) => o.startWhen);
  return (gated[0] || sides[0]) || null;
}

function livePool(game) {
  const parts = partitionObjectives(game);
  return [...parts.main, ...parts.side];
}

export function findObjectiveById(game, id) {
  if (!id) return null;
  return livePool(game).find((o) => o.id === id || o.quest === id) || null;
}

/** The quest the player pinned in the quest log, or the current main if none / stale. */
export function trackedObjective(game) {
  const id = game?.trackedObjectiveId;
  const pinned = findObjectiveById(game, id);
  if (pinned) return pinned;
  if (id) game.trackedObjectiveId = null;
  return currentMainObjective(game);
}

export function setTrackedObjective(game, id) {
  if (!game) return null;
  const o = findObjectiveById(game, id) || (id ? null : currentMainObjective(game));
  game.trackedObjectiveId = o ? (o.id || id) : null;
  try { game.refreshObjective?.(); } catch {}
  return o;
}

/** HUD line for an objective: the next incomplete step, then the authored text. */
export function objectiveHudText(game, o) {
  if (!o) return "";
  const ctx = game._storyCtx ? game._storyCtx() : { flags: game.flags || {} };
  const steps = stepsFor(game, o, ctx);
  const next = (steps || []).find((s) => !s.done);
  if (next && (next.label || next.text) && steps.length > 1) return next.label || next.text;
  return o.hint && next && steps.length > 1 ? (next.text || o.hint) : (o.text || "");
}

export function stepsFor(game, o, ctx) {
  if (!o) return [];
  const flags = flagsOf(o.completeWhen);
  const labels = o.stepLabels || {};
  const steps = [];
  if (flags.length) {
    for (const f of flags) {
      steps.push({ id: f, text: labels[f] || flagLabel(f), label: labels[f], done: !!(ctx.flags && ctx.flags[f]) });
    }
  } else {
    steps.push({ id: o.id, text: o.text, done: isObjectiveComplete(o, ctx) });
  }
  return steps;
}

export function buildQuestLog(game) {
  const parts = partitionObjectives(game);
  const ctx = parts.ctx;
  const pack = (o, section, collapsed) => {
    const def = o.quest ? questDef(game, o.quest) : null;
    const steps = stepsFor(game, o, ctx);
    const done = isObjectiveComplete(o, ctx);
    const trackedId = game?.trackedObjectiveId;
    const isTracked = !done && !!(trackedId && (trackedId === o.id || trackedId === o.quest));
    return {
      id: o.id,
      quest: o.quest || null,
      title: def?.title || o.text,
      desc: def?.desc || "",
      section,
      current: !done && (isTracked || (!trackedId && !collapsed)),
      tracked: isTracked,
      collapsed: !!collapsed || done,
      done,
      steps,
    };
  };
  const currentMain = parts.main[0] || null;
  const entries = [
    ...parts.main.map((o) => pack(o, "main", o !== currentMain)),
    ...parts.side.map((o) => pack(o, "side", false)),
    ...parts.doneMain.map((o) => pack(o, "main", true)),
    ...parts.doneSide.map((o) => pack(o, "side", true)),
  ];
  return { currentMain, currentSide: parts.side[0] || null, entries, ...parts };
}

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function renderQuestLogHtml(game) {
  const log = buildQuestLog(game);
  const block = (title, list, empty) => {
    if (!list.length) return `<div class="q-sec"><div class="q-h">${esc(title)}</div><p class="q-empty">${esc(empty)}</p></div>`;
    return `<div class="q-sec"><div class="q-h">${esc(title)}</div>${list.map((e) => {
      const steps = (e.steps || []).map((s) =>
        `<li class="${s.done ? "done" : ""}"><span class="q-box">${s.done ? "☑" : "☐"}</span>${esc(s.text)}</li>`
      ).join("");
      const body = e.collapsed && e.done
        ? ""
        : `${e.desc ? `<p class="q-desc">${esc(e.desc)}</p>` : ""}<ul class="q-steps">${steps}</ul>`;
      const trackBtn = e.done ? "" : `<span class="q-track ${e.tracked || e.current ? "on" : ""}">${e.tracked || e.current ? "TRACKING" : "TRACK"}</span>`;
      return `<button type="button" class="q-card ${e.done ? "is-done" : "is-live"} ${e.collapsed ? "is-collapsed" : ""} ${e.tracked ? "is-tracked" : ""}" data-qid="${esc(e.id)}" data-quest="${esc(e.quest || "")}">
        <div class="q-title"><span>${esc(e.title)}</span><span class="q-state">${e.done ? "DONE" : trackBtn}</span></div>
        ${body}
      </button>`;
    }).join("")}</div>`;
  };
  const liveMain = log.entries.filter((e) => e.section === "main" && !e.done);
  const liveSide = log.entries.filter((e) => e.section === "side" && !e.done);
  const done = log.entries.filter((e) => e.done);
  return `<div class="quest-log">
    ${block("MAIN", liveMain, "No active main objective.")}
    ${block("SIDE", liveSide, "No side quests.")}
    ${block("COMPLETED", done, "Nothing finished yet.")}
  </div>`;
}

export function noteSideQuestUpdate(game, beforeText, afterText) {
  if (!game?.hud) return;
  if (beforeText === afterText) return;
  if (!afterText) {
    game.hud.say("Side quest complete.", 3.2);
    return;
  }
  const line = String(afterText).replace(/^OBJECTIVE\s+/i, "").trim();
  if (line) game.hud.say("SIDE  " + line, 3.6);
}
