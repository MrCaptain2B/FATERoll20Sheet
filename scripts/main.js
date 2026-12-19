const MODULE_ID = "fco-roll20-evilhat-sheet";
const SYSTEM_ID = "fate-core-official";
const log = (...a) => console.log(`${MODULE_ID} |`, ...a);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[c]));

class FcoRoll20Sheet extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.sheets.ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["fco-roll20-evilhat-sheet", "actor"],
    position: { width: 1020, height: 860 },
    window: { resizable: true, contentClasses: ["r20fco-window"] },
    form: { submitOnChange: true, closeOnSubmit: false, submitOnClose: true },
    actions: {
      editExtra: FcoRoll20Sheet.#onEditExtra,
      addAspect: FcoRoll20Sheet.#onAddAspect,
      delAspect: FcoRoll20Sheet.#onDelAspect,
      addSkill: FcoRoll20Sheet.#onAddSkill,
      delSkill: FcoRoll20Sheet.#onDelSkill,
      addStunt: FcoRoll20Sheet.#onAddStunt,
      delStunt: FcoRoll20Sheet.#onDelStunt,
      addExtra: FcoRoll20Sheet.#onAddExtra,
      delExtra: FcoRoll20Sheet.#onDelExtra,
      editPortrait: FcoRoll20Sheet.#onEditPortrait,
      addTrack: FcoRoll20Sheet.#onAddTrack,
      delTrack: FcoRoll20Sheet.#onDelTrack,
      modTrackBoxes: FcoRoll20Sheet.#onModTrackBoxes,
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/sheet.hbs`, scrollable: [".r20fco-sheet"] }
  };

  get title() { return `${this.document.name} - Roll20 Style`; }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const actor = this.document;
    const system = foundry.utils.deepClone(actor.system ?? {});
    ctx.actor = actor; ctx.system = system; ctx.document = actor;
    ctx.editable = this.isEditable; ctx.owner = actor.isOwner;
    ctx.logo = this.#getLogo();
    ctx.notesRich = await this.#enrich(system.details?.notes?.value ?? "");

    const aspects = system.aspects ?? {};
    ctx.aspects = Object.entries(aspects).map(([key, a]) => ({ ...a, _key: key, name: a?.name ?? key, value: a?.value ?? "" }));

    const allSkills = Object.entries(system.skills ?? {}).filter(([,s]) => !!s).map(([key, s]) => ({ ...s, _key: key, name: s?.name ?? key, rank: Number(s?.rank ?? 0), hidden: !!s.hidden }));
    allSkills.sort((a,b)=> b.rank - a.rank || (a.name||"").localeCompare(b.name||""));
    const skills = allSkills.filter(s => !s.hidden);
    ctx.skills = skills;
    ctx.allSkills = allSkills;
    ctx.skillsLabel = this.#skillsLabel();
    const ladder = this.#ladder();
    const ranks = new Set([5,4,3,2,1]);
    for (const s of skills) { const r = Number(s.rank ?? 0); if (Number.isFinite(r)) ranks.add(r); }
    const rankOrder = [...ranks].sort((a,b)=> b-a);
    const byRank = new Map(rankOrder.map(r => [r, []]));
    for (const s of skills) { const r = Number(s.rank ?? 0); if (!byRank.has(r)) byRank.set(r, []); byRank.get(r).push(s); }
    for (const arr of byRank.values()) arr.sort((a,b)=> (a.name||"").localeCompare(b.name||""));
    ctx.skillColumns = rankOrder
      .filter(r => (byRank.get(r)?.length ?? 0) > 0 || (r >= 1 && r <= 5))
      .map(r => ({ rank: r, label: ladder[String(r)] ?? String(r), bonus: r >= 0 ? `+${r}` : `${r}`, skills: byRank.get(r) ?? [] }))
      .sort((a,b)=> b.rank - a.rank);

    const tracks = system.tracks ?? {};
    const allTracks = Object.entries(tracks).filter(([,t]) => t && t.enabled !== false).map(([key, t]) => {
      const boxes = Array.isArray(t.box_values) ? t.box_values : [];
      const aspect = t.aspect ?? {};
      const showAspect = !!(aspect?.when_marked || aspect === "Defined when marked" || aspect === "when_marked");
      const aspectIsName = !!(aspect?.as_name || aspect === "Aspect as Name" || aspect === "as_name" || aspect === "Name As Aspect");
      const harm = Number(t.harm_can_absorb ?? 0);
      const hasAspect = showAspect || aspectIsName;
      const isConsequence = (harm > 0) || (hasAspect && (/consequence/i.test(t.name ?? "") || /последств/i.test(t.name ?? "")));
      return { ...foundry.utils.deepClone(t), _key: key, showAspect, aspectIsName, harm, isConsequence, isMild: isConsequence && harm === 2, box_values: boxes.map((v, i) => ({ value: !!v, index: i, label: this.#trackBoxLabel(t, i) })) };
    });
    ctx.consequences = allTracks.filter(t => t.isConsequence);
    ctx.tracks = allTracks.filter(t => !t.isConsequence);

    const stunts = Object.entries(system.stunts ?? {}).map(([key, s]) => ({ ...foundry.utils.deepClone(s), _key: key }));
    ctx.stunts = await Promise.all(stunts.map(async s => ({ ...s, richDesc: await this.#enrich(s.description ?? "") })));
    ctx.stuntCount = ctx.stunts.length;

    ctx.items = actor.items.contents.map(i => ({ id: i.id, name: i.name, type: i.type, system: foundry.utils.deepClone(i.system ?? {}) }));
    return ctx;
  }

  #ladder() { try { return new fcoConstants().getFateLadder(); } catch { return {"8":"Legendary","7":"Epic","6":"Fantastic","5":"Superb","4":"Great","3":"Good","2":"Fair","1":"Average","0":"Mediocre","-1":"Poor","-2":"Terrible"}; } }
  #skillsLabel() {
    try {
      const custom = game.settings.get(SYSTEM_ID, "skillsLabel");
      return custom || "Skills";
    } catch { return "Skills"; }
  }
  #trackBoxLabel(track, index) {
    const raw = track.label ?? "escalating";
    let label = raw === "escalating" ? String(index + 1) : (raw === "none" ? "" : String(raw));
    const harm = Number(track.harm_can_absorb ?? 0);
    if (harm !== 0) label += String(harm);
    return label;
  }
  #getLogo() { try { const worldScheme = game.settings.get(SYSTEM_ID, "fco-world-sheet-scheme") || {}; let logo = game.user?.getFlag(SYSTEM_ID, "fco-user-sheet-logo"); if (!logo) logo = worldScheme.fco_user_sheet_logo; if (logo === "world") logo = worldScheme.fco_user_sheet_logo; return logo || "/systems/fate-core-official/assets/pbf.svg"; } catch { return "/systems/fate-core-official/assets/pbf.svg"; } }
  #getSheetScheme() { const defaults = { sheet_header_colour:"#185cab", sheet_accent_colour:"#6793c5", sheet_label_colour:"#ffffff", backgroundColour:"#ffffff", inputColour:"#ffffff", textColour:"#000000", interactableColour:"#b0c4de", use_notched:false }; try { const world = game.settings.get(SYSTEM_ID, "fco-world-sheet-scheme") || {}; const user = game.user?.getFlag(SYSTEM_ID, "current-sheet-scheme") || {}; return { ...defaults, ...world, ...user }; } catch { return defaults; } }
  #getFcoFont() {
    try {
      let val = game.settings.get(SYSTEM_ID, "fco-font-family");
      const fonts = foundry.applications.settings.menus.FontConfig.getAvailableFonts();
      if (val !== undefined && val !== null && Array.isArray(fonts) && fonts.indexOf(val) === -1) val = fonts[val];
      return val || "Montserrat";
    } catch { return "Montserrat"; }
  }
  _applyFcoTheme() {
    const s = this.#getSheetScheme();
    const target = this.element?.querySelector(".r20fco-sheet") || this.element;
    if (!target) return;
    const bg = s.backgroundColour || "#ffffff";
    const input = s.inputColour || "#ffffff";
    const text = s.textColour || "#000000";
    const interact = s.interactableColour || "#b0c4de";
    target.style.setProperty("--r20fco-accent", s.sheet_header_colour || "#185cab");
    target.style.setProperty("--r20fco-accent2", s.sheet_accent_colour || "#6793c5");
    target.style.setProperty("--r20fco-label", s.sheet_label_colour || "#ffffff");
    target.style.setProperty("--r20fco-bg", bg);
    target.style.setProperty("--r20fco-paper", bg);
    target.style.setProperty("--r20fco-input-bg", input);
    target.style.setProperty("--r20fco-text", text);
    target.style.setProperty("--r20fco-interact", interact);
    target.style.setProperty("--r20fco-muted", `color-mix(in srgb, ${text} 58%, ${bg})`);
    target.style.setProperty("--r20fco-line", `color-mix(in srgb, ${interact} 45%, ${bg})`);
    target.style.setProperty("--r20fco-font", `"${this.#getFcoFont()}", sans-serif`);
    target.style.setProperty("--r20fco-radius", s.use_notched ? "0px" : "10px");
    const win = this.element?.closest?.(".window-app");
    if (win) win.style.setProperty("--r20fco-window-bg", bg);
  }
  async #enrich(text) { try { return await foundry.applications.ux.TextEditor.implementation.enrichHTML(text, { secrets: this.document.isOwner, relativeTo: this.document }); } catch { return text; } }

  _onChangeForm(formConfig, event) {
    const ev = event ?? formConfig;
    const t = ev?.target;
    if (t?.closest?.("[data-aspect-key],[data-stunt-key],[data-track-key],[data-edit-skill-key],[data-box-index]")) return;
    return super._onChangeForm?.(formConfig, event);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    this._applyFcoTheme();
    const scroller = root.querySelector(".r20fco-sheet");
    if (scroller && Number.isFinite(this._r20ScrollTop)) scroller.scrollTop = this._r20ScrollTop;
    const skillsDetails = root.querySelector(".r20fco-edit-details");
    if (skillsDetails) {
      skillsDetails.open = !!this._r20SkillsOpen;
      this._r20SkillsOpen = false;
      skillsDetails.addEventListener("toggle", () => { this._r20SkillsOpen = skillsDetails.open; });
    }

    const saveScroll = () => { const sc = root.querySelector(".r20fco-sheet"); if (sc) this._r20ScrollTop = sc.scrollTop; };
    root.addEventListener('click', (e) => { if (e.target?.closest?.('[data-action]')) saveScroll(); }, {capture:true});
    root.addEventListener('change', () => saveScroll(), {capture:true});
    root.addEventListener('submit', () => saveScroll(), {capture:true});
    root.querySelectorAll("input[data-track-key][data-box-index]").forEach(box => box.addEventListener("click", async (event) => {
      if (!this.isEditable) return;
      const el = event.currentTarget; const key = el.dataset.trackKey; const index = Number(el.dataset.boxIndex); const checked = el.dataset.next === "true";
      const tracks = foundry.utils.deepClone(this.document.system.tracks ?? {}); if (!key || !tracks[key]) return;
      const boxValues = Array.isArray(tracks[key].box_values) ? [...tracks[key].box_values] : [];
      boxValues[index] = checked;
      saveScroll();
      await this.document.update({ [`system.tracks.${key}.box_values`]: boxValues });
    }));

    root.querySelectorAll(".r20fco-roll-skill").forEach(el => {
      el.addEventListener("click", async (e) => { e.preventDefault(); await this.#rollSkill(e.currentTarget.dataset.skill); });
      el.addEventListener("contextmenu", async (e) => { e.preventDefault(); await this.#rollModifiedSkill(e.currentTarget.dataset.skill); });
    });

    root.querySelectorAll("[data-aspect-key][data-field]").forEach(el => el.addEventListener("change", async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.isEditable) return;
      const key = e.currentTarget.dataset.aspectKey; const field = e.currentTarget.dataset.field; const value = e.currentTarget.value;
      const aspects = foundry.utils.deepClone(this.document.system.aspects ?? {}); if (!aspects[key]) return;
      saveScroll();
      if (field === "name") {
        const old = aspects[key]; const newName = value.trim() || old.name || "Aspect"; const newKey = this.#safeKey(aspects, newName, key);
        const updated = { ...old, name: newName };
        if (newKey !== key) await this.document.update({ [`system.aspects.-=${key}`]: null, [`system.aspects.${newKey}`]: updated });
        else await this.document.update({ [`system.aspects.${key}.name`]: newName });
      } else {
        await this.document.update({ [`system.aspects.${key}.${field}`]: value });
      }
    }));

    root.querySelectorAll("[data-edit-skill-key][data-edit-sfield]").forEach(el => el.addEventListener("change", async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.isEditable) return;
      const targetEl = e.currentTarget;
      const key = targetEl.dataset.editSkillKey; const field = targetEl.dataset.editSfield;
      const value = targetEl.type === "checkbox" ? targetEl.checked : targetEl.value;
      const skills = foundry.utils.deepClone(this.document.system.skills ?? {}); if (!skills[key]) return;
      this._r20SkillsOpen = !!targetEl.closest("details")?.open;
      saveScroll();
      if (field === "name") {
        const old = skills[key]; const newName = String(value).trim() || old.name || "Skill"; const newKey = this.#safeKey(skills, newName, key);
        const updated = { ...old, name: newName };
        if (newKey !== key) await this.document.update({ [`system.skills.-=${key}`]: null, [`system.skills.${newKey}`]: updated });
        else await this.document.update({ [`system.skills.${key}.name`]: newName });
      } else if (field === "rank") {
        const rank = Number(value || 0);
        await this.document.update({ [`system.skills.${key}.rank`]: Number.isFinite(rank) ? rank : 0 });
      } else if (field === "hidden") {
        await this.document.update({ [`system.skills.${key}.hidden`]: !!value });
      }
    }));

    root.querySelectorAll("[data-stunt-key][data-stfield]").forEach(el => el.addEventListener("change", async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.isEditable) return;
      const key = e.currentTarget.dataset.stuntKey; const field = e.currentTarget.dataset.stfield; const value = e.currentTarget.value;
      const stunts = foundry.utils.deepClone(this.document.system.stunts ?? {}); if (!stunts[key]) return;
      saveScroll();
      if (field === "name") {
        const old = stunts[key]; const newName = value.trim() || old.name || "Stunt"; const newKey = this.#safeKey(stunts, newName, key);
        const updated = { ...old, name: newName };
        if (newKey !== key) await this.document.update({ [`system.stunts.-=${key}`]: null, [`system.stunts.${newKey}`]: updated });
        else await this.document.update({ [`system.stunts.${key}.name`]: newName });
      } else {
        await this.document.update({ [`system.stunts.${key}.${field}`]: value });
      }
    }));

    root.querySelectorAll("[data-track-key][data-track-sfield]").forEach(el => el.addEventListener("change", async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.isEditable) return;
      const key = e.currentTarget.dataset.trackKey; const field = e.currentTarget.dataset.trackSfield; const value = e.currentTarget.value;
      const tracks = foundry.utils.deepClone(this.document.system.tracks ?? {}); if (!tracks[key] || field !== "name") return;
      saveScroll();
      const old = tracks[key]; const newName = value.trim() || old.name || "Track";
      const base = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(newName) : newName;
      let newKey = base || newName || key;
      if (newKey !== key) while (tracks[newKey]) newKey = `${base}_${foundry.utils.randomID(4)}`;
      const updated = { ...old, name: newName };
      if (newKey !== key) await this.document.update({ [`system.tracks.-=${key}`]: null, [`system.tracks.${newKey}`]: updated });
      else await this.document.update({ [`system.tracks.${key}.name`]: newName });
    }));
  }

  #safeKey(obj, name, currentKey) {
    const base = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(name) : name;
    let key = base || name || foundry.utils.randomID();
    if (key === currentKey) return key;
    while (obj[key] && key !== currentKey) key = `${base}_${foundry.utils.randomID(4)}`;
    return key;
  }

  #getKey(obj, name) { if (obj[name] !== undefined) return name; try { const k = fcoConstants.gkfn(obj, name); if (k) return k; } catch {} const target = String(name).toLowerCase(); return Object.keys(obj).find(k => String(obj[k]?.name ?? k).toLowerCase() === target); }

  async #rollSkill(skillName) {
    if (typeof this.document.rollSkill === "function") {
      try { await this.document.rollSkill(skillName); return; } catch (err) { log("Native rollSkill failed, using fallback", err); }
    }
    const skills = this.document.system.skills ?? {}; const key = this.#getKey(skills, skillName); const skill = key ? skills[key] : null;
    const rank = Number(skill?.rank ?? 0); const r = new Roll("4df + @rank", { rank }); await r.evaluate();
    const ladder = this.#ladder(); const label = ladder[String(rank)] ?? rank;
    await r.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.document }), flavor: `<strong>${esc(skillName)}</strong> (${label}, ${rank >= 0 ? "+" : ""}${rank})` });
  }

  async #rollModifiedSkill(skillName) {
    if (typeof this.document.rollModifiedSkill === "function") {
      try { await this.document.rollModifiedSkill(skillName); return; } catch (err) { log("Native rollModifiedSkill failed, using fallback", err); }
    }
    await this.#rollSkill(skillName);
  }

  static async #onEditExtra(event, target) { this.document.items.get(target.dataset.itemId)?.sheet?.render(true); }
  static async #onEditPortrait() {
    if (!this.isEditable) return;
    const fp = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: this.document.img,
      callback: async (path) => { await this.document.update({ img: path }); }
    });
    fp.render(true);
  }
  static async #onAddAspect() { const aspects = foundry.utils.deepClone(this.document.system.aspects ?? {}); const name = "New Aspect"; let key = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(name) : name; while (aspects[key]) key = `${key}_${foundry.utils.randomID(4)}`; aspects[key] = { name, description:"", notes:"", value:"" }; await this.document.update({ "system.aspects": aspects }); }
  static async #onDelAspect(event, target) { const key = target.dataset.key; const aspects = foundry.utils.deepClone(this.document.system.aspects ?? {}); if (!aspects[key]) return; if (!await fcoConstants.awaitYesNoDialog("Delete Aspect", `Delete "${aspects[key].name}"?`)) return; await this.document.update({ [`system.aspects.-=${key}`]: null }); }
  static async #onAddSkill(event, target) { const details = target?.closest?.("details"); if (details) details.open = true; const skills = foundry.utils.deepClone(this.document.system.skills ?? {}); const name = "New Skill"; let key = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(name) : name; while (skills[key]) key = `${key}_${foundry.utils.randomID(4)}`; skills[key] = { name, description:"", overcome:"", caa:"", attack:"", defend:"", pc:true, rank:0 }; await this.document.update({ "system.skills": skills }); setTimeout(() => { this.element?.querySelector(".r20fco-edit-details")?.setAttribute("open",""); }, 50); }
  static async #onDelSkill(event, target) { const details = target?.closest?.("details"); if (details) details.open = true; const key = target.dataset.key; const skills = foundry.utils.deepClone(this.document.system.skills ?? {}); if (!skills[key]) return; if (!await fcoConstants.awaitYesNoDialog("Delete Skill", `Delete "${skills[key].name}"?`)) return; await this.document.update({ [`system.skills.-=${key}`]: null }); setTimeout(() => { this.element?.querySelector(".r20fco-edit-details")?.setAttribute("open",""); }, 50); }
  static async #onAddStunt() { const stunts = foundry.utils.deepClone(this.document.system.stunts ?? {}); const name = "New Stunt"; let key = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(name) : name; while (stunts[key]) key = `${key}_${foundry.utils.randomID(4)}`; stunts[key] = { name, linked_skill:"None", description:"", refresh_cost:1, overcome:false, caa:false, attack:false, defend:false, bonus:0, boxes:0, box_values:[] }; await this.document.update({ "system.stunts": stunts }); }
  static async #onDelStunt(event, target) { const key = target.dataset.key; const stunts = foundry.utils.deepClone(this.document.system.stunts ?? {}); if (!stunts[key]) return; if (!await fcoConstants.awaitYesNoDialog("Delete Stunt", `Delete "${stunts[key].name}"?`)) return; await this.document.update({ [`system.stunts.-=${key}`]: null }); }
  static async #onAddExtra() { await Item.create({ name: "New Extra", type: "Extra" }, { parent: this.document }); }
  static async #onDelExtra(event, target) { const item = this.document.items.get(target.dataset.itemId); if (!item) return; if (!await fcoConstants.awaitYesNoDialog("Delete Extra", `Delete "${item.name}"?`)) return; await item.delete(); }

  static #uniqueTrackKey(tracks, name) {
    const base = (typeof fcoConstants !== "undefined" && fcoConstants.tob64) ? fcoConstants.tob64(name) : name;
    let key = base || name || foundry.utils.randomID();
    while (tracks[key]) key = `${base}_${foundry.utils.randomID(4)}`;
    return key;
  }

  static async #onAddTrack(event, target) {
    const kind = target?.dataset?.kind || "stress";
    const tracks = foundry.utils.deepClone(this.document.system.tracks ?? {});
    const defs = {
      stress: { name: "New Stress", category: "Combat", boxes: 3, harm: 0, aspect: "No" },
      consequence: { name: "New Consequence", category: "Combat", boxes: 1, harm: 2, aspect: { name: "", as_name: false, when_marked: true } },
    };
    const d = defs[kind] ?? defs.stress;
    const name = d.name;
    const key = FcoRoll20Sheet.#uniqueTrackKey(tracks, name);
    const boxes = Math.max(0, Number(d.boxes ?? 0));
    tracks[key] = {
      name, category: d.category, description: "", notes: "", enabled: true, paid: false,
      recovery_type: "Fleeting", when_marked: "", recovery_conditions: "",
      harm_can_absorb: Number(d.harm ?? 0), boxes, box_values: Array(boxes).fill(false),
      label: "escalating", unique: true, universal: false, rollable: "false",
      linked_skills: [], aspect: d.aspect
    };
    await this.document.update({ "system.tracks": tracks });
  }

  static async #onDelTrack(event, target) {
    const key = target?.dataset?.key;
    const tracks = foundry.utils.deepClone(this.document.system.tracks ?? {});
    if (!key || !tracks[key]) return;
    if (!await fcoConstants.awaitYesNoDialog("Delete Track", `Delete "${tracks[key].name}"?`)) return;
    await this.document.update({ [`system.tracks.-=${key}`]: null });
  }

  static async #onModTrackBoxes(event, target) {
    const key = target?.dataset?.key;
    const delta = Number(target?.dataset?.delta ?? 0);
    const tracks = foundry.utils.deepClone(this.document.system.tracks ?? {});
    if (!key || !tracks[key] || !delta) return;
    const values = Array.isArray(tracks[key].box_values) ? [...tracks[key].box_values] : [];
    if (delta > 0) {
      for (let i = 0; i < delta; i++) values.push(false);
    } else {
      for (let i = 0; i < Math.abs(delta) && values.length > 0; i++) values.pop();
    }
    tracks[key].box_values = values;
    tracks[key].boxes = values.length;
    await this.document.update({ "system.tracks": tracks });
  }

}



class FcoRoll20NpcSheet extends FcoRoll20Sheet {
  static DEFAULT_OPTIONS = {
    classes: ["fco-roll20-evilhat-sheet", "actor", "npc"],
    position: { width: 920, height: 760 },
    window: { resizable: true, contentClasses: ["r20fco-window"] }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/npc-sheet.hbs`, scrollable: [".r20fco-sheet"] }
  };

  get title() { return `${this.document.name} - Roll20 NPC`; }
}

function refreshRoll20Sheets() {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof FcoRoll20Sheet) app.render();
  }
}

Hooks.once("init", () => {
  Actors.registerSheet(SYSTEM_ID, FcoRoll20Sheet, { makeDefault: false, label: "Roll20-Style (Evil Hat / ProxiGO)", types: ["fate-core-official"] });
  Actors.registerSheet(SYSTEM_ID, FcoRoll20NpcSheet, { makeDefault: false, label: "Roll20-Style NPC (Evil Hat / ProxiGO)", types: ["fate-core-official"] });
  log("Sheets registered");
});

Hooks.on("updateSetting", (setting) => {
  if (!setting?.key?.startsWith?.(`${SYSTEM_ID}.fco-`)) return;
  const name = setting.key.replace(`${SYSTEM_ID}.`, "");
  if (["fco-world-sheet-scheme", "fco-font-family"].includes(name)) refreshRoll20Sheets();
});

Hooks.on("updateUser", (user, changes) => {
  if (game.user?.id !== user?.id) return;
  const flags = changes?.flags?.[SYSTEM_ID];
  if (!flags) return;
  if ("current-sheet-scheme" in flags || "fco-user-sheet-logo" in flags) refreshRoll20Sheets();
});
