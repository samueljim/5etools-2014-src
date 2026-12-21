/**
 * Character builder UI — guided, card-based character creation for 2014 and 2024 rules.
 *
 * Every option is a card showing what it grants, with the full rules text in a detail panel and a live
 * character summary that updates as choices are made. Output is the standard character JSON (see cb-export.js).
 */
import {generateStory} from "./cb-story.js";
import {CbData} from "./cb-data.js";
import {CbExport} from "./cb-export.js";
import {RenderRaces} from "../render-races.js";
import {RenderBackgrounds} from "../render-backgrounds.js";
import {RenderFeats} from "../render-feats.js";
import {RenderSpells} from "../render-spells.js";
import {RenderOptionalFeatures} from "../render-optionalfeatures.js";
import {attachTagAutocompleteAll} from "./cb-tag-autocomplete.js";

const R = () => globalThis.CbRules;

/* ------------------------------------------------------------------ tiny DOM helper */

export function h (tag, attrs = {}, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k === "class") el.className = v;
		else if (k === "html") el.innerHTML = v;
		else if (k === "text") el.textContent = v;
		else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
		else if (k === "dataset") Object.assign(el.dataset, v);
		else el.setAttribute(k, v === true ? "" : v);
	}
	for (const c of children.flat()) {
		if (c == null || c === false) continue;
		el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return el;
}

export const renderTags = (str) => Renderer.get().render(String(str ?? ""));
const htmlTags = (str) => h("span", {html: renderTags(str)});
export const uidOf = (ent) => ent ? `${ent.name}|${ent.source}`.toLowerCase() : null;
export const srcAbv = (src) => Parser.sourceJsonToAbv(src);

export function renderStatsBlock (content) {
	const tbl = h("table", {class: "ve-w-100 stats cb-stats"});
	const tbody = h("tbody");
	tbl.appendChild(tbody);
	if (content instanceof Node) tbody.appendChild(content);
	else tbody.innerHTML = String(content ?? "");
	return tbl;
}

export function renderEntriesBlock (name, entries) {
	return renderStatsBlock(`<tr><td colspan="6">${Renderer.get().setFirstSection(true).render({type: "entries", name, entries: entries || []})}</td></tr>`);
}

/* ------------------------------------------------------------------ steps */

const STEP_DEFS = [
	{id: "species", label: "Species", labelClassic: "Race", icon: "🧬"},
	{id: "class", label: "Class", icon: "⚔️"},
	{id: "subclass", label: "Subclass", icon: "🌟"},
	{id: "background", label: "Background", icon: "📜"},
	{id: "abilities", label: "Abilities", icon: "💪"},
	{id: "proficiencies", label: "Proficiencies", icon: "🎯"},
	{id: "features", label: "Features", icon: "✨", optional: true},
	{id: "cantrips", label: "Cantrips", icon: "🪄", optional: true},
	{id: "spells", label: "Spells", icon: "🔮", optional: true},
	{id: "companion", label: "Companion", icon: "🐾", optional: true},
	{id: "equipment", label: "Equipment", icon: "🎒"},
	{id: "details", label: "Details", icon: "🖋️"},
	{id: "review", label: "Review", icon: "✅"},
];

const DRAFT_KEY = "VeTool_CharacterBuilder_Draft_v1";

const ALIGNMENTS = [
	["L", "G"], ["N", "G"], ["C", "G"],
	["L", "N"], ["N"], ["C", "N"],
	["L", "E"], ["N", "E"], ["C", "E"],
];
const ALIGNMENT_NAMES = {LG: "Lawful Good", NG: "Neutral Good", CG: "Chaotic Good", LN: "Lawful Neutral", N: "True Neutral", CN: "Chaotic Neutral", LE: "Lawful Evil", NE: "Neutral Evil", CE: "Chaotic Evil"};

export class CharacterBuilderApp {
	/**
	 * @param opts.root Element to mount into
	 * @param opts.ruleset "classic" | "one"
	 * @param opts.owner Username (character source)
	 * @param opts.onSave async (characterJson) => result
	 * @param opts.onCancel () => void
	 */
	constructor (opts) {
		this._root = opts.root;
		this._ruleset = opts.ruleset;
		this._owner = opts.owner;
		this._onSave = opts.onSave;
		this._onCancel = opts.onCancel;
		this._data = null;
		this._detailEnt = null;
		this._state = this._loadDraft() || this._getInitialState();
		this._spellCache = new Map();
	}

	_getInitialState () {
		return {
			v: 1,
			ruleset: this._ruleset,
			step: "species",
			name: "",
			race: null,
			raceAbilitySet: 0,
			raceAbilityPicks: [],
			customOrigin: false,
			customOriginMode: "21",
			customOriginPicks: [],
			cls: null,
			subclass: null,
			background: null,
			bgAbilitySet: 0,
			bgAbilityPicks: [],
			abilityMethod: "standard",
			base: {str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8},
			standardAssign: {},
			rolled: [],
			skillPicks: {},
			expertise: [],
			languages: {},
			tools: {},
			featPicks: {},
			optFeaturePicks: {},
			featureOptionPicks: {},
			masteries: [],
			spellPicks: {cantrips: [], spells: [], spellbook: []},
			equipment: {classOption: "A", bgOption: "A", groupPicks: {}, placeholderPicks: {}, takeGold: false},
			alignment: null,
			details: {personality: "", ideals: "", bonds: "", flaws: "", appearance: "", backstory: ""},
		};
	}

	_loadDraft () {
		try {
			const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
			if (d?.v === 1 && d.ruleset === this._ruleset) return {...this._getInitialState(), ...d};
		} catch (e) { /* ignore */ }
		return null;
	}

	_saveDraft () {
		try { localStorage.setItem(DRAFT_KEY, JSON.stringify(this._state)); } catch (e) { /* storage full */ }
	}

	clearDraft () {
		try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
	}

	_set (patch, {rerender = true} = {}) {
		Object.assign(this._state, patch);
		this._saveDraft();
		if (rerender) this._render();
		else this._renderSummary();
	}

	get _isModern () { return this._ruleset === "one"; }

	get _title () { return "Create a character"; }

	get _finishLabel () { return "Create character"; }

	/* -------------------------------------------- mounting */

	async pMount () {
		// Species/creature stat blocks have a "pronounce name" speaker button; its click handler is page-wide
		Renderer.utils.bindPronounceButtons?.();
		// Entity renderers build "excluded"/link rows for the current page; give the editor page a hash builder
		const pg = UrlUtil.getCurrentPage?.();
		if (pg && UrlUtil.URL_TO_HASH_BUILDER && !UrlUtil.URL_TO_HASH_BUILDER[pg]) {
			UrlUtil.URL_TO_HASH_BUILDER[pg] = (ent) => UrlUtil.encodeForHash([ent.name, ent.source]);
		}
		this._root.classList.add("cb");
		this._root.innerHTML = "";
		this._root.appendChild(h("div", {class: "cb__loading"}, h("div", {class: "cb__spinner"}), h("div", {text: "Loading the rules…"})));
		try {
			this._data = await CbData.pGet(this._ruleset);
		} catch (e) {
			console.error(e);
			this._root.innerHTML = "";
			this._root.appendChild(h("div", {class: "cb__error"}, "Couldn't load the rules data. ", navigator.onLine === false ? "You're offline and the data isn't cached yet." : "Please refresh the page."));
			return;
		}
		// Warm caches used by later steps
		this._data.pGetSpells();
		this._data.pGetItems().then(items => { this._itemsCache = items; this._renderSummary(); });
		this._render();
	}

	/* -------------------------------------------- resolved entities */

	/** The species as picked in the list (before choosing a lineage/ancestry/legacy). */
	get raceBase () { return this._data.find("races", this._state.race); }

	/** The species with its chosen version (2024 Elf lineage, Dragonborn ancestry…) — what every rule reads. */
	get race () {
		const base = this.raceBase;
		if (!base || !this._state.raceVersion) return base;
		return this._data.getRaceVersions(base).find(v => v.name === this._state.raceVersion) || base;
	}

	/** Choices the species still needs: version, spellcasting ability, size, damage resistance. */
	_getRaceChoices () {
		const base = this.raceBase;
		if (!base) return null;
		const versions = this._data.getRaceVersions(base);
		const r = this.race;
		const sizes = Array.isArray(r.size) ? r.size : [];
		const abil = (r.additionalSpells || []).map(b => b?.ability?.choose).find(Array.isArray) || null;
		const resists = (r.resist || []).filter(x => x?.choose?.from).map(x => ({from: x.choose.from, count: x.choose.count || 1}));
		return {
			versions,
			// "Variant; …" versions (e.g. Gifted Aetherborn) are optional extras; the others are required choices
			isVersionRequired: versions.length > 0 && !versions.every(v => /^variant\b/i.test(v.name)),
			spellAbilities: abil,
			sizes: sizes.length > 1 ? sizes : null,
			resists,
		};
	}

	/** What a version choice is called: lineage, legacy, giant ancestry, draconic ancestry… */
	_getRaceVersionLabel (versions) {
		const names = versions.map(v => v.name).join(" ");
		if (/Lineage/.test(names)) return "lineage";
		if (/Legacy/.test(names)) return "legacy";
		if (/Giant Ancestry/.test(names)) return "giant ancestry";
		if (/Dragonborn/.test(names)) return "draconic ancestry";
		return "option";
	}

	/** "Elf; Drow Lineage" → "Drow Lineage"; "Dragonborn (Black)" stays. */
	_raceVersionShortName (v) { return String(v.name).replace(/^[^;(]+;\s*/, ""); }
	get cls () { return this._data.find("classes", this._state.cls); }
	get subclass () {
		const c = this.cls;
		if (!c || !this._state.subclass) return null;
		return this._data.getSubclassesFor(c).find(sc => uidOf(sc) === this._state.subclass) || null;
	}

	get background () { return this._data.find("backgrounds", this._state.background); }

	get _needsSubclassNow () {
		const c = this.cls;
		return !!c && R().getSubclassLevel(c) <= 1 && this._data.getSubclassesFor(c).length > 0;
	}

	/* -------------------------------------------- ability math */

	_getBaseScores () {
		const st = this._state;
		if (st.abilityMethod === "standard" || st.abilityMethod === "roll") {
			const pool = st.abilityMethod === "standard" ? R().STANDARD_ARRAY : st.rolled.map(r => r.total);
			const out = {};
			for (const ab of R().ABILITIES) {
				const ix = st.standardAssign[ab];
				out[ab] = ix != null && pool[ix] != null ? pool[ix] : 8;
			}
			return out;
		}
		return {...st.base};
	}

	_getRaceBonusSet () {
		const st = this._state;
		if (this._isModern) return null;
		if (st.customOrigin) {
			return st.customOriginMode === "111"
				? {fixed: {}, choices: [{from: R().ABILITIES, count: 3, amount: 1}]}
				: {fixed: {}, choices: [{from: R().ABILITIES, weights: [2, 1]}]};
		}
		const sets = R().getAbilityOptionSets(this.race?.ability);
		return sets[st.raceAbilitySet] || sets[0] || null;
	}

	_getRaceBonusPicks () { return this._state.customOrigin ? this._state.customOriginPicks : this._state.raceAbilityPicks; }

	_getBgBonusSet () {
		if (!this._isModern) return null;
		const sets = R().getAbilityOptionSets(this.background?.ability);
		return sets[this._state.bgAbilitySet] || sets[0] || null;
	}

	_getBonusMaps () {
		return [
			R().resolveAbilityBonuses(this._getRaceBonusSet(), this._getRaceBonusPicks()),
			R().resolveAbilityBonuses(this._getBgBonusSet(), this._state.bgAbilityPicks),
			this._getFeatAbilityBonusMap(),
		];
	}

	get scores () { return R().finalScores(this._getBaseScores(), ...this._getBonusMaps()); }

	/* -------------------------------------------- proficiency math */

	_getSkillSources () {
		const fixed = new Map(); // skill -> [source labels]
		const add = (sk, src) => { if (!R().SKILLS[sk]) return; if (!fixed.has(sk)) fixed.set(sk, []); fixed.get(sk).push(src); };
		const raceSk = R().parseProficiencyBlock(this.race?.skillProficiencies, {kind: "skill"});
		const bgSk = R().parseProficiencyBlock(this.background?.skillProficiencies, {kind: "skill"});
		raceSk.fixed.forEach(sk => add(sk, this._isModern ? "Species" : "Race"));
		bgSk.fixed.forEach(sk => add(sk, "Background"));
		const groups = [];
		R().getClassSkillChoices(this.cls).forEach((g, i) => groups.push({...g, id: `class${i}`, label: `${this.cls.name} skills`}));
		raceSk.choices.forEach((g, i) => groups.push({...g, id: `race${i}`, label: `${this._isModern ? "Species" : "Race"} skills`}));
		bgSk.choices.forEach((g, i) => groups.push({...g, id: `bg${i}`, label: "Background skills"}));
		// 2014: a skill granted twice lets you pick any other skill instead
		if (!this._isModern) {
			const dupes = [...fixed.values()].filter(v => v.length > 1).length;
			if (dupes) groups.push({id: "dupe", from: Object.keys(R().SKILLS), count: dupes, kind: "skill", label: "Replacement skills (duplicate proficiency)", isAny: true});
		}
		// Class/subclass features that grant skills (e.g. Knowledge Domain, Lore Bard)
		const bag = this._getFeatureGrantBag();
		bag.skills.forEach(sk => add(sk, "Feature"));
		bag.skillChoices.forEach(g => groups.push({...g, label: `${g.label}${g.expertiseOnChosen ? " (with expertise)" : ""}`}));
		return {fixed, groups};
	}

	get skills () {
		const {fixed, groups} = this._getSkillSources();
		const out = new Set(fixed.keys());
		for (const g of groups) (this._state.skillPicks[g.id] || []).slice(0, g.count).forEach(sk => out.add(sk));
		// Feat-granted skills (chosen in the Features step)
		if (!this._inSkillsFromFeats) {
			this._inSkillsFromFeats = true;
			try {
				const {fixed: ff, groups: fg} = this._getFeatGrantInfo();
				ff.skills.forEach(sk => out.add(sk));
				fg.filter(g => g.kind === "skill" || g.kind === "skilltool").forEach(g => (this._state.featGrantPicks?.[g.id] || []).filter(v => R().SKILLS[v]).forEach(sk => out.add(sk)));
			} finally {
				this._inSkillsFromFeats = false;
			}
		}
		return [...out];
	}

	_getLanguageSources () {
		const fixed = [];
		const groups = [];
		if (this._isModern) {
			fixed.push("Common");
			groups.push({id: "std", from: R().STANDARD_LANGUAGES_2024.filter(l => l !== "Common"), count: 2, label: "Standard languages"});
		} else {
			const raceL = R().parseProficiencyBlock(this.race?.languageProficiencies, {kind: "language"});
			raceL.fixed.forEach(l => fixed.push(R().titleCase(l)));
			raceL.choices.forEach((g, i) => groups.push({id: `race${i}`, from: g.from?.length ? g.from.map(R().titleCase) : [...R().STANDARD_LANGUAGES_2014, ...R().EXOTIC_LANGUAGES], count: g.count, label: "Race languages"}));
		}
		const bgL = R().parseProficiencyBlock(this.background?.languageProficiencies, {kind: "language"});
		bgL.fixed.forEach(l => fixed.push(R().titleCase(l)));
		bgL.choices.forEach((g, i) => groups.push({id: `bg${i}`, from: g.from?.length ? g.from.map(R().titleCase) : (g.languageSet === "standard" ? R().getStandardLanguages(this._ruleset) : [...R().getStandardLanguages(this._ruleset), ...R().EXOTIC_LANGUAGES]), count: g.count, label: "Background languages"}));
		const bag = this._getFeatureGrantBag();
		fixed.push(...bag.languages);
		bag.languageChoices.forEach(g => groups.push({...g, from: [...R().getStandardLanguages(this._ruleset), ...R().EXOTIC_LANGUAGES], label: `${g.label} languages`}));
		return {fixed: [...new Set(fixed.filter(l => !/^Other$/i.test(l)))], groups};
	}

	get languages () {
		const {fixed, groups} = this._getLanguageSources();
		const out = new Set(fixed);
		for (const g of groups) (this._state.languages[g.id] || []).slice(0, g.count).forEach(l => out.add(l));
		return [...out];
	}

	_getToolSources () {
		const fixed = [];
		const groups = [];
		const addBlock = (arr, prefix, label) => {
			const blk = R().parseProficiencyBlock(arr, {kind: "tool"});
			blk.fixed.forEach(t => fixed.push(R().titleCase(t)));
			blk.choices.forEach((g, i) => groups.push({id: `${prefix}${i}`, from: g.from, count: g.count, label}));
		};
		addBlock(this.cls?.startingProficiencies?.toolProficiencies, "class", `${this.cls?.name || "Class"} tools`);
		(this.cls?.startingProficiencies?.tools || []).forEach(t => { if (typeof t === "string" && !/choose|any/i.test(t)) fixed.push(R().titleCase(t.replace(/\{@\w+ ([^|}]+)[^}]*\}/g, "$1"))); });
		addBlock(this.background?.toolProficiencies, "bg", "Background tools");
		addBlock(this.race?.toolProficiencies, "race", `${this._isModern ? "Species" : "Race"} tools`);
		const bag = this._getFeatureGrantBag();
		fixed.push(...bag.tools);
		bag.toolChoices.forEach(g => groups.push({...g, from: [...R().ARTISAN_TOOLS, ...R().GAMING_SETS, ...R().MUSICAL_INSTRUMENTS, ...R().OTHER_TOOLS], label: `${g.label} tools`}));
		return {fixed: [...new Set(fixed)], groups};
	}

	get tools () {
		const {fixed, groups} = this._getToolSources();
		const out = new Set(fixed);
		for (const g of groups) (this._state.tools[g.id] || []).slice(0, g.count).forEach(t => out.add(t));
		return [...out];
	}

	/** Known/prepared spell picks; for spellbook casters only those still in the spellbook count. */
	get _preparedSpellPicks () {
		const sp = this._state.spellPicks || {};
		return this.spellCounts.spellbook ? (sp.spells || []).filter(u => (sp.spellbook || []).includes(u)) : (sp.spells || []);
	}

	/** Copy of a picks map without the groups from one source (ids are prefixed: class0, race0, bg0, fg:…, dupe). */
	_dropPicks (picks, prefixes) {
		return Object.fromEntries(Object.entries(picks || {}).filter(([id]) => !prefixes.some(p => id.startsWith(p))));
	}

	/** Proficiency picks that depend on a source — cleared when that race/class/background changes. */
	_getProficiencyResetPatch (prefixes) {
		const st = this._state;
		return {skillPicks: this._dropPicks(st.skillPicks, prefixes), languages: this._dropPicks(st.languages, prefixes), tools: this._dropPicks(st.tools, prefixes)};
	}

	/** Expertise picks that are still valid (you must be proficient in the skill or thieves' tools). */
	get validExpertise () {
		const ok = new Set([...this.skills, ...(this.tools.some(t => /thieves/i.test(t)) ? ["thieves' tools"] : [])]);
		return (this._state.expertise || []).filter(e => ok.has(e));
	}

	_getExpertiseCount () {
		const feats = [...R().getClassFeaturesAtLevel(this.cls, 1), ...R().getSubclassFeaturesAtLevel(this.subclass, 1)];
		return feats.some(R().isExpertiseFeature) ? 2 : 0;
	}

	/* -------------------------------------------- grants from features & feats */

	/** Features whose prose grants proficiencies at this point (level-1 class/subclass features + chosen options). */
	_getGrantFeatures () {
		return [...R().getClassFeaturesAtLevel(this.cls, 1), ...R().getSubclassFeaturesAtLevel(this.subclass, 1), ...this._getChosenFeatureOptionEnts()];
	}

	_getChosenFeatureOptionEnts () {
		const out = [];
		for (const ch of this._getFeatureChoicesSafe()) {
			if (ch.kind !== "featureOption") continue;
			const picks = this._state.featureOptionPicks?.[ch.id] || [];
			if (!picks.length) continue;
			for (const opt of ch.options.map(o => this._resolveFeatureOption(o))) if (picks.includes(uidOf(opt))) out.push(opt);
		}
		return out;
	}

	/** A feature option as an entity: a reference (class feature) or, in dereferenced data, the named entry itself. */
	_resolveFeatureOption (o, cls = this.cls) {
		if (o?.name && Array.isArray(o.entries) && !o.classFeature && !o.subclassFeature && !o.optionalfeature) return {...o, source: o.source || cls?.source};
		const [name] = String(o?.classFeature || o?.subclassFeature || o?.optionalfeature || "").split("|");
		return this._findClassFeatureByName(name) || {name, source: cls?.source, entries: [`See the ${cls?.name || "class"} description.`]};
	}

	/**
	 * Proficiencies granted by class/subclass feature text (Bonus Proficiency, Blessings of Knowledge, ...),
	 * via the conservative text scanner: fixed grants apply automatically, "of your choice" grants become choices.
	 */
	_getFeatureGrantBag () {
		const out = {skills: [], languages: [], tools: [], armor: [], weapons: [], skillChoices: [], languageChoices: [], toolChoices: []};
		const G = globalThis.CharacterBuilderFeatureGrants;
		if (!G || !this.cls) return out;
		for (const f of this._getGrantFeatures()) {
			if (R().isExpertiseFeature(f)) continue; // handled by the expertise picker
			const g = G.scanFeatureGrants(f);
			out.skills.push(...g.skills.map(s => s.replace(/_/g, " ")));
			out.languages.push(...g.languages.map(R().titleCase));
			out.tools.push(...g.tools.map(R().titleCase));
			out.armor.push(...g.armor);
			out.weapons.push(...g.weapons);
			g.skillChoices.forEach((c, i) => out.skillChoices.push({id: `fg:${f.name}:s${i}`, kind: "skill", label: f.name, from: c.from, count: c.count, expertiseOnChosen: !!c.expertiseOnChosen}));
			g.languageChoices.forEach((c, i) => out.languageChoices.push({id: `fg:${f.name}:l${i}`, label: f.name, count: c.count}));
			g.toolChoices.forEach((c, i) => out.toolChoices.push({id: `fg:${f.name}:t${i}`, label: f.name, count: c.count}));
		}
		return out;
	}

	/** Structured feat benefits: fixed proficiencies plus the choices they need. */
	_getFeatGrantInfo () {
		const fixed = {skills: [], tools: [], languages: [], armor: [], weapons: [], saves: [], resist: [], senses: []};
		const groups = [];
		const allTools = [...R().ARTISAN_TOOLS, ...R().GAMING_SETS, ...R().MUSICAL_INSTRUMENTS, ...R().OTHER_TOOLS];
		const allLangs = [...R().getStandardLanguages(this._ruleset), ...R().EXOTIC_LANGUAGES];
		for (const f of this._getChosenFeats()) {
			const uid = uidOf(f);
			const sk = R().parseProficiencyBlock(f.skillProficiencies, {kind: "skill"});
			fixed.skills.push(...sk.fixed.filter(s => R().SKILLS[s]));
			sk.choices.forEach((c, i) => groups.push({id: `fe:${uid}:sk${i}`, kind: "skill", label: `${f.name}: skill proficiency`, from: c.from?.length ? c.from : Object.keys(R().SKILLS), count: c.count}));
			const tl = R().parseProficiencyBlock(f.toolProficiencies, {kind: "tool"});
			fixed.tools.push(...tl.fixed.map(R().titleCase));
			tl.choices.forEach((c, i) => groups.push({id: `fe:${uid}:tl${i}`, kind: "tool", label: `${f.name}: tool proficiency`, from: c.from?.length ? c.from : allTools, count: c.count}));
			const lg = R().parseProficiencyBlock(f.languageProficiencies, {kind: "language"});
			fixed.languages.push(...lg.fixed.map(R().titleCase));
			lg.choices.forEach((c, i) => groups.push({id: `fe:${uid}:lg${i}`, kind: "language", label: `${f.name}: language`, from: c.from?.length ? c.from.map(R().titleCase) : allLangs, count: c.count}));
			(f.skillToolLanguageProficiencies?.[0]?.choose || []).forEach((c, i) => {
				const from = [];
				if ((c.from || []).includes("anySkill")) from.push(...Object.keys(R().SKILLS));
				if ((c.from || []).includes("anyTool") || (c.from || []).includes("anyArtisansTool")) from.push(...allTools);
				if ((c.from || []).includes("anyLanguage")) from.push(...allLangs);
				groups.push({id: `fe:${uid}:stl${i}`, kind: "skilltool", label: `${f.name}: skills or tools`, from, count: c.count || 1});
			});
			const sv = f.savingThrowProficiencies?.[0];
			if (sv) {
				Object.keys(sv).filter(k => sv[k] === true && R().ABILITIES.includes(k)).forEach(ab => fixed.saves.push(ab));
				if (sv.choose) {
					// Resilient-style feats: the saving throw is the ability you increased, not a separate pick
					if (f.ability?.[0]?.choose) fixed.saves.push(...(this._state.featAbilityPicks?.[uid]?.[0] || []).filter(Boolean));
					else groups.push({id: `fe:${uid}:sv`, kind: "save", label: `${f.name}: saving throw`, from: sv.choose.from || R().ABILITIES, count: sv.choose.count || 1});
				}
			}
			const ex = f.expertise?.[0];
			if (ex?.anyProficientSkill) groups.push({id: `fe:${uid}:ex`, kind: "expertise", label: `${f.name}: expertise`, from: null, count: ex.anyProficientSkill});
			const ar = f.armorProficiencies?.[0];
			if (ar) Object.keys(ar).filter(k => ar[k] === true).forEach(k => fixed.armor.push(k === "shield" ? "shields" : `${k} armor`));
			const wp = f.weaponProficiencies?.[0];
			if (wp) Object.keys(wp).filter(k => wp[k] === true).forEach(k => fixed.weapons.push(/^(simple|martial)$/.test(k) ? `${k} weapons` : R().titleCase(R().stripUid(k))));
			(f.resist || []).filter(r => typeof r === "string").forEach(r => fixed.resist.push(r));
			const sen = f.senses?.[0];
			if (sen) Object.entries(sen).forEach(([k, v]) => { if (typeof v === "number") fixed.senses.push(`${R().titleCase(k)} ${v} ft.`); });
		}
		return {fixed, groups};
	}

	_getFeatAbilitySets () {
		return this._getChosenFeats()
			.filter(f => !this._isFeatAbilityHandledElsewhere(f))
			.map(f => ({feat: f, set: R().getAbilityOptionSets(f.ability)[0]}))
			.filter(x => x.set && (x.set.choices.length || Object.keys(x.set.fixed).length));
	}

	_isFeatAbilityHandledElsewhere () { return false; }

	_getFeatAbilityBonusMap () {
		const out = Object.fromEntries(R().ABILITIES.map(a => [a, 0]));
		for (const {feat, set} of this._getFeatAbilitySets()) {
			const b = R().resolveAbilityBonuses(set, this._state.featAbilityPicks?.[uidOf(feat)] || []);
			for (const ab of R().ABILITIES) out[ab] += b[ab];
		}
		return out;
	}

	/** Choice groups shown in the "benefits" section (feats, choices written only in feature text; level-up adds more). */
	_getBenefitGroups () { return [...this._getFeatGrantInfo().groups, ...this._getTextChoiceGroups()]; }

	/** Class/subclass levels gained now, for choices written only in feature text (Favored Enemy, Kensei weapons…). */
	_getTextChoiceSources () {
		return this.cls ? [{cls: this.cls, subclass: this.subclass, levels: [1]}] : [];
	}

	_getTextChoiceInfo () {
		const out = {choices: [], fixed: {skills: [], tools: [], languages: [], weapons: []}};
		for (const src of this._getTextChoiceSources()) {
			const r = R().getTextChoices({...src, isModern: this._isModern});
			out.choices.push(...r.choices);
			for (const k of Object.keys(out.fixed)) out.fixed[k].push(...r.fixed[k]);
		}
		out.choices.push(...R().getFeatTextChoices(this._getChosenFeats(), {isModern: this._isModern}));
		return out;
	}

	_getKnownLanguagesForChoices () { return this.languages || []; }

	_getTextChoiceGroups () {
		const allLangs = [...R().getStandardLanguages(this._ruleset), ...R().EXOTIC_LANGUAGES];
		const have = new Set(this._getKnownLanguagesForChoices());
		return this._getTextChoiceInfo().choices.map(c => ({
			id: c.id,
			kind: c.kind,
			label: c.label,
			count: c.count,
			from: c.kind === "language" ? allLangs.filter(l => !have.has(l)) : c.from,
			expertiseOnChosen: c.expertise,
			noteKey: c.kind === "note" ? c.key : null,
		}));
	}

	get _benefitsTitle () { return "More choices from your features & feats"; }

	_validateFeatBenefits () {
		for (const g of this._getBenefitGroups()) if ((this._state.featGrantPicks?.[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
		for (const {feat, set} of this._getFeatAbilitySets()) {
			const err = R().validateAbilityPicks(set, this._state.featAbilityPicks?.[uidOf(feat)] || []);
			if (err) return `${feat.name}: ${err}`;
		}
		return null;
	}

	/** Proficient skills for expertise pickers. */
	_getProficientSkillsForExpertise () { return this.skills; }

	_renderFeatBenefits (main) {
		const groups = this._getBenefitGroups();
		const abilitySets = this._getFeatAbilitySets();
		if (!groups.length && !abilitySets.length) return;
		const st = this._state;
		const sec = h("section", {class: "cb__feature-choice"});
		main.appendChild(sec);
		sec.appendChild(h("h3", {class: "cb__subhead"}, this._benefitsTitle));
		for (const {feat, set} of abilitySets) {
			sec.appendChild(h("div", {class: "cb__ms-label"}, feat.savingThrowProficiencies?.[0]?.choose ? `${feat.name}: ability increase (you also gain proficiency in its saving throw)` : `${feat.name}: ability increase`));
			this._renderBonusPicker(sec, set, st.featAbilityPicks?.[uidOf(feat)] || [], (picks) => this._set({featAbilityPicks: {...(st.featAbilityPicks || {}), [uidOf(feat)]: picks}}));
		}
		const have = {
			skill: new Set(this._getProficientSkillsForExpertise()),
			save: new Set(this._getCurrentSaves()),
		};
		const rendered = groups.map(g => {
			let from = g.from;
			if (g.kind === "expertise") from = [...have.skill];
			if (g.kind === "save") from = (g.from || []).filter(ab => !have.save.has(ab));
			if (g.kind === "skill") from = (g.from || []).filter(sk => !have.skill.has(sk));
			const label = g.kind === "save" ? (v) => R().ABILITY_NAMES[v] : null;
			return {...g, from, labelFn: label};
		});
		for (const g of rendered) {
			const cur = st.featGrantPicks?.[g.id] || [];
			sec.appendChild(h("div", {class: "cb__ms-label"}, `${g.label} — choose ${g.count}`, h("span", {class: "cb__count"}, ` ${cur.length}/${g.count}`)));
			sec.appendChild(h("div", {class: "cb__chips cb__chips--pick"}, (g.from || []).map(v => {
				const on = cur.includes(v);
				return h("button", {
					class: `cb__chip cb__chip--btn ${on ? "cb__chip--on" : ""}`,
					disabled: !on && cur.length >= g.count,
					onClick: () => this._set({featGrantPicks: {...(st.featGrantPicks || {}), [g.id]: on ? cur.filter(x => x !== v) : [...cur, v]}}),
				}, g.labelFn ? g.labelFn(v) : R().titleCase(v));
			})));
		}
	}

	_getCurrentSaves () { return this.cls?.proficiency || []; }

	/** Everything granted by features + feats, resolved with the player's picks (used when exporting). */
	_getResolvedGrants () {
		const bag = this._getFeatureGrantBag();
		const {fixed} = this._getFeatGrantInfo();
		const groups = this._getBenefitGroups();
		const picks = (id) => this._state.featGrantPicks?.[id] || [];
		const out = {
			skills: [...bag.skills, ...fixed.skills],
			tools: [...bag.tools, ...fixed.tools],
			languages: [...bag.languages, ...fixed.languages],
			armor: [...bag.armor, ...fixed.armor],
			weapons: [...bag.weapons, ...fixed.weapons],
			saves: [...fixed.saves],
			expertise: [],
			resist: [...fixed.resist],
			senses: fixed.senses,
			notes: {}, // text-only choices shown on the sheet (favored enemy, dragon ancestor…): {key: [values]}
		};
		const txt = this._getTextChoiceInfo().fixed;
		out.skills.push(...txt.skills);
		out.tools.push(...txt.tools);
		out.languages.push(...txt.languages);
		out.weapons.push(...txt.weapons);
		for (const g of groups) {
			const p = picks(g.id);
			if (g.kind === "skill") out.skills.push(...p);
			if (g.kind === "tool") out.tools.push(...p);
			if (g.kind === "language") out.languages.push(...p);
			if (g.kind === "save") out.saves.push(...p);
			if (g.kind === "expertise") out.expertise.push(...p);
			if (g.kind === "skilltool") p.forEach(v => (R().SKILLS[v] ? out.skills : out.tools).push(R().SKILLS[v] ? v : R().titleCase(v)));
			if (g.kind === "weapon") out.weapons.push(...p);
			if (g.kind === "resist") out.resist.push(...p);
			if (g.kind === "note" && p.length) (out.notes[g.noteKey] ||= []).push(...p);
			if (g.expertiseOnChosen && g.kind === "skill") out.expertise.push(...p);
		}
		// Expertise in skills chosen through a feature that grants it (Knowledge Domain)
		for (const g of bag.skillChoices) if (g.expertiseOnChosen) out.expertise.push(...(this._state.skillPicks?.[g.id] || this._state.featGrantPicks?.[g.id] || []));
		return out;
	}

	/* -------------------------------------------- spell lists: class + subclass/background/feat expansions */

	/** The chosen subclass spell option (Genie kind, Land terrain, Divine Soul affinity), if any. */
	_getSubclassOption () { return this._state.subSubclass || null; }

	/** Entities whose "expanded" spells join your class list, with a label for the spell cards. */
	_getExpandedSources (ctx) {
		const sub = ctx?.subclass || this.subclass;
		const opt = this._getSubclassOption();
		return [
			sub ? {ent: sub, label: `${sub.shortName || sub.name}${opt ? ` (${opt})` : ""}`, option: opt} : null,
			this.background ? {ent: this.background, label: this.background.name} : null,
			this.race ? {ent: this.race, label: this.race.name} : null,
			...this._getChosenFeats().map(f => ({ent: f, label: f.name})),
		].filter(Boolean);
	}

	/**
	 * Every spell the character may pick for a class at a level: the class list plus expanded lists from the
	 * subclass (and its chosen option), background, species and feats. Also records each extra spell's origin.
	 */
	async _pGetSpellPool ({cls, subclass = null, classLevel = 1, maxLvl}) {
		const detailed = await this._data.pGetClassSpellsDetailed(cls, maxLvl, {subclass, subSubclass: subclass ? this._getSubclassOption() : null});
		const all = await this._data.pGetSpells();
		this._spellOrigins = new Map();
		const byUid = new Map();
		for (const {sp, origin} of detailed) {
			byUid.set(uidOf(sp), sp);
			if (origin) this._spellOrigins.set(uidOf(sp), origin);
		}
		// Bard Magical Secrets: spells from other classes' lists (2014: any class at 10, Lore at 6; 2024: Bard,
		// Cleric, Druid and Wizard lists at 10)
		const secretsLevel = cls.name !== "Bard" ? null : (!this._isModern && /^lore$/i.test(subclass?.shortName || "")) ? 6 : 10;
		if (secretsLevel && classLevel >= secretsLevel) {
			const lists = this._isModern ? ["Bard", "Cleric", "Druid", "Wizard"] : null;
			for (const sp of all) {
				if (sp.level > maxLvl || byUid.has(uidOf(sp))) continue;
				const classes = Renderer.spell.getCombinedClasses(sp, "fromClassList") || [];
				if (!classes.length || (lists && !classes.some(c => lists.includes(c.name)))) continue;
				if (this._isModern ? !classes.some(c => c.source === "XPHB") : !classes.some(c => c.source !== "XPHB")) continue;
				byUid.set(uidOf(sp), sp);
				this._spellOrigins.set(uidOf(sp), "Magical Secrets");
			}
		}
		for (const src of this._getExpandedSources({subclass})) {
			for (const ref of R().getExpandedSpells(src.ent, {classLevel, maxSpellLevel: maxLvl, optionName: src.option})) {
				const [name, source] = ref.split("|");
				const sp = all.find(s => s.name.toLowerCase() === name && (!source || s.source.toLowerCase() === source)) || all.find(s => s.name.toLowerCase() === name);
				if (!sp || sp.level > maxLvl) continue;
				const uid = uidOf(sp);
				if (!byUid.has(uid)) byUid.set(uid, sp);
				if (!this._spellOrigins.has(uid)) this._spellOrigins.set(uid, src.label);
			}
		}
		this._alwaysShownSpells = new Set(this._spellOrigins.keys());
		return [...byUid.values()].sort((a, b) => a.level - b.level || SortUtil.ascSortLower(a.name, b.name));
	}

	/**
	 * What the subclass calls its option: the feature that offers it (Genie kind, Divine Soul's "Divine Magic"
	 * affinity, Land's terrain, Giant Power's cantrip), or the defs in subclass-options.js.
	 */
	_getSubclassOptionLabel (subclass) {
		if (!subclass) return "option";
		const known = {"genie": "genie kind", "divine soul": "divine affinity", "land": "land type", "vestige": "vestige", "giant": "Giant Power cantrip", "arcane archer": "Arcane Archer Lore cantrip"};
		const key = String(subclass.shortName || subclass.name).toLowerCase().replace(/^the /, "");
		if (known[key]) return known[key];
		const names = R().getSpellOptionNames(subclass);
		const f = (subclass.subclassFeatures || []).flat().find(f => f?.level && f.name !== subclass.name && names.some(n => JSON.stringify(f.entries || "").toLowerCase().includes(n.split(" & ")[0].toLowerCase())));
		return f ? `${f.name} option` : `${subclass.shortName || subclass.name} option`;
	}

	/** The spells (and short description) an option block adds, for its card and detail panel. */
	_getSubclassOptionInfo (subclass, name) {
		const blk = R().getAdditionalSpellBlock(subclass, name);
		const fixed = [];
		const lists = [];
		const walk = (v, key) => {
			if (typeof v === "string") (key === "expanded" ? lists : fixed).push(v.split("#")[0]);
			else if (Array.isArray(v)) v.forEach(x => walk(x, key));
			else if (v?.all) lists.push(`all ${String(v.all).replace(/level=([\d;]+)\|class=(\w+)/i, (_, l, c) => `level ${l.replace(/;/g, "/")} ${c}`)} spells`);
			else if (v?.choose) fixed.push(`a spell of your choice (${String(v.choose).replace(/\|/g, ", ").replace(/=/g, " ")})`);
			else if (v && typeof v === "object") Object.values(v).forEach(x => walk(x, key));
		};
		for (const key of ["known", "prepared", "innate", "expanded"]) walk(blk?.[key], key);
		return {fixed: [...new Set(fixed)], lists: [...new Set(lists)]};
	}

	/**
	 * Pick a subclass option (Genie kind, Divine Soul affinity, Land terrain…) as full cards with what each adds.
	 * Required: the step can't be completed without it.
	 */
	_renderSubclassOptionPicker (parent, subclass, {onChange} = {}) {
		const names = R().getSpellOptionNames(subclass);
		if (!names.length) return;
		const cur = this._getSubclassOption();
		const sec = h("section", {class: "cb__feature-choice cb__subclass-option"});
		parent.appendChild(sec);
		const label = this._getSubclassOptionLabel(subclass);
		sec.appendChild(h("h3", {class: "cb__subhead"}, `Choose your ${label}`, h("span", {class: "cb__count"}, ` ${cur ? 1 : 0}/1`)));
		sec.appendChild(h("p", {class: "cb__muted"}, "Required — this decides which extra spells you get."));
		const items = names.map(n => ({name: n, source: subclass.source, _opt: n}));
		const fmtSpell = (s) => renderTags(`{@spell ${s}}`);
		this._renderPicker(sec, {
			items,
			memoKey: `subopt:${subclass.name}`,
			selected: cur ? [uidOf({name: cur, source: subclass.source})] : [],
			card: (it) => {
				const info = this._getSubclassOptionInfo(subclass, it._opt);
				return {subtitle: [...info.fixed.map(s => s.replace(/\|.*$/, "")), ...info.lists].slice(0, 4).map(x => R().titleCase(x)).join(", ")};
			},
			detail: (it) => {
				const info = this._getSubclassOptionInfo(subclass, it._opt);
				return h("div", {},
					h("h3", {class: "cb__detail-title"}, it.name),
					info.fixed.length ? h("div", {}, h("div", {class: "cb__field-label"}, "You gain"), h("div", {class: "cb__chips"}, info.fixed.map(s => h("span", {class: "cb__chip cb__chip--fixed", html: /of your choice/.test(s) ? s : fmtSpell(s)})))) : null,
					info.lists.length ? h("div", {}, h("div", {class: "cb__field-label"}, "Added to your spell list"), h("ul", {}, info.lists.map(s => h("li", {html: /^all /.test(s) ? s : fmtSpell(s)})))) : null,
				);
			},
			onChange: ([uid]) => {
				const n = items.find(it => uidOf(it) === uid)?._opt;
				if (!n) return;
				if (onChange) onChange(n);
				else this._set({subSubclass: n, spellPicks: {cantrips: [], spells: [], spellbook: []}});
			},
		});
	}

	/* -------------------------------------------- feature choices */

	/** All choices the Features step needs, derived from class/subclass/race/background data. */
	_getFeatureChoices () {
		const out = [];
		const c = this.cls;
		if (!c) return out;
		// (Subclasses gained at level 1 are chosen in the Class step, so their grants are known before Proficiencies)

		for (const src of [c, this.subclass].filter(Boolean)) {
			R().getOptionalFeatureGrants(src, 1).forEach((g, i) => out.push({id: `optf:${src.name}:${i}`, kind: "optionalfeature", label: g.name, count: g.count, featureType: g.featureType}));
			R().getFeatGrants(src, 1).forEach((g, i) => out.push({id: `featp:${src.name}:${i}`, kind: "feat", label: g.name, count: g.count, category: g.category}));
		}
		// Feature options blocks (e.g. 2024 Divine Order / Primal Order)
		[...R().getClassFeaturesAtLevel(c, 1), ...R().getSubclassFeaturesAtLevel(this.subclass, 1)].forEach(f => {
			R().findFeatureOptionBlocks(f)
				// Lists of optional features (e.g. Battle Master's maneuvers) are chosen via their own progression
				.filter(blk => !blk.options.every(o => o.optionalfeature || (this._data.optionalFeatures || []).some(of => of.name === o.name)))
				.forEach((blk, i) => out.push({id: `fopt:${f.name}:${i}`, kind: "featureOption", label: blk.label || f.name, count: blk.count, options: blk.options}));
		});
		// Weapon mastery (2024)
		const nMastery = R().getWeaponMasteryCount(c, 1);
		if (nMastery) out.push({id: "mastery", kind: "mastery", label: "Weapon Mastery", count: nMastery});
		// Race feats (Variant Human / Custom Lineage / 2024 Human "Versatile")
		(this.race?.feats || []).forEach((fb, i) => {
			if (fb.any) out.push({id: `racefeat${i}`, kind: "feat", label: `${this._isModern ? "Species" : "Race"} feat`, count: fb.any, category: null});
			else if (fb.anyFromCategory) out.push({id: `racefeat${i}`, kind: "feat", label: `${this._isModern ? "Species" : "Race"} feat`, count: fb.anyFromCategory.count || 1, category: fb.anyFromCategory.category});
		});
		// Background feats (2024 origin feat; fixed, may itself need choices). Several alternatives listed side by side
		// (e.g. BMT "Rewarded": Lucky, Magic Initiate or Skilled) mean you choose one of them.
		const bgFeats = this.background?.feats || [];
		const bgFixed = bgFeats.map(fb => Object.keys(fb).filter(k => fb[k] === true)).filter(a => a.length);
		if (bgFixed.length > 1) out.push({id: "bgfeat-choice", kind: "feat", label: "Background feat (choose one)", count: 1, featUids: bgFixed.flat()});
		else {
			bgFeats.forEach((fb, i) => {
				const fixed = Object.keys(fb).filter(k => fb[k] === true);
				if (fixed.length) out.push({id: `bgfeat${i}`, kind: "fixedFeat", label: "Origin feat", feats: fixed});
				else if (fb.anyFromCategory) out.push({id: `bgfeat${i}`, kind: "feat", label: "Origin feat", count: fb.anyFromCategory.count || 1, category: fb.anyFromCategory.category});
			});
		}
		return out;
	}

	_getChosenFeats () {
		const feats = [];
		for (const ch of this._getFeatureChoicesSafe()) {
			if (ch.kind === "feat") (this._state.featPicks[ch.id] || []).forEach(uid => { const f = this._data.findFeat(uid); if (f) feats.push(f); });
			if (ch.kind === "fixedFeat") {
				ch.feats.forEach(uid => {
					const f = this._data.findFeat(uid);
					if (!f) return;
					// "magic initiate; cleric|xphb": the granting background fixes the spell list
					const hint = /;\s*([^|]+)/.exec(String(uid))?.[1]?.trim().toLowerCase();
					feats.push(hint ? {...f, _spellListHint: hint} : f);
				});
			}
		}
		return feats;
	}

	_getFeatureChoicesSafe () {
		if (this._inFeatureChoices) return [];
		this._inFeatureChoices = true;
		try { return this._getFeatureChoices(); } finally { this._inFeatureChoices = false; }
	}

	_getChosenOptionalFeatures () {
		const out = [];
		for (const [id, uids] of Object.entries(this._state.optFeaturePicks)) {
			if (!this._getFeatureChoicesSafe().some(c => c.id === id)) continue;
			uids.forEach(uid => { const of = this._data.find("optionalFeatures", uid); if (of) out.push(of); });
		}
		return out;
	}

	/* -------------------------------------------- spells */

	get spellCounts () {
		const c = this.cls;
		if (!c) return {cantrips: 0, spells: 0, spellbook: 0};
		return R().getSpellCounts(c, 1, this.scores, this.subclass);
	}

	/** Cantrips get their own step — they don't count against spell limits. */
	get _hasCantripChoices () {
		return !!(this.spellCounts.cantrips || this._getExtraSpellGroups().some(g => this._isCantripFilter(g.filter)));
	}

	get _hasLeveledChoices () {
		const n = this.spellCounts;
		return !!(n.spells || n.spellbook || this._getExtraSpellGroups().some(g => !this._isCantripFilter(g.filter)));
	}

	/** True if an additionalSpells "choose" filter only allows cantrips (e.g. "level=0|class=Wizard"). */
	_isCantripFilter (choose) {
		const m = String(typeof choose === "string" ? choose : (choose?.fromFilter || "")).match(/(?:^|\|)level=([^|]*)/i);
		return !!m && m[1].split(";").every(x => x.trim() === "0");
	}

	/** Which half of the spell UI is being rendered: "cantrips", "spells", or null (both). */
	get _spellPart () {
		const id = this._state.step;
		return /cantrips$/.test(id) ? "cantrips" : /spells$/.test(id) ? "spells" : null;
	}

	/** Spell choices granted by feats/race (e.g. Magic Initiate, High Elf cantrip). */
	_getExtraSpellGroups () {
		return this._collectChooseSpellGroups([
			...this._getChosenFeats().map(f => ({ent: f, label: f.name})),
			{ent: this.race, label: this.race?.name},
			{ent: this.subclass, label: this.subclass?.name, isSubclass: true, option: this._getSubclassOption()},
		], 1);
	}

	/**
	 * "Choose a spell" groups from additionalSpells (feats like Magic Initiate, species, subclasses).
	 * Entities with several spell lists (Magic Initiate: Bard, Cleric, …) use the list picked in `spellListPicks`.
	 * Only choices unlocked by `level` (character level keys) are included.
	 */
	_collectChooseSpellGroups (sources, level) {
		const groups = [];
		for (const src of sources) {
			const {ent, label} = src;
			const blocks = ent?.additionalSpells;
			if (!label || !blocks?.length) continue;
			// Subclasses: the block is the chosen subclass option (Land terrain, Divine Soul affinity) — no separate list pick
			const optNames = src.isSubclass ? R().getSpellOptionNames(ent) : [];
			if (optNames.length && !src.option) continue; // option not chosen yet
			const optIx = optNames.length ? optNames.findIndex(n => n.toLowerCase() === String(src.option).toLowerCase()) : -1;
			const hintIx = ent._spellListHint ? blocks.findIndex(b => String(b.name || "").toLowerCase().startsWith(ent._spellListHint)) : -1;
			const ix = optIx >= 0 ? optIx : hintIx >= 0 ? hintIx : src.isSubclass ? 0 : Math.min(Number(this._state.spellListPicks?.[label]) || 0, blocks.length - 1);
			const listChoice = blocks.length > 1 && hintIx < 0 && !src.isSubclass ? {label, names: blocks.map((b, i) => b.name || `List ${i + 1}`), ix} : null;
			// Keys are character levels (feats, species) or class levels (subclasses: `src.level`); `src.fromLevel`
			// limits to choices first unlocked from that level (level-up: only this level's new ones)
			const maxLvl = src.level ?? level;
			const minLvl = src.fromLevel ?? 0;
			const walk = (obj, prefix, depth) => {
				for (const [k, v] of Object.entries(obj || {})) {
					if (depth === 0 && k === "expanded") continue;
					if (depth === 1 && /^\d+$/.test(k) && (Number(k) > maxLvl || Number(k) < minLvl)) continue; // not unlocked at this level
					if (Array.isArray(v)) {
						v.forEach((it, i) => { if (it && typeof it === "object" && it.choose) groups.push({id: `${label}:${ix}:${prefix}${k}:${i}`, label, filter: it.choose, count: it.count || 1, listChoice}); });
					} else if (v && typeof v === "object") walk(v, `${prefix}${k}.`, depth + 1);
				}
			};
			walk(blocks[ix], "", 0);
		}
		return groups;
	}

	/** Spell-list picker (e.g. Magic Initiate: Bard / Cleric / …), shown once per entity on each spell step. */
	_renderSpellListChoice (main, g, shown) {
		if (!g.listChoice || shown.has(g.label)) return;
		const isCantripStep = this._spellPart === "cantrips";
		if (this._spellPart && this._isCantripFilter(g.filter) !== isCantripStep) return;
		shown.add(g.label);
		const {label, names, ix} = g.listChoice;
		main.appendChild(h("div", {class: "cb__field-label"}, `${label}: choose a spell list`));
		main.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"}, names.map((n, i) => h("button", {
			class: `cb__seg ${i === ix ? "cb__seg--active" : ""}`,
			type: "button",
			onClick: () => {
				if (i === ix) return;
				// Picks from the previous list no longer apply
				const spellPicks = Object.fromEntries(Object.entries(this._state.spellPicks || {}).filter(([k]) => !k.startsWith(`${label}:`)));
				this._set({spellListPicks: {...(this._state.spellListPicks || {}), [label]: i}, spellPicks});
			},
		}, n))));
	}

	/* -------------------------------------------- companions */

	/** Every spell, by uid, once loaded (companion grants read chosen spells synchronously). */
	_getSpellIndex () {
		if (this._spellIndex) return this._spellIndex;
		if (!this._pSpellIndex) {
			this._pSpellIndex = this._data.pGetSpells().then(all => {
				this._spellIndex = new Map(all.map(sp => [uidOf(sp), sp]));
				this._render();
			});
		}
		return null;
	}

	/** Spells picked on this build (cantrips, spells, spellbook, feat/species/subclass picks). */
	_getChosenSpellEnts () {
		const idx = this._getSpellIndex();
		if (!idx) return [];
		return [...new Set(Object.values(this._state.spellPicks || {}).flat())].map(u => idx.get(u)).filter(Boolean);
	}

	/** What this build gains now that could come with a companion: features (and the named parts inside them), options, spells. */
	_getCompanionSourceEnts () {
		if (!this.cls) return [];
		return [...R().getClassFeaturesAtLevel(this.cls, 1), ...R().getSubclassFeaturesAtLevel(this.subclass, 1), ...this._getChosenOptionalFeatures(), ...this._getChosenSpellEnts()];
	}

	/** Companions the rules give this character now (one per role), minus ones it already has. */
	_getCompanionGrants () {
		const named = [];
		const walk = (e) => {
			if (!e || typeof e !== "object") return;
			if (Array.isArray(e)) { e.forEach(walk); return; }
			if (e.name) named.push(e);
			if (Array.isArray(e.entries)) e.entries.forEach(walk);
		};
		this._getCompanionSourceEnts().forEach(walk);
		const idx = this._getSpellIndex();
		const core = this._isModern ? "xphb" : "phb";
		const getSpell = (name) => idx ? [...idx.values()].filter(sp => sp.name.toLowerCase() === name).sort((a, b) => Number(b.source.toLowerCase() === core) - Number(a.source.toLowerCase() === core))[0] : null;
		const have = this._getExistingCompanions();
		return R().getCompanionGrants(named, {getSpell}).filter(g => !have.some(c => c.grant === g.slot));
	}

	_getExistingCompanions () { return []; }

	/** Is this companion part of a class feature (always have it) rather than a spell you may or may not cast? */
	_isCompanionRequired (g) { return !["familiar", "steed", "greater-steed"].includes(g.slot); }

	/** Stat blocks for every creature a grant allows (loaded once; re-renders when ready). */
	_getCompanionPool (g) {
		const cache = (this._creatureCache ||= new Map());
		if (g.rule === "beastMaster2014") {
			// Ranger's Companion: a beast no larger than Medium, challenge rating 1/4 or lower (Monster Manual)
			if (!this._pBeastPool) {
				this._pBeastPool = DataUtil.loadJSON(`${Renderer.get().baseUrl || ""}data/bestiary/bestiary-mm.json`).then(d => {
					const crOk = (cr) => ["0", "1/8", "1/4"].includes(String(typeof cr === "object" ? cr.cr : cr));
					this._beastPool = (d.monster || []).filter(m => (typeof m.type === "string" ? m.type : m.type?.type) === "beast" && (Array.isArray(m.size) ? m.size : [m.size]).every(sz => ["T", "S", "M"].includes(sz)) && crOk(m.cr))
						.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
					this._render();
				}).catch(() => { this._beastPool = []; });
			}
			if (!this._beastPool) return null;
		}
		const pending = g.creatures.filter(c => !cache.has(`${c.name}|${c.source}`.toLowerCase()));
		if (pending.length) {
			Promise.all(pending.map(async c => {
				const k = `${c.name}|${c.source}`.toLowerCase();
				cache.set(k, undefined);
				cache.set(k, await Renderer.character._pGetCreature(c.name, c.source) || null);
			})).then(() => this._render());
			return null;
		}
		if (g.creatures.some(c => cache.get(`${c.name}|${c.source}`.toLowerCase()) === undefined)) return null;
		const listed = g.creatures.map(c => cache.get(`${c.name}|${c.source}`.toLowerCase())).filter(Boolean);
		return [...listed, ...(g.rule === "beastMaster2014" ? this._beastPool : [])]
			.filter((m, i, a) => a.findIndex(o => uidOf(o) === uidOf(m)) === i);
	}

	/** Context for companion stats that scale with their owner ("5 + five times your ranger level"). */
	_getCompanionStatCtx () {
		return {pb: R().profBonus(1), scores: this.scores, level: 1, spellLevel: null};
	}

	_getCompanionStats (mon, g, ctx = this._getCompanionStatCtx()) {
		const spellLevel = g.slot === "steed" ? 2 : g.slot === "greater-steed" ? 4 : ctx.spellLevel;
		const c2 = {...ctx, spellLevel};
		const hp = mon.hp?.average ?? R().resolveCompanionStat(mon.hp?.special, c2);
		const ac0 = mon.ac?.[0];
		const ac = typeof ac0 === "number" ? ac0 : ac0?.ac ?? R().resolveCompanionStat(ac0?.special, c2);
		return {hp: hp ?? 1, ac: ac ?? 10};
	}

	_renderStep_companion (main) { this._renderCompanionChoices(main); }

	_renderCompanionChoices (main) {
		const st = this._state;
		const grants = this._getCompanionGrants();
		main.appendChild(h("p", {class: "cb__lead"}, "Your features or spells give you a companion. Only the creatures the rules allow are shown — click one to read its stat block. You can name it too."));
		for (const g of grants) {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, g.label, h("span", {class: "cb__muted"}, ` — from ${g.from}`)));
			if (!this._isCompanionRequired(g)) sec.appendChild(h("p", {class: "cb__muted"}, "Optional — you can also choose it later, when you cast the spell."));
			const pool = this._getCompanionPool(g);
			if (!pool) { sec.appendChild(h("div", {class: "cb__loading cb__loading--inline"}, h("div", {class: "cb__spinner"}), "Loading creatures…")); continue; }
			const cur = this._getCompanionPick(g, pool);
			const crTxt = (m) => m.cr != null ? `CR ${typeof m.cr === "object" ? m.cr.cr : m.cr}` : null;
			this._renderPicker(sec, {
				items: pool,
				memoKey: `comp:${g.slot}`,
				selected: cur ? [cur.uid] : [],
				searchPlaceholder: "Search creatures…",
				card: (m) => {
					const stats = this._getCompanionStats(m, g);
					const size = (Array.isArray(m.size) ? m.size : [m.size]).filter(Boolean).map(x => Parser.sizeAbvToFull(x)).join("/");
					return {subtitle: [size, typeof m.type === "string" ? m.type : m.type?.type, crTxt(m)].filter(x => typeof x === "string" && x).join(" • "), tags: [`HP ${stats.hp}`, `AC ${stats.ac}`]};
				},
				detail: (m) => { try { return renderStatsBlock(Renderer.monster.getCompactRenderedString(m)); } catch (e) { return h("div", {}, m.name); } },
				onChange: ([uid]) => this._set({companionPicks: {...(st.companionPicks || {}), [g.slot]: {uid, name: cur?.name || ""}}}),
			});
			if (cur) {
				sec.appendChild(h("label", {class: "cb__field"}, h("span", {class: "cb__field-label"}, "Name (optional)"),
					h("input", {class: "form-control", value: cur.name || "", placeholder: "e.g. Hoot", onInput: (e) => { st.companionPicks = {...(st.companionPicks || {}), [g.slot]: {...cur, name: e.target.value}}; this._saveDraft?.(); }})));
			}
		}
	}

	/** The chosen creature for a grant; a single allowed creature (Steel Defender, Drake Companion…) is simply yours. */
	_getCompanionPick (g, pool = this._getCompanionPool(g)) {
		const pick = this._state.companionPicks?.[g.slot];
		if (pick) return pick;
		return pool?.length === 1 ? {uid: uidOf(pool[0]), name: ""} : null;
	}

	/** Chosen companions as sheet entries. */
	_getCompanionPayloads (ctx) {
		const out = [];
		for (const g of this._getCompanionGrants()) {
			const pool = this._getCompanionPool(g) || [];
			const pick = this._getCompanionPick(g, pool);
			const mon = pick && pool.find(m => uidOf(m) === pick.uid);
			if (!mon) continue;
			const {hp, ac} = this._getCompanionStats(mon, g, ctx);
			out.push({name: (pick.name || "").trim() || mon.name, creature: `${mon.name}|${mon.source}`, type: g.type, hp: {current: hp, max: hp}, ac, notes: `From ${g.from}`, active: true, grant: g.slot});
		}
		return out;
	}

	_validateCompanions () {
		for (const g of this._getCompanionGrants()) {
			if (!this._isCompanionRequired(g)) continue;
			const pool = this._getCompanionPool(g);
			if (!pool) return "Loading creatures…";
			if (pool.length && !this._getCompanionPick(g, pool)) return `Choose your ${g.label.toLowerCase()}`;
		}
		return null;
	}

	/* -------------------------------------------- step status */

	_steps () {
		return STEP_DEFS.filter(s => {
			// Only when the rules have you choose at level 1 (2014 Cleric, Sorcerer, Warlock); otherwise it's asked
			// once, by the level-up that reaches the subclass level
			if (s.id === "subclass") return this._needsSubclassNow;
			if (s.id === "features") return this._getFeatureChoicesSafe().length > 0 || this._getTextChoiceGroups().length > 0 || !this.cls;
			if (s.id === "cantrips") return !!this.cls && this._hasCantripChoices;
			if (s.id === "spells") return !this.cls || this._hasLeveledChoices;
			if (s.id === "companion") return this._getCompanionGrants().length > 0;
			return true;
		});
	}

	_validate (stepId) {
		const st = this._state;
		switch (stepId) {
			case "species": {
				if (!this.race) return `Choose a ${this._isModern ? "species" : "race"}`;
				const rc = this._getRaceChoices();
				const st = this._state;
				if (rc.isVersionRequired && !st.raceVersion) return `Choose your ${this._getRaceVersionLabel(rc.versions)}`;
				if (rc.spellAbilities && !rc.spellAbilities.includes(st.raceSpellAbility)) return "Choose the spellcasting ability for your species' spells";
				if (rc.sizes && !rc.sizes.includes(st.raceSize)) return "Choose your size";
				for (const [i, g] of rc.resists.entries()) if ((st.raceResist?.[i] || []).length < g.count) return "Choose your damage resistance";
				return null;
			}
			case "class":
				if (!this.cls) return "Choose a class";
				return null;
			case "subclass":
				if (!this.cls) return "Choose a class first";
				if (this._needsSubclassNow && !this.subclass) return `Choose your ${this.cls.subclassTitle || "subclass"}`;
				if (this.subclass && R().getSpellOptionNames(this.subclass).length && !this._getSubclassOption()) return `Choose your ${this._getSubclassOptionLabel(this.subclass)}`;
				return null;
			case "background": return this.background ? null : "Choose a background";
			case "companion": return this._validateCompanions();
			case "abilities": {
				const base = this._getBaseScores();
				if (st.abilityMethod === "pointbuy") {
					const spent = R().pointBuySpent(base);
					if (spent > R().POINT_BUY_BUDGET) return `Point buy over budget (${spent}/${R().POINT_BUY_BUDGET})`;
				}
				if (st.abilityMethod === "standard" || st.abilityMethod === "roll") {
					if (st.abilityMethod === "roll" && st.rolled.length !== 6) return "Roll your ability scores";
					const assigned = R().ABILITIES.map(ab => st.standardAssign[ab]).filter(v => v != null);
					if (assigned.length < 6) return "Assign a score to every ability";
				}
				const rErr = R().validateAbilityPicks(this._getRaceBonusSet(), this._getRaceBonusPicks());
				if (rErr) return rErr;
				const bErr = R().validateAbilityPicks(this._getBgBonusSet(), st.bgAbilityPicks);
				if (bErr) return bErr;
				return null;
			}
			case "proficiencies": {
				const {groups} = this._getSkillSources();
				for (const g of groups) if ((st.skillPicks[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				for (const g of this._getLanguageSources().groups) if ((st.languages[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				for (const g of this._getToolSources().groups) if ((st.tools[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				const nExp = this._getExpertiseCount();
				if (nExp && this.validExpertise.length < nExp) return `Expertise: choose ${nExp}`;
				return null;
			}
			case "features": {
				for (const ch of this._getFeatureChoicesSafe()) {
					if (ch.kind === "optionalfeature" && (st.optFeaturePicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "feat" && (st.featPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "featureOption" && (st.featureOptionPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "mastery" && st.masteries.length < ch.count) return `Weapon Mastery: choose ${ch.count}`;
				}
				return this._validateFeatBenefits();
			}
			case "cantrips": {
				const n = this.spellCounts;
				const sp = st.spellPicks;
				if ((sp.cantrips || []).length < n.cantrips) return `Choose ${n.cantrips} cantrips`;
				for (const g of this._getExtraSpellGroups()) if (this._isCantripFilter(g.filter) && (sp[g.id] || []).length < g.count) return `${g.label}: choose ${g.count} cantrip${g.count === 1 ? "" : "s"}`;
				return null;
			}
			case "spells": {
				const n = this.spellCounts;
				const sp = st.spellPicks;
				if (n.spellbook && (sp.spellbook || []).length < n.spellbook) return `Choose ${n.spellbook} spells for your spellbook`;
				if (this._preparedSpellPicks.length < n.spells) return `Choose ${n.spells} ${n.mode === "known" ? "known" : "prepared"} spells`;
				for (const g of this._getExtraSpellGroups()) if (!this._isCantripFilter(g.filter) && (sp[g.id] || []).length < g.count) return `${g.label}: choose ${g.count} spell${g.count === 1 ? "" : "s"}`;
				return null;
			}
			case "equipment": return null;
			case "details": return st.name?.trim() ? (st.alignment ? null : "Choose an alignment") : "Give your character a name";
			case "review": {
				for (const s of this._steps()) if (s.id !== "review" && this._validate(s.id)) return `${this._stepLabel(s)}: ${this._validate(s.id)}`;
				return null;
			}
		}
		return null;
	}

	_stepLabel (s) {
		if (s.id === "subclass" && this.cls?.subclassTitle) return this.cls.subclassTitle;
		return !this._isModern && s.labelClassic ? s.labelClassic : s.label;
	}

	/* -------------------------------------------- render: shell */

	_render () {
		if (!this._data) return;
		const steps = this._steps();
		if (!steps.some(s => s.id === this._state.step)) this._state.step = steps[0].id;
		const ixStep = steps.findIndex(s => s.id === this._state.step);
		const cur = steps[ixStep];

		const scrollY = this._elMain?.scrollTop || 0;
		this._pickerIx = 0; // pickers are keyed by their order within the step (see _renderPicker)
		this._root.innerHTML = "";

		const header = h("div", {class: "cb__header"},
			h("div", {class: "cb__title"}, this._title),
			this._isNameEditable === false ? null : h("input", {
				class: "form-control cb__name-input",
				placeholder: "Character name",
				value: this._state.name || "",
				maxlength: 60,
				"aria-label": "Character name",
				onInput: (e) => this._set({name: e.target.value}, {rerender: false}),
			}),
			this._headerExtras?.() || null,
			h("span", {class: `cb__ruleset cb__ruleset--${this._ruleset}`, title: "Change in Preferences → Ruleset"}, this._isModern ? "2024 rules" : "2014 rules"),
			h("button", {class: "ve-btn ve-btn-default ve-btn-sm cb__btn-cancel", onClick: () => this._cancel()}, "Cancel"),
		);

		const rail = h("nav", {class: "cb__rail", "aria-label": "Steps"},
			steps.map((s, i) => {
				const err = i === steps.length - 1 ? null : this._validate(s.id);
				const isDone = !err && i < ixStep;
				return h("button", {
					class: `cb__rail-step ${s.id === cur.id ? "cb__rail-step--active" : ""} ${isDone ? "cb__rail-step--done" : ""} ${err && i < ixStep ? "cb__rail-step--warn" : ""}`,
					onClick: () => this._goto(s.id),
					"aria-current": s.id === cur.id ? "step" : null,
				},
				h("span", {class: "cb__rail-num"}, isDone ? "✓" : String(i + 1)),
				h("span", {class: "cb__rail-label"}, this._stepLabel(s)),
				);
			}),
		);

		this._elMain = h("main", {class: "cb__main"});
		this._elSummary = h("aside", {class: "cb__summary", "aria-label": "Character summary"});

		const err = this._validate(cur.id);
		const footer = h("div", {class: "cb__footer"},
			// On the first step, Back leaves (creator → Characters; editor → its menu)
			ixStep === 0
				? h("button", {class: "ve-btn ve-btn-default", type: "button", onClick: () => this._exitFromFirstStep()}, this._firstStepBackLabel)
				: h("button", {class: "ve-btn ve-btn-default", type: "button", onClick: () => this._goto(steps[ixStep - 1].id)}, "← Back"),
			h("div", {class: "cb__footer-msg", role: "status"}, err && ixStep !== steps.length - 1 ? err : ""),
			ixStep === steps.length - 1
				? h("button", {class: "ve-btn ve-btn-success cb__btn-finish", disabled: !!err, onClick: () => this._pFinish()}, this._finishLabel)
				: h("button", {class: "ve-btn ve-btn-primary", disabled: !!err && !cur.optional, onClick: () => this._goto(steps[ixStep + 1].id)}, "Next →"),
		);

		this._root.classList.toggle("cb--single", steps.length === 1);
		this._root.appendChild(header);
		this._root.appendChild(h("div", {class: "cb__body"}, rail, this._elMain, this._elSummary));
		this._root.appendChild(footer);

		this._elMain.appendChild(h("div", {class: "cb__step-head"},
			h("h2", {class: "cb__step-title"}, this._stepLabel(cur)),
			this._canAutoFill(cur.id) ? h("button", {
				class: "cb__btn-auto",
				title: "Fill any remaining choices on this step with recommended options. You can change them afterwards.",
				onClick: async (e) => {
					e.currentTarget.disabled = true;
					try {
						await this._pAutoFill(cur.id);
					} finally {
						this._render();
					}
				},
			}, "✨ Choose for me") : null,
		));
		try {
			this[`_renderStep_${cur.id}`](this._elMain);
		} catch (e) {
			console.error(`Builder step ${cur.id} failed:`, e);
			this._elMain.appendChild(h("div", {class: "cb__error"}, `Something went wrong rendering this step: ${e.message}`));
		}
		this._renderSummary();
		this._restoreScroll(scrollY);
	}

	/** Keep the page where it was across a re-render, waiting briefly for async content to fill in. */
	_restoreScroll (y) {
		const main = this._elMain;
		if (!main || !y) return;
		let cancelled = false;
		const cancel = () => { cancelled = true; };
		main.addEventListener("wheel", cancel, {once: true, passive: true});
		main.addEventListener("touchstart", cancel, {once: true, passive: true});
		const t0 = Date.now();
		const tick = () => {
			if (cancelled || !main.isConnected) return;
			main.scrollTop = y;
			if (Math.abs(main.scrollTop - y) > 2 && Date.now() - t0 < 3000) requestAnimationFrame(tick);
		};
		tick();
	}

	_goto (stepId) {
		this._detailEnt = null;
		this._set({step: stepId});
		this._elMain?.scrollTo?.(0, 0);
	}

	_cancel () {
		if (!confirm("Leave the character builder? Your progress is kept as a draft on this device.")) return;
		this._onCancel?.();
	}

	get _firstStepBackLabel () { return "\u2190 Characters"; }

	_exitFromFirstStep () { this._cancel(); }

	/* -------------------------------------------- render: summary */

	_renderSummary () {
		const el = this._elSummary;
		if (!el) return;
		el.innerHTML = "";
		const sc = this.scores;
		const c = this.cls;
		const prof = R().profBonus(1);
		const skills = new Set(this.skills);
		const saves = c?.proficiency || [];
		const hp = c ? R().averageHpAtLevel1(c, sc, this._getHpCtx()) : null;
		const speed = this.race ? R().getSpeed(this.race).walk : null;
		const title = [this.race?.name, c?.name].filter(Boolean).join(" ");

		el.appendChild(h("div", {class: "cb__sum-head"},
			h("div", {class: "cb__sum-avatar"}, (this._state.name || "?").trim().charAt(0).toUpperCase() || "?"),
			h("div", {},
				h("div", {class: "cb__sum-name"}, this._state.name || "Unnamed hero"),
				h("div", {class: "cb__sum-sub"}, title ? `Level 1 ${title}` : "Level 1", this.subclass ? ` — ${this.subclass.name}` : ""),
				this.background ? h("div", {class: "cb__sum-sub"}, `${this.background.name} background`) : null,
			),
		));

		el.appendChild(h("div", {class: "cb__sum-vitals"},
			this._vital("HP", hp ?? "—", c ? `d${R().getHitDieFaces(c)} + Con` : "Pick a class"),
			(() => {
				const {armor, shield} = this._getEquippedArmorSync();
				const ac = R().computeAc({scores: sc, armor, shield, classNames: c ? [c.name] : []});
				return this._vital("AC", ac.ac, armor ? armor.name : (shield ? "Shield" : "Unarmored"));
			})(),
			this._vital("Speed", speed ? `${speed} ft.` : "—"),
			this._vital("Prof.", `+${prof}`),
		));

		el.appendChild(h("div", {class: "cb__sum-abilities"},
			R().ABILITIES.map(ab => h("div", {class: `cb__sum-ab ${saves.includes(ab) ? "cb__sum-ab--save" : ""}`, title: `${R().ABILITY_NAMES[ab]}${saves.includes(ab) ? " (saving throw proficiency)" : ""}`},
				h("div", {class: "cb__sum-ab-label"}, ab.toUpperCase()),
				h("div", {class: "cb__sum-ab-mod"}, R().fmtMod(R().mod(sc[ab]))),
				h("div", {class: "cb__sum-ab-score"}, sc[ab]),
			)),
		));

		if (skills.size) {
			el.appendChild(h("div", {class: "cb__sum-section"}, "Skills"));
			el.appendChild(h("div", {class: "cb__chips"}, [...skills].sort().map(sk => h("span", {class: `cb__chip ${this._state.expertise.includes(sk) ? "cb__chip--exp" : ""}`},
				`${R().titleCase(sk)} ${R().fmtMod(R().mod(sc[R().SKILLS[sk]]) + prof * (this._state.expertise.includes(sk) ? 2 : 1))}`))));
		}
		const langs = this.race || this._isModern ? this.languages : [];
		if (langs.length) {
			el.appendChild(h("div", {class: "cb__sum-section"}, "Languages"));
			el.appendChild(h("div", {class: "cb__sum-text"}, langs.join(", ")));
		}
		const feats = this._getChosenFeats();
		if (feats.length || this._getChosenOptionalFeatures().length) {
			el.appendChild(h("div", {class: "cb__sum-section"}, "Feats & options"));
			el.appendChild(h("div", {class: "cb__chips"}, [...feats, ...this._getChosenOptionalFeatures()].map(f => h("span", {class: "cb__chip"}, f.name))));
		}
		const caster = c && R().getCasterInfo(c, this.subclass);
		if (caster) {
			const abMod = R().mod(sc[caster.ability]);
			el.appendChild(h("div", {class: "cb__sum-section"}, "Spellcasting"));
			el.appendChild(h("div", {class: "cb__sum-text"}, `${R().ABILITY_NAMES[caster.ability]} • Save DC ${8 + prof + abMod} • Attack ${R().fmtMod(prof + abMod)}`));
		}
	}

	/** Armor/shield from the current equipment picks, using the cached item list (null until loaded). */
	_getEquippedArmorSync () {
		const items = this._itemsCache;
		if (!items || !this.cls) return {armor: null, shield: null};
		const find = (uid) => {
			const [name, src] = String(uid).toLowerCase().split("|");
			return items.find(it => it.name.toLowerCase() === name && (!src || it.source.toLowerCase() === src)) || items.find(it => it.name.toLowerCase() === name);
		};
		const resolved = this._getChosenEquipmentEntries().map(({it}) => typeof it === "string" ? find(it) : it?.item ? find(it.item) : null).filter(Boolean);
		const type = (it) => String(it.type || "").split("|")[0];
		const armor = resolved.filter(it => ["LA", "MA", "HA"].includes(type(it))).sort((a, b) => (b.ac || 0) - (a.ac || 0))[0] || null;
		const shield = resolved.find(it => type(it) === "S") || null;
		return {armor, shield};
	}

	_getHpCtx () {
		return {race: this.race, feats: this._getChosenFeats(), features: [...R().getClassFeaturesAtLevel(this.cls, 1), ...R().getSubclassFeaturesAtLevel(this.subclass, 1)]};
	}

	_vital (label, value, sub) {
		return h("div", {class: "cb__vital"}, h("div", {class: "cb__vital-label"}, label), h("div", {class: "cb__vital-value"}, String(value)), sub ? h("div", {class: "cb__vital-sub"}, sub) : null);
	}

	/* -------------------------------------------- render: generic card picker */

	/**
	 * Card grid with search + detail panel.
	 * @param opts.items entities
	 * @param opts.selected array of selected uids
	 * @param opts.max number selectable (1 = single choice)
	 * @param opts.card (ent) => {title, subtitle, tags: [], disabledReason?}
	 * @param opts.detail (ent) => Node
	 * @param opts.onChange (uids) => void
	 */
	_renderPicker (parent, opts) {
		const {max = 1, card, detail, onChange, searchPlaceholder = "Search…", emptyText = "Nothing matches.", scopeKey = null} = opts;
		// "Player's Handbook" vs "All official books" — keeps the first view focused; selected items always shown
		// Class spell lists span many books; subclass lists are short, so show every official subclass by default
		const scopeDefault = scopeKey === "spells" || scopeKey === "subclass" ? "all" : "core";
		const isScoped = scopeKey && (this._state.bookScope?.[scopeKey] ?? scopeDefault) === "core";
		const alwaysShown = opts.alwaysShown || new Set();
		const items = (isScoped
			? opts.items.filter(it => this._data.isCoreSource(it.source) || alwaysShown.has(uidOf(it)) || (opts.selected || []).includes(uidOf(it)))
			: opts.isKeepOrder ? [...opts.items] : [...opts.items].sort((a, b) => Number(this._data.isCoreSource(b.source)) - Number(this._data.isCoreSource(a.source))));
		const excluded = opts.excluded || new Set();
		const selected = [...(opts.selected || [])];
		// Per-picker memory (scroll position + card being viewed) that survives re-renders
		const memoKey = opts.memoKey || `${this._state.step}:${this._pickerIx = (this._pickerIx || 0) + 1}`;
		const memo = ((this._pickerMemo ||= {})[memoKey] ||= {scroll: null, view: null});
		const isMulti = max > 1;
		const wrap = h("div", {class: "cb__picker"});
		const left = h("div", {class: "cb__picker-list"});
		const right = h("div", {class: "cb__picker-detail"});
		wrap.append(left, right);
		parent.appendChild(wrap);

		// The search text is remembered per picker, so re-renders (toggles, picks) keep it
		const search = h("input", {class: "form-control cb__search", type: "search", placeholder: searchPlaceholder, "aria-label": "Search", value: memo.query || ""});
		const counter = max > 1 ? h("div", {class: "cb__picker-count"}) : null;
		const scope = scopeKey ? h("div", {class: "cb__scope", role: "group", "aria-label": "Books"},
			[["core", this._isModern ? "2024 Player's Handbook" : "Player's Handbook"], ["all", "All official books"]].map(([id, label]) => h("button", {
				class: `cb__scope-btn ${(this._state.bookScope?.[scopeKey] ?? scopeDefault) === id ? "cb__scope-btn--on" : ""}`,
				onClick: () => this._set({bookScope: {...(this._state.bookScope || {}), [scopeKey]: id}}),
			}, label))) : null;
		const grid = h("div", {class: "cb__cards", role: "listbox", "aria-multiselectable": max > 1 ? "true" : null});
		// Spell lists skip the chips: chosen cards are pinned to the top and removed with their own "✓ Added" button
		const chosen = max > 1 && !opts.isNoChosenChips ? h("div", {class: "cb__chosen", "aria-label": "Chosen"}) : null;
		// Pin what was chosen when this list was first shown (cards added later stay put instead of jumping)
		if (opts.isPinChosen && !memo.pinned) memo.pinned = new Set(selected);
		// (Element.append turns null into the text "null", so drop absent parts)
		// Filters row: book scope + any extra filter (e.g. "Show every spell")
		const filters = scope || opts.extraFilter ? h("div", {class: "cb__picker-filters"}, ...[scope, opts.extraFilter?.()].filter(Boolean)) : null;
		// Facet filters (e.g. spell level / school / casting time): chips; several values in a facet = any of them
		memo.facets ||= {};
		const facetRow = opts.facets?.length ? h("div", {class: "cb__facets"}) : null;
		const drawFacets = () => {
			if (!facetRow) return;
			facetRow.replaceChildren(...[...opts.facets.map(f => {
				const cur = memo.facets[f.id] || [];
				const avail = f.options.filter(o => items.some(it => f.test(it, [o.value])));
				if (avail.length < 2 && !cur.length) return null;
				return h("div", {class: "cb__facet", role: "group", "aria-label": f.label},
					h("span", {class: "cb__facet-label"}, f.label),
					avail.map(o => h("button", {
						class: `cb__facet-chip ${cur.includes(o.value) ? "cb__facet-chip--on" : ""}`,
						type: "button",
						"aria-pressed": cur.includes(o.value) ? "true" : "false",
						title: o.title || "",
						onClick: () => {
							memo.facets[f.id] = cur.includes(o.value) ? cur.filter(v => v !== o.value) : [...cur, o.value];
							drawFacets();
							draw();
						},
					}, o.label)));
			}), Object.values(memo.facets).some(v => v?.length) ? h("button", {class: "cb__facet-clear", type: "button", onClick: () => { memo.facets = {}; drawFacets(); draw(); }}, "Clear filters") : null].filter(Boolean));
		};
		left.append(...[h("div", {class: "cb__picker-tools"}, search, counter), filters, facetRow, chosen, grid].filter(Boolean));
		const byUid = new Map(opts.items.map(it => [uidOf(it), it]));

		const showDetail = (ent) => {
			this._detailEnt = ent;
			memo.view = ent ? uidOf(ent) : null;
			grid.querySelectorAll(".cb__card--viewing").forEach(el => el.classList.remove("cb__card--viewing"));
			if (ent) grid.querySelector(`[data-uid="${CSS.escape(uidOf(ent))}"]`)?.classList.add("cb__card--viewing");
			right.innerHTML = "";
			if (!ent) {
				right.appendChild(h("div", {class: "cb__detail-empty"}, "Select a card to see the full rules."));
				return;
			}
			try {
				right.appendChild(detail(ent));
			} catch (e) {
				console.warn("Detail render failed", e);
				right.appendChild(renderEntriesBlock(ent.name, ent.entries));
			}
		};

		const draw = () => {
			const q = search.value.trim().toLowerCase();
			grid.innerHTML = "";
			const vis = items.filter(it => (!q || it.name.toLowerCase().includes(q) || srcAbv(it.source).toLowerCase().includes(q))
				&& (opts.facets || []).every(f => !(memo.facets[f.id] || []).length || f.test(it, memo.facets[f.id])));
			if (counter) counter.textContent = max >= 999 ? `${selected.length} chosen` : `${selected.length} / ${max} chosen`;
			if (chosen) {
				chosen.innerHTML = "";
				selected.forEach(uid => {
					const ent = byUid.get(uid);
					if (!ent) return;
					chosen.appendChild(h("span", {class: "cb__chosen-chip"},
						h("button", {class: "cb__chosen-name", title: "Show details", onClick: () => showDetail(ent)}, ent.name),
						h("button", {class: "cb__chosen-x", "aria-label": `Remove ${ent.name}`, title: "Remove", onClick: () => { selected.splice(selected.indexOf(uid), 1); onChange([...selected]); }}, "×"),
					));
				});
			}
			memo.query = search.value;
			// e.g. spells that match the search but are hidden because they're outside the character's lists
			const hint = q && opts.hiddenHint ? opts.hiddenHint(q) : null;
			if (hint) grid.appendChild(hint);
			if (!vis.length && !hint) grid.appendChild(h("div", {class: "cb__empty"}, emptyText));
			// Draw up to 300 cards, always including chosen ones (long lists: search narrows them down)
			const CAP = 300;
			const ordered = memo.pinned ? [...vis.filter(ent => memo.pinned.has(uidOf(ent))), ...vis.filter(ent => !memo.pinned.has(uidOf(ent)))] : vis;
			const shown = ordered.length <= CAP ? ordered : [...ordered.slice(0, CAP), ...ordered.slice(CAP).filter(ent => selected.includes(uidOf(ent)))];
			for (const ent of shown) {
				const uid = uidOf(ent);
				const meta = excluded.has(uid) && !selected.includes(uid) ? {...card(ent), disabledReason: "Already chosen elsewhere"} : card(ent);
				const isSel = selected.includes(uid);
				const isDisabled = !!meta.disabledReason && !isSel;
				const toggleSelected = () => {
					if (isDisabled) return;
					if (max === 1) {
						selected.splice(0, selected.length, uid);
					} else if (isSel) {
						selected.splice(selected.indexOf(uid), 1);
					} else if (selected.length < max) {
						selected.push(uid);
					} else {
						JqueryUtil.doToast({type: "warning", content: `You can choose ${max}. Remove one first.`});
						return;
					}
					onChange([...selected]);
				};
				// Single choice: clicking a card picks it. Multiple choice: clicking a card only shows its
				// details; the Add/Added button picks it (so you can read options without choosing them).
				const onActivate = () => {
					showDetail(ent);
					if (!isMulti) toggleSelected();
				};
				const el = h("div", {
					class: `cb__card ${isMulti ? "cb__card--multi" : ""} ${opts.thumb ? "cb__card--thumb" : ""} ${isSel ? "cb__card--selected" : ""} ${isDisabled ? "cb__card--disabled" : ""} ${memo.view === uid ? "cb__card--viewing" : ""}`,
					role: "option",
					tabindex: "0",
					dataset: {uid},
					"aria-selected": isSel ? "true" : "false",
					title: meta.disabledReason || (isMulti ? "Click to read; use Add to choose" : ""),
					onClick: onActivate,
					onKeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onActivate(); } },
				},
				opts.thumb ? this._thumbEl(opts.thumb(ent), meta.title || ent.name) : null,
				h("div", {class: "cb__card-body"},
					h("div", {class: "cb__card-top"},
						h("span", {class: "cb__card-title"}, meta.title || ent.name),
						h("span", {class: "cb__card-src", title: Parser.sourceJsonToFull(ent.source)}, srcAbv(ent.source)),
					),
					meta.subtitle ? h("div", {class: "cb__card-sub"}, meta.subtitle) : null,
					meta.tags?.length ? h("div", {class: "cb__card-tags"}, meta.tags.filter(Boolean).map(t => h("span", {class: "cb__tag"}, t))) : null,
					meta.disabledReason ? h("div", {class: "cb__card-warn"}, meta.disabledReason) : null,
				),
				isMulti
					? h("button", {
						class: `cb__card-toggle ${isSel ? "cb__card-toggle--on" : ""}`,
						type: "button",
						disabled: isDisabled || (!isSel && selected.length >= max),
						"aria-label": `${isSel ? "Remove" : "Add"} ${ent.name}`,
						onClick: (e) => { e.stopPropagation(); showDetail(ent); toggleSelected(); },
					}, isSel ? "✓ Added" : "+ Add")
					: (isSel ? h("span", {class: "cb__card-check", "aria-hidden": "true"}, "✓") : null),
				);
				grid.appendChild(el);
			}
			if (vis.length > shown.length) grid.appendChild(h("div", {class: "cb__empty cb__more-hint"}, `Showing ${shown.length} of ${vis.length} \u2014 search to find the rest.`));
		};
		search.addEventListener("input", draw);
		drawFacets();
		grid.addEventListener("scroll", () => { memo.scroll = grid.scrollTop; });
		draw();
		requestAnimationFrame(() => {
			if (memo.scroll != null) {
				grid.scrollTop = memo.scroll; // keep your place after choosing something
			} else {
				// First time: bring the current selection into view within the list only (don't scroll the page)
				const sel = grid.querySelector(".cb__card--selected");
				if (sel) grid.scrollTop = Math.max(0, sel.offsetTop - grid.offsetTop - 8);
			}
		});
		const initial = (memo.view && items.find(it => uidOf(it) === memo.view))
			|| items.find(it => selected.includes(uidOf(it)))
			|| (this._detailEnt && items.includes(this._detailEnt) ? this._detailEnt : null);
		showDetail(initial);
		return wrap;
	}

	/* -------------------------------------------- recommendations / choose for me */

	_canAutoFill (stepId) {
		return ["proficiencies", "features", "cantrips", "spells", "lu_choices", "lu_cantrips", "lu_spells"].includes(stepId);
	}

	_applyRecommendedAbilities () {
		const st = this._state;
		const c = this.cls;
		const patch = {};
		if (st.abilityMethod === "pointbuy") patch.base = R().recommendPointBuy(c);
		else if (st.abilityMethod === "manual") {
			const asg = R().recommendStandardAssign(c);
			patch.base = Object.fromEntries(Object.entries(asg).map(([ab, ix]) => [ab, R().STANDARD_ARRAY[ix]]));
		} else if (st.abilityMethod === "roll" && st.rolled.length === 6) {
			// Highest roll to the most important ability
			const order = st.rolled.map((r, ix) => ({ix, total: r.total})).sort((a, b) => b.total - a.total);
			patch.standardAssign = Object.fromEntries(R().getAbilityPriority(c).map((ab, i) => [ab, order[i].ix]));
		} else {
			patch.abilityMethod = "standard";
			patch.standardAssign = R().recommendStandardAssign(c);
		}
		Object.assign(st, patch);
		const base = this._getBaseScores();
		if (!this._isModern) {
			if (st.customOrigin) patch.customOriginPicks = R().recommendBonusPicks(this._getRaceBonusSet(), c, base);
			else patch.raceAbilityPicks = R().recommendBonusPicks(this._getRaceBonusSet(), c, base);
		} else {
			patch.bgAbilityPicks = R().recommendBonusPicks(this._getBgBonusSet(), c, base);
		}
		this._set(patch);
	}

	_randomName () {
		const first = ["Aria", "Bram", "Cael", "Dara", "Eryn", "Finn", "Gwen", "Halric", "Isolde", "Jorin", "Kael", "Lyra", "Mira", "Nolan", "Orrin", "Perrin", "Quill", "Rhea", "Soren", "Talia", "Ulric", "Vex", "Wren", "Ysolde", "Zara", "Thorin", "Elowen", "Garrick", "Seraphine", "Torvald"];
		const last = ["Ashford", "Blackwood", "Brightwater", "Dawnstrider", "Emberfall", "Frostborn", "Greymantle", "Hollowell", "Ironfoot", "Lightbringer", "Moonwhisper", "Nightbreeze", "Oakheart", "Ravencrest", "Silverleaf", "Stonebrow", "Stormwind", "Thornfield", "Underhill", "Windwalker"];
		const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
		return `${pick(first)} ${pick(last)}`;
	}

	/** Fill whatever is still unchosen on a step with sensible defaults. */
	async _pAutoFill (stepId) {
		const st = this._state;
		const sc = this.scores;
		if (stepId === "proficiencies") {
			const picks = {...st.skillPicks};
			const taken = new Set(this.skills);
			for (const g of this._getSkillSources().groups) {
				const cur = [...(picks[g.id] || [])];
				for (const sk of R().rankSkills(g.from, sc, this.cls)) {
					if (cur.length >= g.count) break;
					if (!taken.has(sk)) { cur.push(sk); taken.add(sk); }
				}
				picks[g.id] = cur;
			}
			st.skillPicks = picks;
			const langPref = ["Elvish", "Dwarvish", "Draconic", "Common Sign Language", "Giant", "Halfling", "Gnomish", "Goblin", "Orc", "Celestial", "Sylvan", "Infernal", "Abyssal", "Primordial", "Undercommon", "Deep Speech"];
			const langs = {...st.languages};
			const haveL = new Set(this.languages);
			for (const g of this._getLanguageSources().groups) {
				const cur = [...(langs[g.id] || [])];
				for (const l of [...langPref, ...(g.from || [])].filter(l => (g.from || []).includes(l))) {
					if (cur.length >= g.count) break;
					if (!haveL.has(l) && !cur.includes(l)) { cur.push(l); haveL.add(l); }
				}
				langs[g.id] = cur;
			}
			const tools = {...st.tools};
			for (const g of this._getToolSources().groups) {
				const cur = [...(tools[g.id] || [])];
				for (const t of g.from || []) { if (cur.length >= g.count) break; if (!cur.includes(t)) cur.push(t); }
				tools[g.id] = cur;
			}
			const nExp = this._getExpertiseCount();
			const expertise = [...st.expertise];
			if (nExp) for (const sk of R().rankSkills(this.skills, sc, this.cls)) { if (expertise.length >= nExp) break; if (!expertise.includes(sk)) expertise.push(sk); }
			this._set({skillPicks: picks, languages: langs, tools, expertise}, {rerender: false});
			return;
		}
		if (stepId === "features" || stepId === "lu_choices") {
			await this._pAutoFillFeatureChoices();
			return;
		}
		if (/^(lu_)?(cantrips|spells)$/.test(stepId)) await this._pAutoFillSpells();
	}

	async _pAutoFillFeatureChoices () {
		const st = this._state;
		const ctx = {level: this.target?.newLevel || 1, scores: this.scores, isSpellcaster: !!R().getCasterInfo(this.cls, this.subclass), armorProfs: this.cls?.startingProficiencies?.armor || []};
		const coreFirst = (list) => [...list].sort((a, b) => Number(this._data.isCoreSource(b.source)) - Number(this._data.isCoreSource(a.source)) || a.name.localeCompare(b.name));
		const patch = {optFeaturePicks: {...st.optFeaturePicks}, featPicks: {...st.featPicks}, featureOptionPicks: {...st.featureOptionPicks}, masteries: [...st.masteries]};
		for (const ch of this._getFeatureChoicesSafe()) {
			if (ch.kind === "subclass" && !st.subclass) {
				const opts = coreFirst(this._getSubclassOptionsForAuto());
				if (opts[0]) patch.subclass = uidOf(opts[0]);
			} else if (ch.kind === "optionalfeature") {
				const cur = [...(patch.optFeaturePicks[ch.id] || [])];
				for (const of of coreFirst(this._data.getOptionalFeaturesByType(ch.featureType))) {
					if (cur.length >= ch.count) break;
					if (!this._optFeaturePrereqFail(of) && !cur.includes(uidOf(of))) cur.push(uidOf(of));
				}
				patch.optFeaturePicks[ch.id] = cur;
			} else if (ch.kind === "feat") {
				const cur = [...(patch.featPicks[ch.id] || [])];
				const taken = new Set(Object.values(patch.featPicks).flat());
				const items = ch.featUids ? ch.featUids.map(u => this._data.findFeat(u)).filter(Boolean) : ch.category ? this._data.getFeatsByCategory(ch.category) : this._data.feats.filter(f => !["EB", "FS"].includes(String(f.category).toUpperCase()));
				const popular = ["Alert", "Tough", "Lucky", "Magic Initiate", "Skilled", "Healer", "Savage Attacker", "War Caster", "Great Weapon Master", "Sharpshooter", "Defense", "Archery", "Great Weapon Fighting", "Dueling", "Resilient", "Observant"];
				const rank = (f) => { const i = popular.indexOf(f.name); return i < 0 ? 999 : i; };
				const ranked = coreFirst(items).sort((a, b) => rank(a) - rank(b));
				for (const f of ranked) {
					if (cur.length >= ch.count) break;
					if (R().checkFeatPrerequisites(f, ctx).ok && !cur.includes(uidOf(f)) && !taken.has(uidOf(f))) cur.push(uidOf(f));
				}
				patch.featPicks[ch.id] = cur;
			} else if (ch.kind === "featureOption") {
				const cur = [...(patch.featureOptionPicks[ch.id] || [])];
				for (const o of ch.options) {
					if (cur.length >= ch.count) break;
					const f = this._resolveFeatureOption(o);
					if (f && !cur.includes(uidOf(f))) cur.push(uidOf(f));
				}
				patch.featureOptionPicks[ch.id] = cur;
			} else if (ch.kind === "mastery") {
				const items = await this._data.pGetItems();
				const profs = (this.cls.startingProficiencies?.weapons || []).map(w => String(w).toLowerCase());
				const pref = ["Longsword", "Greatsword", "Rapier", "Longbow", "Shortsword", "Battleaxe", "Warhammer", "Handaxe", "Javelin", "Greataxe", "Glaive", "Scimitar", "Light Crossbow", "Dagger", "Shortbow", "Quarterstaff", "Spear", "Mace"];
				const avail = new Set(items.filter(it => it._isBaseItem && it.mastery?.length && it.weaponCategory && profs.some(p => p.startsWith(it.weaponCategory))).map(it => it.name));
				for (const w of pref) { if (patch.masteries.length >= ch.count) break; if (avail.has(w) && !patch.masteries.includes(w)) patch.masteries.push(w); }
			} else if (ch.kind === "expertise") {
				const cur = [...st.expertise];
				const have = this._character?.expertise || [];
				for (const sk of R().rankSkills(this._character?.skillProficiencies || this.skills, this.scores, this.cls)) { if (cur.length >= ch.count) break; if (!cur.includes(sk) && !have.includes(sk)) cur.push(sk); }
				patch.expertise = cur;
			} else if (ch.kind === "mcskills") {
				const have = new Set(this._character?.skillProficiencies || []);
				patch.mcSkillPicks = R().rankSkills(ch.from.filter(sk => !have.has(sk)), this.scores, this.cls).slice(0, ch.count);
			}
		}
		this._autoFillAsi?.(patch);
		// Subclass spell option (e.g. Genie kind) still unchosen: take the first
		const optSub = this._getSpellCtx?.()?.subclass || this.subclass;
		const optNames = optSub ? R().getSpellOptionNames(optSub) : [];
		if (optNames.length && !this._getSubclassOption()) patch.subSubclass = optNames[0];
		const pickedSubclassNow = !!patch.subclass && !st.subclass;
		this._set(patch, {rerender: false});
		// A subclass picked just now can unlock more choices (e.g. Battle Master maneuvers): fill those too
		if (pickedSubclassNow) return this._pAutoFillFeatureChoices();
		this._autoFillBenefits();
	}

	/** Second pass: fill feat/feature benefit choices (they depend on the feats just picked). */
	_autoFillBenefits () {
		const st = this._state;
		const prio = R().getAbilityPriority(this.cls);
		const langPref = ["Elvish", "Dwarvish", "Draconic", "Giant", "Halfling", "Gnomish", "Goblin", "Orc", "Celestial", "Sylvan", "Infernal", "Abyssal"];
		const grantPicks = {...(st.featGrantPicks || {})};
		const haveSkills = new Set(this._getProficientSkillsForExpertise());
		const haveSaves = new Set(this._getCurrentSaves());
		for (const g of this._getBenefitGroups()) {
			const cur = [...(grantPicks[g.id] || [])];
			let pool;
			if (g.kind === "skill") pool = R().rankSkills((g.from || []).filter(sk => !haveSkills.has(sk)), this.scores, this.cls);
			else if (g.kind === "expertise") pool = R().rankSkills([...haveSkills], this.scores, this.cls);
			else if (g.kind === "save") pool = prio.filter(ab => (g.from || R().ABILITIES).includes(ab) && !haveSaves.has(ab));
			else if (g.kind === "language") pool = [...langPref.filter(l => (g.from || []).includes(l)), ...(g.from || [])];
			else if (g.kind === "skilltool") pool = [...R().rankSkills((g.from || []).filter(v => R().SKILLS[v] && !haveSkills.has(v)), this.scores, this.cls), ...(g.from || []).filter(v => !R().SKILLS[v])];
			else pool = g.from || [];
			for (const v of pool) { if (cur.length >= g.count) break; if (!cur.includes(v)) cur.push(v); }
			grantPicks[g.id] = cur;
		}
		const featAbilityPicks = {...(st.featAbilityPicks || {})};
		for (const {feat, set} of this._getFeatAbilitySets()) {
			const k = uidOf(feat);
			if (!R().validateAbilityPicks(set, featAbilityPicks[k] || [])) continue;
			if (feat.savingThrowProficiencies?.[0]?.choose) {
				// Resilient: pick the most important ability whose save you don't already have
				const ab = prio.find(a => set.choices[0]?.from.includes(a) && !haveSaves.has(a) && this.scores[a] < 20);
				featAbilityPicks[k] = [[ab]];
			} else featAbilityPicks[k] = R().recommendBonusPicks(set, this.cls, this.scores);
		}
		this._set({featGrantPicks: grantPicks, featAbilityPicks}, {rerender: false});
	}

	_getSubclassOptionsForAuto () {
		return this._data.getSubclassesFor(this.cls);
	}

	async _pAutoFillSpells () {
		const st = this._state;
		const n = this.spellCounts;
		const c = this.cls;
		if (!c) return;
		const lvl = this.target?.newLevel || 1;
		const maxLvl = Math.max(1, R().getMaxSpellLevel(c, lvl, this.subclass));
		const known = this._existingSpellUids?.() || new Set();
		const list = (await this._pGetSpellPool({cls: c, subclass: this.subclass, classLevel: lvl, maxLvl})).filter(sp => !known.has(uidOf(sp)));
		const used = new Set(Object.values(st.spellPicks).flat());
		const take = (pool, count, cur = []) => {
			const out = [...cur];
			for (const sp of R().rankSpells(pool)) {
				if (out.length >= count) break;
				if (!used.has(uidOf(sp))) { out.push(uidOf(sp)); used.add(uidOf(sp)); }
			}
			return out;
		};
		const picks = {...st.spellPicks};
		picks.cantrips = take(list.filter(sp => sp.level === 0), n.cantrips, picks.cantrips || []);
		if (n.spellbook) {
			picks.spellbook = take(list.filter(sp => sp.level > 0), n.spellbook, picks.spellbook || []);
			// New characters prepare from their spellbook
			if (!this.target) picks.spells = (picks.spellbook || []).slice(0, n.spells);
		} else {
			const lim = this._getSpellSchoolLimit?.("spells");
			if (lim) {
				// 2014 Eldritch Knight / Arcane Trickster: only the free picks may come from other schools
				const cur = [...(picks.spells || [])];
				const isOut = (sp) => sp.level > 0 && !lim.schools.includes(sp.school);
				let nOut = cur.map(u => list.find(sp => uidOf(sp) === u)).filter(sp => sp && isOut(sp)).length;
				for (const sp of R().rankSpells(list.filter(x => x.level > 0))) {
					if (cur.length >= n.spells) break;
					if (used.has(uidOf(sp)) || (isOut(sp) && nOut >= lim.free)) continue;
					cur.push(uidOf(sp));
					used.add(uidOf(sp));
					if (isOut(sp)) nOut++;
				}
				picks.spells = cur;
			} else picks.spells = take(list.filter(sp => sp.level > 0), n.spells, picks.spells || []);
		}
		for (const g of this._getExtraSpellGroups()) {
			const pool = this._filterSpellsByChoose(await this._data.pGetSpells(), g.filter).filter(sp => !known.has(uidOf(sp)));
			picks[g.id] = take(pool, g.count, picks[g.id] || []);
		}
		this._set({spellPicks: picks}, {rerender: false});
	}

	/* -------------------------------------------- step: species */

	_renderStep_species (main) {
		main.appendChild(h("p", {class: "cb__lead"}, this._isModern
			? "Your species gives you traits like darkvision, special senses and innate abilities. In the 2024 rules your ability score increases come from your background instead."
			: "Your race sets your size and speed and grants traits and ability score increases."));
		this._renderPicker(main, {
			items: this._data.races,
			scopeKey: "species",
			selected: this._state.race ? [this._state.race] : [],
			searchPlaceholder: `Search ${this._isModern ? "species" : "races"}…`,
			card: (r) => {
				const sets = R().getAbilityOptionSets(r.ability);
				const speed = R().getSpeed(r);
				return {
					subtitle: [Parser.sizeAbvToFull?.(R().getSize(r)) || R().getSize(r), `${speed.walk || 30} ft.`, ...Object.entries(speed).filter(([k]) => k !== "walk").map(([k, v]) => `${k} ${v} ft.`)].join(" • "),
					tags: [
						!this._isModern && sets.length ? R().describeAbilityOptionSet(sets[0]) : null,
						r.darkvision ? `Darkvision ${r.darkvision} ft.` : null,
						...(r.entries || []).filter(e => e?.name && !/^(age|alignment|size|speed|languages|creature type|darkvision)$/i.test(e.name)).slice(0, 3).map(e => e.name),
					],
				};
			},
			thumb: (r) => this._pGetEntityImage(r, "race"),
			detail: (r) => h("div", {}, this._portraitEl(this._pGetEntityImage(r, "race"), r.name), renderStatsBlock(RenderRaces.getRenderedRace(r))),
			onChange: ([uid]) => this._set({race: uid, raceVersion: null, raceSpellAbility: null, raceSize: null, raceResist: {}, raceAbilitySet: 0, raceAbilityPicks: [], ...this._getProficiencyResetPatch(["race", "dupe"]), featPicks: {}}),
		});
		this._renderRaceChoices(main);
	}

	/** Lineage / ancestry / legacy, then spellcasting ability, size and damage resistance — all required. */
	_renderRaceChoices (main) {
		const rc = this._getRaceChoices();
		if (!rc) return;
		const st = this._state;
		if (rc.versions.length) {
			const label = this._getRaceVersionLabel(rc.versions);
			const sec = h("section", {class: "cb__feature-choice cb__subclass-option"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, `Choose your ${label}`, h("span", {class: "cb__count"}, ` ${st.raceVersion ? 1 : 0}/1`)));
			sec.appendChild(h("p", {class: "cb__muted"}, rc.isVersionRequired ? "Required — it changes your traits, and sometimes your spells, resistances or senses." : "Optional — a variant of this species."));
			this._renderPicker(sec, {
				items: rc.versions,
				memoKey: `racever:${uidOf(this.raceBase)}`,
				selected: st.raceVersion ? [uidOf({name: st.raceVersion, source: rc.versions[0].source})] : [],
				card: (v) => ({title: this._raceVersionShortName(v), subtitle: [...(v.resist || []).filter(x => typeof x === "string").map(x => `Resist ${x}`), v.darkvision && v.darkvision !== this.raceBase.darkvision ? `Darkvision ${v.darkvision} ft.` : null].filter(Boolean).join(" • ")}),
				detail: (v) => renderStatsBlock(RenderRaces.getRenderedRace(v)),
				onChange: ([uid]) => {
					const v = rc.versions.find(x => uidOf(x) === uid);
					this._set({raceVersion: v?.name || null, raceSpellAbility: null, raceResist: {}, ...this._getProficiencyResetPatch(["race", "dupe"])});
				},
			});
		}
		const seg = (title, opts, cur, onPick, fmt = (x) => x) => {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, title));
			sec.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"}, opts.map(o => h("button", {class: `cb__seg ${cur === o ? "cb__seg--active" : ""}`, type: "button", onClick: () => onPick(o)}, fmt(o)))));
		};
		if (rc.spellAbilities) seg("Spellcasting ability for your species' spells", rc.spellAbilities, st.raceSpellAbility, (o) => this._set({raceSpellAbility: o}), (o) => R().ABILITY_NAMES[o] || o);
		if (rc.sizes) seg("Size", rc.sizes, st.raceSize, (o) => this._set({raceSize: o}), (o) => Parser.sizeAbvToFull?.(o) || o);
		rc.resists.forEach((g, i) => {
			const cur = st.raceResist?.[i] || [];
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, "Damage resistance", h("span", {class: "cb__count"}, ` ${cur.length}/${g.count}`)));
			sec.appendChild(h("div", {class: "cb__chips cb__chips--pick"}, g.from.map(d => {
				const on = cur.includes(d);
				return h("button", {
					class: `cb__chip cb__chip--btn ${on ? "cb__chip--on" : ""}`,
					type: "button",
					disabled: !on && cur.length >= g.count,
					onClick: () => this._set({raceResist: {...(st.raceResist || {}), [i]: on ? cur.filter(x => x !== d) : [...cur, d]}}),
				}, R().titleCase(d));
			})));
		});
	}

	/** First fluff image URL for a race/class/background (cached; null if it has none). */
	_pGetEntityImage (ent, kind) {
		const cache = (this._imageCache ||= new Map());
		const key = `${kind}:${uidOf(ent)}`;
		if (!cache.has(key)) {
			const pFluff = kind === "race" ? Renderer.race.pGetFluff(ent) : kind === "class" ? Renderer.class.pGetFluff?.(ent) : Renderer.background?.pGetFluff?.(ent);
			cache.set(key, Promise.resolve(pFluff).then(fluff => {
				const img = (fluff?.images || []).find(it => it?.href);
				return img ? Renderer.utils.getEntryMediaUrl(img, "href", "img") : null;
			}).catch(() => null));
		}
		return cache.get(key);
	}

	/** Small lazy-loaded card image; collapses if there's no art. */
	_thumbEl (pUrl, alt) {
		const el = h("div", {class: "cb__card-thumb", "aria-hidden": "true"});
		pUrl.then(url => {
			if (!url) { el.classList.add("cb__card-thumb--none"); return; }
			const img = h("img", {src: url, alt: "", loading: "lazy", decoding: "async"});
			img.addEventListener("error", () => el.classList.add("cb__card-thumb--none"));
			el.appendChild(img);
		});
		return el;
	}

	/** Large portrait for the detail panel. */
	_portraitEl (pUrl, alt) {
		const el = h("figure", {class: "cb__portrait cb__portrait--loading"});
		pUrl.then(url => {
			if (!url) { el.remove(); return; }
			const img = h("img", {src: url, alt: `Art: ${alt}`, decoding: "async"});
			img.addEventListener("load", () => el.classList.remove("cb__portrait--loading"));
			img.addEventListener("error", () => el.remove());
			el.appendChild(img);
		});
		return el;
	}

	/* -------------------------------------------- step: class */

	_renderStep_class (main) {
		main.appendChild(h("p", {class: "cb__lead"}, "Your class is your character's calling: how you fight, cast spells and grow as you level up. The panel shows what you get at every level."));
		this._renderPicker(main, {
			items: this._data.classes,
			scopeKey: "class",
			selected: this._state.cls ? [this._state.cls] : [],
			searchPlaceholder: "Search classes…",
			card: (c) => {
				const primary = (c.primaryAbility || []).map(o => Object.keys(o).map(k => k.toUpperCase()).join("/")).join(" or ")
					|| (c.spellcastingAbility ? c.spellcastingAbility.toUpperCase() : "");
				return {
					subtitle: `Hit die d${R().getHitDieFaces(c)}${primary ? ` • Primary ${primary}` : ""}`,
					tags: [
						`Saves: ${(c.proficiency || []).map(a => a.toUpperCase()).join(", ")}`,
						(c.startingProficiencies?.armor || []).length ? `Armor: ${(c.startingProficiencies.armor || []).map(a => typeof a === "object" ? (a.proficiency || "") : R().proficiencyText(a)).join(", ")}` : "No armor",
						c.casterProgression ? `Spellcaster (${c.spellcastingAbility?.toUpperCase()})` : null,
						this._data.getSubclassesFor(c).length ? `${c.subclassTitle || "Subclass"} at level ${R().getSubclassLevel(c)}` : null,
					],
				};
			},
			detail: (c) => this._renderClassDetail(c),
			onChange: ([uid]) => this._set({cls: uid, subclass: null, subSubclass: null, ...this._getProficiencyResetPatch(["class", "fg:", "fe:"]), expertise: [], optFeaturePicks: {}, featPicks: {}, featureOptionPicks: {}, featGrantPicks: {}, featAbilityPicks: {}, masteries: [], spellPicks: {cantrips: [], spells: [], spellbook: []}, equipment: {...this._getInitialState().equipment}}),
		});
		this._renderStartLevel(main);
	}

	/**
	 * Starting level (DM's call). The character is created at level 1, then the level-up steps run for each
	 * further level — hit points, subclass, ability increases, spells — so every rule applies as normal.
	 */
	_renderStartLevel (parent) {
		const cur = Number(this._state.startLevel) || 1;
		parent.appendChild(h("label", {class: "cb__start-level"},
			h("span", {class: "cb__field-label"}, "Starting level"),
			h("select", {class: "form-control", onChange: (e) => this._set({startLevel: Number(e.target.value) || 1})},
				Array.from({length: 20}, (_, i) => h("option", {value: String(i + 1), selected: cur === i + 1}, i === 0 ? "Level 1 (new adventurer)" : `Level ${i + 1}`))),
			h("span", {class: "cb__muted"}, cur > 1
				? `You'll create a level 1 character, then go through level-up ${cur - 1} time${cur > 2 ? "s" : ""} (hit points, subclass, ability increases, spells…).`
				: "Starting higher? Your DM decides — pick it here and the level-up steps run after creation."),
		));
	}

	/* -------------------------------------------- step: subclass */

	_renderStep_subclass (main) {
		const c = this.cls;
		if (!c) { main.appendChild(h("p", {}, "Choose a class first.")); return; }
		const title = c.subclassTitle || "Subclass";
		const lvl = R().getSubclassLevel(c);
		main.appendChild(h("p", {class: "cb__lead"}, `${c.name}s choose their ${title.toLowerCase()} at level 1. It shapes your features, and sometimes your spells and proficiencies. Click a card to read what it gives you.`));
		this._renderPicker(main, {
			items: this._data.getSubclassesFor(c),
			scopeKey: "subclass",
			memoKey: "subclass:pick",
			selected: this._state.subclass ? [this._state.subclass] : [],
			searchPlaceholder: `Search ${title.toLowerCase()}s…`,
			card: (sc) => ({subtitle: this._getSubclassCardSubtitle(sc, lvl)}),
			detail: (sc) => this._renderSubclassDetail(sc),
			onChange: ([uid]) => this._set({subclass: uid, subSubclass: null, ...this._getProficiencyResetPatch(["fg:", "fe:"]), expertise: [], spellPicks: {cantrips: [], spells: [], spellbook: []}}),
		});
		if (this.subclass) this._renderSubclassOptionPicker(main, this.subclass);
	}

	/** Card subtitle: the subclass's first features (other than its own name). */
	_getSubclassCardSubtitle (sc, level) {
		return R().getSubclassFeaturesAtLevel(sc, level).map(f => f.name).filter(n => n !== sc.name && !/^(the )?\w+ spells$/i.test(n)).slice(0, 3).join(", ");
	}

	_renderClassDetail (c) {
		const wrap = h("div", {class: "cb__class-detail"});
		wrap.appendChild(h("h3", {class: "cb__detail-title"}, c.name, h("span", {class: "cb__card-src"}, ` ${srcAbv(c.source)}`)));
		const sp = c.startingProficiencies || {};
		const skillCh = R().getClassSkillChoices(c)[0];
		wrap.appendChild(h("div", {class: "cb__facts"},
			this._fact("Hit points", `d${R().getHitDieFaces(c)} per level (level 1: ${R().getHitDieFaces(c)} + Con)`),
			this._fact("Saving throws", (c.proficiency || []).map(a => R().ABILITY_NAMES[a]).join(", ")),
			this._fact("Armor", (sp.armor || []).map(R().proficiencyText).join(", ") || "None"),
			this._fact("Weapons", (sp.weapons || []).map(R().proficiencyText).join(", ") || "None"),
			skillCh ? this._fact("Skills", `Choose ${skillCh.count}${skillCh.isAny ? " (any)" : ` from ${skillCh.from.map(R().titleCase).join(", ")}`}`) : null,
			c.casterProgression ? this._fact("Spellcasting", `${R().ABILITY_NAMES[c.spellcastingAbility] || ""} • ${c.casterProgression === "full" ? "Full caster" : c.casterProgression === "pact" ? "Pact magic" : `${c.casterProgression} caster`}`) : null,
		));

		// Level progression: features per level, so players can see where the class goes
		const table = h("table", {class: "cb__progression"});
		table.appendChild(h("thead", {}, h("tr", {}, h("th", {}, "Lvl"), h("th", {}, "Features"))));
		const tb = h("tbody");
		for (let lvl = 1; lvl <= 20; lvl++) {
			const names = R().getClassFeaturesAtLevel(c, lvl).map(f => f.name);
			if (!names.length) continue;
			tb.appendChild(h("tr", {class: lvl === 1 ? "cb__progression-row--now" : ""}, h("td", {}, String(lvl)), h("td", {}, names.join(", "))));
		}
		table.appendChild(tb);
		wrap.appendChild(h("div", {class: "cb__subhead"}, "Progression"));
		wrap.appendChild(table);

		wrap.appendChild(h("div", {class: "cb__subhead"}, "Level 1 features"));
		for (const f of R().getClassFeaturesAtLevel(c, 1)) wrap.appendChild(renderEntriesBlock(f.name, f.entries));
		return wrap;
	}

	_fact (label, value) {
		return h("div", {class: "cb__fact"}, h("div", {class: "cb__fact-label"}, label), h("div", {class: "cb__fact-value"}, value));
	}

	/* -------------------------------------------- step: background */

	_renderStep_background (main) {
		main.appendChild(h("p", {class: "cb__lead"}, this._isModern
			? "Your background is what you did before adventuring. In the 2024 rules it grants your ability score increases, two skills, a tool and an Origin feat."
			: "Your background is what you did before adventuring. It grants skills, tools or languages, and a background feature."));
		this._renderPicker(main, {
			items: this._data.backgrounds,
			scopeKey: "background",
			selected: this._state.background ? [this._state.background] : [],
			searchPlaceholder: "Search backgrounds…",
			card: (b) => {
				const sk = R().parseProficiencyBlock(b.skillProficiencies, {kind: "skill"});
				const sets = R().getAbilityOptionSets(b.ability);
				const featUids = (b.feats || []).map(fb => Object.keys(fb).find(k => fb[k] === true)).filter(Boolean);
				const campaign = (b.prerequisite || []).flatMap(p => p.campaign || []);
				return {
					subtitle: sk.fixed.length ? `Skills: ${sk.fixed.map(R().titleCase).join(", ")}` : (sk.choices.length ? `Skills: choose ${sk.choices[0].count}` : ""),
					tags: [
						campaign.length ? `${campaign.join(" / ")} campaign only` : null,
						this._isModern && sets.length ? `${sets[0].choices[0]?.from.map(a => a.toUpperCase()).join("/")}` : null,
						featUids.length ? `Feat: ${featUids.map(u => R().titleCase(R().stripUid(u))).join(featUids.length > 1 ? " or " : ", ")}` : null,
					],
				};
			},
			detail: (b) => renderStatsBlock(RenderBackgrounds.getRenderedBackground(b)),
			onChange: ([uid]) => this._set({background: uid, bgAbilitySet: 0, bgAbilityPicks: [], ...this._getProficiencyResetPatch(["bg", "dupe"]), featPicks: {}}),
		});
	}

	/* -------------------------------------------- step: abilities */

	_renderStep_abilities (main) {
		const st = this._state;
		main.appendChild(h("p", {class: "cb__lead"}, "Ability scores shape everything your character does. Highlighted abilities matter most for your class."));

		if (this.cls) {
			const prio = R().getAbilityPriority(this.cls).slice(0, 2).map(a => R().ABILITY_NAMES[a]);
			main.appendChild(h("div", {class: "cb__recommend"},
				h("div", {}, h("strong", {}, "Not sure what's best? "), `For a ${this.cls.name}, ${prio[0]} matters most, then ${prio[1]}.`),
				h("button", {class: "cb__btn-auto", onClick: () => this._applyRecommendedAbilities()}, "✨ Use recommended scores"),
			));
		}

		const methods = [
			["standard", "Standard array", "15, 14, 13, 12, 10, 8 — balanced and quick"],
			["pointbuy", "Point buy", `Spend ${R().POINT_BUY_BUDGET} points (8–15)`],
			["roll", "Roll", "4d6, drop the lowest — swingy!"],
			["manual", "Manual", "Enter scores you've rolled at the table"],
		];
		main.appendChild(h("div", {class: "cb__segmented", role: "tablist"},
			methods.map(([id, label, sub]) => h("button", {
				class: `cb__seg ${st.abilityMethod === id ? "cb__seg--active" : ""}`,
				role: "tab",
				"aria-selected": st.abilityMethod === id ? "true" : "false",
				onClick: () => this._set({abilityMethod: id, standardAssign: {}}),
			}, h("div", {class: "cb__seg-label"}, label), h("div", {class: "cb__seg-sub"}, sub))),
		));

		if (st.abilityMethod === "roll") {
			main.appendChild(h("div", {class: "cb__roll-row"},
				h("button", {class: "ve-btn ve-btn-primary", onClick: () => this._set({rolled: Array.from({length: 6}, () => R().roll4d6DropLowest()), standardAssign: {}})}, st.rolled.length ? "Reroll" : "Roll 4d6 × 6"),
				st.rolled.map(r => h("span", {class: "cb__die", title: `Rolled ${r.dice.join(", ")} (dropped ${r.dice[3]})`}, r.total)),
			));
		}
		if (st.abilityMethod === "pointbuy") {
			const spent = R().pointBuySpent(st.base);
			main.appendChild(h("div", {class: `cb__budget ${spent > R().POINT_BUY_BUDGET ? "cb__budget--over" : ""}`}, `Points spent: ${spent} / ${R().POINT_BUY_BUDGET}`, h("span", {class: "cb__budget-left"}, ` (${R().POINT_BUY_BUDGET - spent} left)`)));
		}

		const primary = new Set([
			...(this.cls?.primaryAbility || []).flatMap(o => Object.keys(o)),
			this.cls?.spellcastingAbility,
			...(this.cls?.proficiency || []).slice(0, 1),
		].filter(Boolean));

		const base = this._getBaseScores();
		const [raceB, bgB] = this._getBonusMaps();
		const final = this.scores;
		const pool = st.abilityMethod === "standard" ? R().STANDARD_ARRAY : st.rolled.map(r => r.total);

		const tbl = h("div", {class: "cb__ab-table", role: "table"});
		tbl.appendChild(h("div", {class: "cb__ab-row cb__ab-row--head", role: "row"}, ["Ability", "Base", "Bonus", "Score", "Mod", "Affects"].map(t => h("div", {role: "columnheader"}, t))));
		for (const ab of R().ABILITIES) {
			let baseCell;
			if (st.abilityMethod === "standard" || st.abilityMethod === "roll") {
				const used = new Set(Object.entries(st.standardAssign).filter(([k]) => k !== ab).map(([, v]) => v));
				baseCell = h("select", {class: "form-control cb__ab-select",
					"aria-label": `${R().ABILITY_NAMES[ab]} base score`,
					disabled: !pool.length,
					onChange: (e) => this._set({standardAssign: {...st.standardAssign, [ab]: e.target.value === "" ? undefined : Number(e.target.value)}})},
				h("option", {value: ""}, "—"),
				pool.map((v, ix) => h("option", {value: ix, selected: st.standardAssign[ab] === ix, disabled: used.has(ix)}, String(v))));
			} else if (st.abilityMethod === "pointbuy") {
				baseCell = h("div", {class: "cb__stepper"},
					h("button", {class: "ve-btn ve-btn-default ve-btn-xs", "aria-label": `Decrease ${ab}`, disabled: st.base[ab] <= 8, onClick: () => this._set({base: {...st.base, [ab]: st.base[ab] - 1}})}, "−"),
					h("span", {class: "cb__stepper-val"}, st.base[ab]),
					h("button", {class: "ve-btn ve-btn-default ve-btn-xs", "aria-label": `Increase ${ab}`, disabled: st.base[ab] >= 15 || R().pointBuySpent({...st.base, [ab]: st.base[ab] + 1}) > R().POINT_BUY_BUDGET, onClick: () => this._set({base: {...st.base, [ab]: st.base[ab] + 1}})}, "+"),
					h("span", {class: "cb__stepper-cost"}, `${R().POINT_BUY_COST[st.base[ab]]} pt`),
				);
			} else {
				baseCell = h("input", {class: "form-control cb__ab-input",
					type: "number",
					min: 3,
					max: 20,
					value: st.base[ab],
					"aria-label": `${R().ABILITY_NAMES[ab]} base score`,
					onChange: (e) => this._set({base: {...st.base, [ab]: Math.max(1, Math.min(20, Number(e.target.value) || 10))}})});
			}
			const bonus = (raceB[ab] || 0) + (bgB[ab] || 0);
			tbl.appendChild(h("div", {class: `cb__ab-row ${primary.has(ab) ? "cb__ab-row--primary" : ""}`, role: "row"},
				h("div", {class: "cb__ab-name"}, R().ABILITY_NAMES[ab], primary.has(ab) ? h("span", {class: "cb__ab-star", title: `Important for ${this.cls?.name}`}, "★") : null),
				h("div", {}, baseCell),
				h("div", {class: bonus ? "cb__ab-bonus" : "cb__muted"}, bonus ? R().fmtMod(bonus) : "—"),
				h("div", {class: "cb__ab-final"}, final[ab]),
				h("div", {class: "cb__ab-mod"}, R().fmtMod(R().mod(final[ab]))),
				h("div", {class: "cb__ab-impact"}, R().ABILITY_IMPACT[ab]),
			));
		}
		main.appendChild(tbl);

		// Bonuses
		if (!this._isModern && this.race) {
			main.appendChild(h("h3", {class: "cb__subhead"}, `${this.race.name} ability bonuses`));
			main.appendChild(h("label", {class: "cb__toggle"},
				h("input", {type: "checkbox", checked: st.customOrigin, onChange: (e) => this._set({customOrigin: e.target.checked, customOriginPicks: []})}),
				" Customize my origin ", h("span", {class: "cb__muted"}, "(Tasha's: move your racial bonuses to any abilities)"),
			));
			if (st.customOrigin) {
				main.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"},
					[["21", "+2 and +1"], ["111", "+1, +1 and +1"]].map(([id, label]) => h("button", {class: `cb__seg ${st.customOriginMode === id ? "cb__seg--active" : ""}`, onClick: () => this._set({customOriginMode: id, customOriginPicks: []})}, label))));
				this._renderBonusPicker(main, this._getRaceBonusSet(), st.customOriginPicks, (picks) => this._set({customOriginPicks: picks}));
			} else {
				const sets = R().getAbilityOptionSets(this.race.ability);
				if (!sets.length) main.appendChild(h("p", {class: "cb__muted"}, "This race has no ability score increases (check its subrace or traits)."));
				if (sets.length > 1) this._renderSetChooser(main, sets, st.raceAbilitySet, (ix) => this._set({raceAbilitySet: ix, raceAbilityPicks: []}));
				this._renderBonusPicker(main, sets[st.raceAbilitySet] || sets[0], st.raceAbilityPicks, (picks) => this._set({raceAbilityPicks: picks}));
			}
		}
		if (this._isModern && this.background) {
			main.appendChild(h("h3", {class: "cb__subhead"}, `${this.background.name} ability increases`));
			const sets = R().getAbilityOptionSets(this.background.ability);
			if (sets.length > 1) this._renderSetChooser(main, sets, st.bgAbilitySet, (ix) => this._set({bgAbilitySet: ix, bgAbilityPicks: []}));
			this._renderBonusPicker(main, sets[st.bgAbilitySet] || sets[0], st.bgAbilityPicks, (picks) => this._set({bgAbilityPicks: picks}));
		}
	}

	_renderSetChooser (main, sets, ix, onPick) {
		main.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"},
			sets.map((s, i) => h("button", {class: `cb__seg ${ix === i ? "cb__seg--active" : ""}`, onClick: () => onPick(i)}, R().describeAbilityOptionSet(s)))));
	}

	_renderBonusPicker (main, set, picks, onChange) {
		if (!set) return;
		const fixed = Object.entries(set.fixed);
		if (fixed.length) main.appendChild(h("div", {class: "cb__chips"}, fixed.map(([ab, n]) => h("span", {class: "cb__chip cb__chip--fixed"}, `${R().fmtMod(n)} ${R().ABILITY_NAMES[ab]}`))));
		set.choices.forEach((ch, i) => {
			const cur = picks[i] || [];
			const slots = ch.weights ? ch.weights.map(w => `+${w}`) : Array.from({length: ch.count}, () => `+${ch.amount}`);
			main.appendChild(h("div", {class: "cb__bonus-row"},
				slots.map((label, j) => h("label", {class: "cb__bonus-slot"}, h("span", {class: "cb__bonus-amt"}, label),
					h("select", {class: "form-control",
						"aria-label": `Ability for ${label}`,
						onChange: (e) => {
							const next = picks.map(p => [...(p || [])]);
							next[i] = [...(next[i] || [])];
							next[i][j] = e.target.value || null;
							onChange(next);
						}},
					h("option", {value: ""}, "Choose…"),
					ch.from.map(ab => h("option", {value: ab, selected: cur[j] === ab, disabled: cur.includes(ab) && cur[j] !== ab}, R().ABILITY_NAMES[ab]))),
				)),
			));
		});
	}

	/* -------------------------------------------- step: proficiencies */

	_renderStep_proficiencies (main) {
		const st = this._state;
		const sc = this.scores;
		const prof = R().profBonus(1);
		const {fixed, groups} = this._getSkillSources();
		main.appendChild(h("p", {class: "cb__lead"}, "Choose the skills your character is trained in. Each shows the bonus you'd roll with."));

		const saves = this.cls?.proficiency || [];
		main.appendChild(h("div", {class: "cb__facts cb__facts--inline"}, this._fact("Saving throws", saves.map(a => R().ABILITY_NAMES[a]).join(", ") || "—")));

		const taken = new Set(this.skills);
		for (const g of groups) {
			const cur = st.skillPicks[g.id] || [];
			main.appendChild(h("h3", {class: "cb__subhead"}, g.label, h("span", {class: "cb__count"}, ` ${cur.length}/${g.count}`)));
			main.appendChild(h("div", {class: "cb__skill-grid"}, g.from.map(sk => {
				const isFixed = fixed.has(sk);
				const isMine = cur.includes(sk);
				const isElsewhere = taken.has(sk) && !isMine;
				const bonus = R().mod(sc[R().SKILLS[sk]]) + prof;
				return h("button", {
					class: `cb__skill ${isMine ? "cb__skill--on" : ""} ${isFixed || isElsewhere ? "cb__skill--locked" : ""}`,
					disabled: isFixed || isElsewhere || (!isMine && cur.length >= g.count),
					title: isFixed ? `Already granted by ${fixed.get(sk).join(", ")}` : isElsewhere ? "Already chosen" : "",
					onClick: () => this._set({skillPicks: {...st.skillPicks, [g.id]: isMine ? cur.filter(s => s !== sk) : [...cur, sk]}}),
				}, h("span", {class: "cb__skill-name"}, R().titleCase(sk)), h("span", {class: "cb__skill-ab"}, R().SKILLS[sk].toUpperCase()), h("span", {class: "cb__skill-bonus"}, R().fmtMod(bonus)));
			})));
		}
		if (fixed.size) {
			main.appendChild(h("h3", {class: "cb__subhead"}, "Granted skills"));
			main.appendChild(h("div", {class: "cb__chips"}, [...fixed.entries()].map(([sk, src]) => h("span", {class: "cb__chip cb__chip--fixed"}, `${R().titleCase(sk)} (${src.join(", ")})`))));
		}

		const nExp = this._getExpertiseCount();
		if (nExp) {
			const options = [...this.skills, ...(this.tools.some(t => /thieves/i.test(t)) ? ["thieves' tools"] : [])];
			const cur = this.validExpertise; // picks for skills you no longer have are dropped
			main.appendChild(h("h3", {class: "cb__subhead"}, "Expertise", h("span", {class: "cb__count"}, ` ${cur.length}/${nExp}`)));
			main.appendChild(h("p", {class: "cb__muted"}, "Double your proficiency bonus for these."));
			main.appendChild(h("div", {class: "cb__skill-grid"}, options.map(sk => {
				const on = cur.includes(sk);
				return h("button", {class: `cb__skill ${on ? "cb__skill--on" : ""}`,
					disabled: !on && cur.length >= nExp,
					onClick: () => this._set({expertise: on ? cur.filter(s => s !== sk) : [...cur, sk]})}, h("span", {class: "cb__skill-name"}, R().titleCase(sk)));
			})));
		}

		const langs = this._getLanguageSources();
		main.appendChild(h("h3", {class: "cb__subhead"}, "Languages"));
		if (langs.fixed.length) main.appendChild(h("div", {class: "cb__chips"}, langs.fixed.map(l => h("span", {class: "cb__chip cb__chip--fixed"}, l))));
		this._renderMultiSelectGroups(main, langs.groups, st.languages, (id, vals) => this._set({languages: {...st.languages, [id]: vals}}), new Set(langs.fixed));

		const tools = this._getToolSources();
		if (tools.fixed.length || tools.groups.length) {
			main.appendChild(h("h3", {class: "cb__subhead"}, "Tools"));
			if (tools.fixed.length) main.appendChild(h("div", {class: "cb__chips"}, tools.fixed.map(t => h("span", {class: "cb__chip cb__chip--fixed"}, t))));
			this._renderMultiSelectGroups(main, tools.groups, st.tools, (id, vals) => this._set({tools: {...st.tools, [id]: vals}}), new Set(tools.fixed));
		}
	}

	_renderMultiSelectGroups (main, groups, picksMap, onChange, exclude = new Set()) {
		for (const g of groups) {
			const cur = picksMap[g.id] || [];
			main.appendChild(h("div", {class: "cb__ms-label"}, `${g.label} — choose ${g.count}`, h("span", {class: "cb__count"}, ` ${cur.length}/${g.count}`)));
			main.appendChild(h("div", {class: "cb__chips cb__chips--pick"}, (g.from || []).filter(v => !exclude.has(v)).map(v => {
				const on = cur.includes(v);
				return h("button", {class: `cb__chip cb__chip--btn ${on ? "cb__chip--on" : ""}`,
					disabled: !on && cur.length >= g.count,
					onClick: () => onChange(g.id, on ? cur.filter(x => x !== v) : [...cur, v])}, R().titleCase(v));
			})));
		}
	}

	/* -------------------------------------------- step: features */

	_renderStep_features (main) {
		const st = this._state;
		const choices = this._getFeatureChoicesSafe();
		if (!this.cls) { main.appendChild(h("p", {}, "Choose a class first.")); return; }
		main.appendChild(h("p", {class: "cb__lead"}, `Choices your ${[this.race?.name, this.cls.name].filter(Boolean).join(" ")} makes at level 1. Click a card to read exactly what it does.`));
		if (!choices.length) main.appendChild(h("p", {class: "cb__muted"}, "No choices needed at level 1."));

		const ctx = {level: 1, scores: this.scores, isSpellcaster: !!R().getCasterInfo(this.cls, this.subclass), armorProfs: this.cls.startingProficiencies?.armor || []};
		for (const ch of choices) {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			const curCount = ch.kind === "optionalfeature" ? (st.optFeaturePicks[ch.id] || []).length
				: ch.kind === "feat" ? (st.featPicks[ch.id] || []).length
					: ch.kind === "featureOption" ? (st.featureOptionPicks[ch.id] || []).length
						: ch.kind === "mastery" ? st.masteries.length : null;
			sec.appendChild(h("h3", {class: "cb__subhead"}, ch.label, ch.count ? h("span", {class: "cb__count"}, ` ${curCount}/${ch.count}`) : null));

			if (ch.kind === "optionalfeature") {
				this._renderPicker(sec, {
					items: this._data.getOptionalFeaturesByType(ch.featureType),
					scopeKey: "optfeature",
					max: ch.count,
					selected: st.optFeaturePicks[ch.id] || [],
					card: (of) => ({subtitle: (of.featureType || []).map(t => Parser.optFeatureTypeToFull?.(t) || t).join(", "), disabledReason: this._optFeaturePrereqFail(of)}),
					detail: (of) => renderStatsBlock(RenderOptionalFeatures.getRenderedOptionalFeature(of)),
					onChange: (uids) => this._set({optFeaturePicks: {...st.optFeaturePicks, [ch.id]: uids}}),
				});
			} else if (ch.kind === "feat") {
				const items = ch.featUids ? ch.featUids.map(u => this._data.findFeat(u)).filter(Boolean) : ch.category ? this._data.getFeatsByCategory(ch.category) : this._data.feats.filter(f => !["EB", "FS"].includes(String(f.category).toUpperCase()));
				this._renderPicker(sec, {
					items,
					scopeKey: "feat",
					max: ch.count,
					selected: st.featPicks[ch.id] || [],
					searchPlaceholder: "Search feats…",
					excluded: new Set(Object.entries(st.featPicks).filter(([k]) => k !== ch.id).flatMap(([, v]) => v).filter(uid => !this._data.findFeat(uid)?.repeatable)),
					card: (f) => {
						const pre = R().checkFeatPrerequisites(f, ctx);
						return {subtitle: f.ability ? `Ability increase` : "", tags: [f.category ? Parser.featCategoryToFull?.(f.category) || f.category : null, f.repeatable ? "Repeatable" : null], disabledReason: pre.ok ? null : `Requires ${pre.text}`};
					},
					detail: (f) => renderStatsBlock(RenderFeats.getRenderedFeat(f)),
					onChange: (uids) => this._set({featPicks: {...st.featPicks, [ch.id]: uids}}),
				});
			} else if (ch.kind === "fixedFeat") {
				for (const uid of ch.feats) {
					const f = this._data.findFeat(uid);
					sec.appendChild(f ? renderStatsBlock(RenderFeats.getRenderedFeat(f)) : h("p", {}, R().titleCase(R().stripUid(uid))));
				}
			} else if (ch.kind === "featureOption") {
				const opts = ch.options.map(o => this._resolveFeatureOption(o)).filter((e, i, a) => a.findIndex(o => o.name === e.name) === i);
				this._renderPicker(sec, {
					items: opts,
					max: ch.count,
					selected: st.featureOptionPicks[ch.id] || [],
					card: (f) => ({subtitle: String(Renderer.stripTags(JSON.stringify(f.entries?.[0] || ""))).replace(/^"|"$/g, "").slice(0, 90)}),
					detail: (f) => renderEntriesBlock(f.name, f.entries),
					onChange: (uids) => this._set({featureOptionPicks: {...st.featureOptionPicks, [ch.id]: uids}}),
				});
			} else if (ch.kind === "mastery") {
				this._renderMasteryPicker(sec, ch.count);
			}
		}
		this._renderFeatBenefits(main);
	}

	_findClassFeatureByName (name) {
		for (const lvl of (this.cls?.classFeatures || [])) for (const f of (Array.isArray(lvl) ? lvl : [lvl])) if (f?.name === name) return f;
		return null;
	}

	_optFeaturePrereqFail (of) {
		const pre = of.prerequisite?.[0];
		if (!pre) return null;
		if (pre.level && (pre.level.level || pre.level) > 1) return `Requires level ${pre.level.level || pre.level}`;
		if (pre.pact && !this._state.featureOptionPicks) return `Requires ${pre.pact}`;
		return null;
	}

	_renderSubclassDetail (sc) {
		const wrap = h("div");
		wrap.appendChild(h("h3", {class: "cb__detail-title"}, sc.name, h("span", {class: "cb__card-src"}, ` ${srcAbv(sc.source)}`)));
		const levels = [...new Set((sc.subclassFeatures || []).flat().map(f => f?.level).filter(Boolean))].sort((a, b) => a - b);
		wrap.appendChild(h("div", {class: "cb__muted"}, `Features at levels ${levels.join(", ")}`));
		// The levels you get now in full; later ones as a collapsed preview
		const firstLvl = levels[0] || 1;
		for (const f of R().getSubclassFeaturesAtLevel(sc, firstLvl)) wrap.appendChild(renderEntriesBlock(f.name, f.entries));
		for (const l of levels.filter(l => l > firstLvl)) {
			const feats = R().getSubclassFeaturesAtLevel(sc, l);
			if (!feats.length) continue;
			const det = h("details", {class: "cb__later-features"}, h("summary", {}, `Level ${l}: ${feats.map(f => f.name).join(", ")}`));
			feats.forEach(f => det.appendChild(renderEntriesBlock(f.name, f.entries)));
			wrap.appendChild(det);
		}
		return wrap;
	}

	_renderMasteryPicker (sec, count) {
		const st = this._state;
		const holder = h("div", {class: "cb__muted"}, "Loading weapons…");
		sec.appendChild(holder);
		this._data.pGetItems().then(items => {
			const profs = (this.cls.startingProficiencies?.weapons || []).map(w => String(w).toLowerCase());
			// Base weapons only (no magic/silvered variants), this edition's versions, ones the class can use
			const weapons = items.filter(it => it._isBaseItem && it.mastery?.length && it.weaponCategory
				&& !it.firearm && !/firearm/i.test(String(it.weaponCategory)) && !(it.property || []).some(p => /^(BF|AF)\|/.test(String(p?.uid || p)))
				&& RulesetUtilOk(it) && profs.some(p => p.startsWith(it.weaponCategory)))
				.filter((it, i, a) => a.findIndex(o => o.name === it.name) === i)
				.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
			holder.remove();
			sec.appendChild(h("p", {class: "cb__muted"}, "Mastery properties add a special effect when you attack with that weapon (e.g. Topple, Vex, Cleave)."));
			sec.appendChild(h("div", {class: "cb__chips cb__chips--pick"}, weapons.map(it => {
				const on = st.masteries.includes(it.name);
				const mastery = (it.mastery || []).map(m => String(m).split("|")[0]).join(", ");
				return h("button", {class: `cb__chip cb__chip--btn ${on ? "cb__chip--on" : ""}`,
					disabled: !on && st.masteries.length >= count,
					title: mastery,
					onClick: () => this._set({masteries: on ? st.masteries.filter(m => m !== it.name) : [...st.masteries, it.name]})}, `${it.name} — ${mastery}`);
			})));
		});
		const RulesetUtilOk = (it) => globalThis.CharacterRuleset.isModernSource(it.source) === this._isModern;
	}

	/* -------------------------------------------- step: spells */

	_renderStep_cantrips (main) { this._renderStep_spells(main); }

	_renderStep_spells (main) {
		const st = this._state;
		const c = this.cls;
		if (!c) { main.appendChild(h("p", {}, "Choose a class first.")); return; }
		const n = this.spellCounts;
		const maxLvl = Math.max(1, R().getMaxSpellLevel(c, 1, this.subclass));
		main.appendChild(h("p", {class: "cb__lead"},
			this._spellPart === "cantrips" ? "Cantrips are spells you can cast at will, as often as you like. They don't use spell slots and don't count toward your spell limit."
				: n.mode === "known" ? "Choose the spells you know. You can swap one when you level up."
					: n.spellbook ? "Choose the spells for your spellbook, then which of them you have prepared today. You can change prepared spells after a long rest."
						: "Choose the spells you have prepared. You can change them after a long rest."));

		const holder = h("div", {class: "cb__muted"}, "Loading spells…");
		main.appendChild(holder);
		this._pGetSpellPool({cls: c, subclass: this.subclass, classLevel: 1, maxLvl}).then(async list => {
			holder.remove();
			const cantrips = list.filter(sp => sp.level === 0);
			const leveled = list.filter(sp => sp.level > 0);
			const upd = (key, uids) => this._set({spellPicks: {...this._state.spellPicks, [key]: uids}});

			if (n.cantrips) this._renderSpellGroup(main, "Cantrips", cantrips, n.cantrips, st.spellPicks.cantrips, (u) => upd("cantrips", u), "cantrips");
			if (n.spellbook) {
				this._renderSpellGroup(main, "Spellbook", leveled, n.spellbook, st.spellPicks.spellbook, (u) => this._set({spellPicks: {...this._state.spellPicks, spellbook: u, spells: (this._state.spellPicks.spells || []).filter(x => u.includes(x))}}), "spellbook");
				const inBook = leveled.filter(sp => (st.spellPicks.spellbook || []).includes(uidOf(sp)));
				this._renderSpellGroup(main, "Prepared (from your spellbook)", inBook, n.spells, (st.spellPicks.spells || []).filter(u => inBook.some(sp => uidOf(sp) === u)), (u) => upd("spells", u), "spells");
			} else if (n.spells) {
				this._renderSpellGroup(main, n.mode === "known" ? "Spells known" : "Prepared spells", leveled, n.spells, st.spellPicks.spells, (u) => upd("spells", u), "spells");
			}
			// Always-prepared subclass spells (domain/oath spells)
			const sub = this.subclass?.additionalSpells?.[0]?.prepared?.["1"] || this.subclass?.additionalSpells?.[0]?.prepared?.[1];
			if (sub?.length && this._spellPart !== "cantrips") {
				main.appendChild(h("h3", {class: "cb__subhead"}, `${this.subclass.name} spells (always prepared)`));
				main.appendChild(h("div", {class: "cb__chips"}, sub.map(s => h("span", {class: "cb__chip cb__chip--fixed", html: renderTags(`{@spell ${s}}`)}))));
			}
			// Feat / species spell choices
			const all = await this._data.pGetSpells();
			const shownLists = new Set();
			for (const g of this._getExtraSpellGroups()) {
				this._renderSpellListChoice(main, g, shownLists);
				// (Not spells the character already has — a bonus pick must be a new spell)
				const have = this._existingSpellUids?.() || new Set();
				this._renderSpellGroup(main, `${g.label}`, this._filterSpellsByChoose(all, g.filter).filter(sp => !have.has(uidOf(sp)) || (st.spellPicks[g.id] || []).includes(uidOf(sp))), g.count, st.spellPicks[g.id] || [], (u) => upd(g.id, u), g.id);
			}
		});
	}

	/** Parse a 5etools additionalSpells "choose" filter like "level=0|class=Wizard" or {fromFilter: "..."} */
	_filterSpellsByChoose (spells, choose) {
		const filterStr = typeof choose === "string" ? choose : (choose?.fromFilter || "");
		const parts = Object.fromEntries(String(filterStr).split("|").map(p => p.split("=")).filter(p => p.length === 2).map(([k, v]) => [k.trim().toLowerCase(), v.trim().toLowerCase().split(";")]));
		return spells.filter(sp => {
			if (parts.level && !parts.level.includes(String(sp.level))) return false;
			if (parts.class) {
				const classes = (Renderer.spell.getCombinedClasses(sp, "fromClassList") || []).map(c => c.name.toLowerCase());
				if (!parts.class.some(c => classes.includes(c))) return false;
			}
			if (parts.school && !parts.school.includes(String(sp.school).toLowerCase())) return false;
			return true;
		}).sort((a, b) => a.level - b.level || SortUtil.ascSortLower(a.name, b.name));
	}

	/**
	 * @param [opts.softLimit] show "n/limit" but allow going over (any spell can be added; the DM decides)
	 */
	/** Filters for spell lists: level, school, casting time, and concentration/ritual. */
	_getSpellFacets () {
		const unit = (sp) => sp.time?.[0]?.unit;
		return [
			{id: "level", label: "Level", options: Array.from({length: 10}, (_, i) => ({value: String(i), label: i === 0 ? "Cantrip" : String(i)})), test: (sp, vals) => vals.includes(String(sp.level))},
			{id: "school", label: "School", options: ["A", "C", "D", "E", "V", "I", "N", "T"].map(v => ({value: v, label: Parser.spSchoolAbvToFull(v)})), test: (sp, vals) => vals.includes(sp.school)},
			{id: "time", label: "Casting", options: [{value: "action", label: "Action"}, {value: "bonus", label: "Bonus action"}, {value: "reaction", label: "Reaction"}, {value: "long", label: "1 minute+", title: "Takes a minute or more"}], test: (sp, vals) => vals.includes(["action", "bonus", "reaction"].includes(unit(sp)) ? unit(sp) : "long")},
			{id: "props", label: "Other", options: [{value: "conc", label: "Concentration"}, {value: "noconc", label: "No concentration"}, {value: "ritual", label: "Ritual"}], test: (sp, vals) => vals.some(v => v === "ritual" ? !!sp.meta?.ritual : v === "conc" ? !!sp.duration?.[0]?.concentration : !sp.duration?.[0]?.concentration)},
		];
	}

	_renderSpellGroup (main, label, spells, count, selected, onChange, groupKey = null, opts = {}) {
		// Cantrips and leveled spells are separate steps
		const isCantripGroup = ["cantrips", "cantripIn"].includes(groupKey) || (spells.length > 0 && spells.every(s => s.level === 0));
		if ((this._spellPart === "cantrips" && !isCantripGroup) || (this._spellPart === "spells" && isCantripGroup)) return;
		// Highest spell level first (your lists stay ahead of spells marked "Not on your lists"), then by name
		const isOffList = (sp) => this._spellsNotAllowed?.has(uidOf(sp)) ? 1 : 0;
		spells = [...spells].sort((a, b) => isOffList(a) - isOffList(b) || b.level - a.level || SortUtil.ascSortLower(a.name, b.name));
		// A spell can only be chosen once across all groups (e.g. class cantrips vs a racial cantrip)
		const sp = this._state.spellPicks;
		const excluded = new Set(Object.entries(sp).filter(([k]) => k !== groupKey && !(groupKey === "spells" && k === "spellbook") && !(groupKey === "spellbook" && k === "spells")).flatMap(([, v]) => v || []));
		const sec = h("section", {class: "cb__feature-choice"});
		main.appendChild(sec);
		const nSel = (selected || []).length;
		// 2014 Eldritch Knight / Arcane Trickster: new spells from two schools, with a few free picks
		const schoolLimit = this._getSpellSchoolLimit?.(groupKey);
		const isOutside = (sp) => schoolLimit && sp.level > 0 && !schoolLimit.schools.includes(sp.school);
		const nOutside = schoolLimit ? (selected || []).filter(u => { const s0 = spells.find(x => uidOf(x) === u); return s0 && isOutside(s0); }).length : 0;
		if (schoolLimit) sec.appendChild(h("p", {class: "cb__muted"}, schoolLimit.text));
		sec.appendChild(h("h3", {class: "cb__subhead"}, label,
			h("span", {class: "cb__count"}, opts.softLimit != null ? ` ${nSel}/${opts.softLimit}` : count >= 999 ? ` (${nSel})` : ` ${nSel}/${count}`),
			opts.softLimit != null && nSel > opts.softLimit ? h("span", {class: "cb__over"}, ` ${nSel - opts.softLimit} over your usual limit`) : null));
		if (opts.softLimit != null) count = 999;
		this._renderPicker(sec, {
			items: spells,
			max: count,
			selected: selected || [],
			searchPlaceholder: "Search spells…",
			excluded,
			scopeKey: "spells",
			facets: this._getSpellFacets(),
			alwaysShown: this._alwaysShownSpells,
			extraFilter: opts.extraFilter,
			hiddenHint: opts.hiddenHint,
			isNoChosenChips: true,
			isPinChosen: true,
			isKeepOrder: true, // already sorted: highest level first
			card: (sp) => ({
				disabledReason: isOutside(sp) && nOutside >= schoolLimit.free && !(selected || []).includes(uidOf(sp)) ? `Must be ${schoolLimit.schoolNames}` : null,
				subtitle: `${sp.level === 0 ? "Cantrip" : `Level ${sp.level}`} • ${Parser.spSchoolAbvToFull(sp.school)}`,
				tags: [
					this._spellOrigins?.get(uidOf(sp)) ? `✦ ${this._spellOrigins.get(uidOf(sp))}` : null,
					this._spellsNotAllowed?.has(uidOf(sp)) ? `⚠ Not on your lists${this._spellMaxLevel != null && sp.level > this._spellMaxLevel ? " \u2022 above your spell level" : ""}` : null,
					sp.time?.[0] ? `${sp.time[0].number} ${sp.time[0].unit}` : null,
					sp.duration?.[0]?.concentration ? "Concentration" : null,
					sp.meta?.ritual ? "Ritual" : null,
					sp.range?.distance ? (sp.range.distance.type === "self" ? "Self" : sp.range.distance.type === "touch" ? "Touch" : `${sp.range.distance.amount || ""} ${sp.range.distance.type}`) : null,
				],
			}),
			detail: (sp) => renderStatsBlock(RenderSpells.getRenderedSpell(sp, {subclassLookup: {}})),
			onChange,
		});
	}

	/* -------------------------------------------- step: equipment */

	_renderStep_equipment (main) {
		const st = this._state;
		main.appendChild(h("p", {class: "cb__lead"}, "Pick your starting gear. Armor you pick is equipped automatically and updates your AC."));
		const c = this.cls;
		const b = this.background;
		const eq = st.equipment;
		const setEq = (patch) => this._set({equipment: {...this._state.equipment, ...patch}});

		const renderItemList = (arr) => h("ul", {class: "cb__item-list"}, (arr || []).map(it => {
			if (it.item) return h("li", {html: renderTags(`${it.quantity ? `${it.quantity}× ` : ""}{@item ${it.item}}`)});
			if (it.value != null) return h("li", {}, `${it.value / 100} gp`);
			if (it.special) return h("li", {}, it.special);
			if (it.equipmentType) return h("li", {}, this._equipmentTypeLabel(it.equipmentType));
			if (typeof it === "string") return h("li", {html: renderTags(`{@item ${it}}`)});
			return null;
		}));

		const renderOptionSets = (title, defaultData, keyPrefix, groupPicks) => {
			main.appendChild(h("h3", {class: "cb__subhead"}, title));
			(defaultData || []).forEach((grp, gi) => {
				const keys = Object.keys(grp).filter(k => k !== "_");
				if (grp._) main.appendChild(h("div", {class: "cb__eq-fixed"}, h("span", {class: "cb__muted"}, "You get: "), renderItemList(grp._)));
				if (!keys.length) return;
				const cur = groupPicks[`${keyPrefix}${gi}`] || keys[0];
				main.appendChild(h("div", {class: "cb__eq-options"}, keys.map(k => h("button", {
					class: `cb__eq-option ${cur === k ? "cb__eq-option--on" : ""}`,
					onClick: () => setEq({groupPicks: {...eq.groupPicks, [`${keyPrefix}${gi}`]: k}}),
				}, h("div", {class: "cb__eq-option-key"}, `Option ${k.toUpperCase()}`, this._getOptionAcLabel(grp[k])), renderItemList(grp[k])))));
			});
		};

		if (c?.startingEquipment) {
			if (c.startingEquipment.goldAlternative && !this._isModern) {
				main.appendChild(h("label", {class: "cb__toggle"}, h("input", {type: "checkbox", checked: eq.takeGold, onChange: (e) => setEq({takeGold: e.target.checked})}),
					" Take starting gold instead ", h("span", {class: "cb__muted", html: `(${renderTags(c.startingEquipment.goldAlternative)})`})));
			}
			if (!eq.takeGold) renderOptionSets(`${c.name} equipment`, c.startingEquipment.defaultData, "class", eq.groupPicks);
		}
		const bgEq = b?.startingEquipment;
		if (bgEq?.length) renderOptionSets(`${b.name} equipment`, bgEq, "bg", eq.groupPicks);

		// Placeholders that need a specific item (e.g. "any martial weapon")
		const placeholders = this._getEquipmentPlaceholders();
		if (placeholders.length) {
			main.appendChild(h("h3", {class: "cb__subhead"}, "Choose specific items"));
			const holder = h("div");
			main.appendChild(holder);
			Promise.all(placeholders.map(p => this._data.pGetItemsForEquipmentType(p.equipmentType).then(items => ({...p, items})))).then(list => {
				for (const p of list) {
					holder.appendChild(h("label", {class: "cb__eq-placeholder"}, h("span", {}, this._equipmentTypeLabel(p.equipmentType)),
						h("select", {class: "form-control", onChange: (e) => setEq({placeholderPicks: {...this._state.equipment.placeholderPicks, [p.key]: e.target.value}})},
							h("option", {value: ""}, "Choose…"),
							p.items.map(it => h("option", {value: `${it.name}|${it.source}`, selected: eq.placeholderPicks[p.key] === `${it.name}|${it.source}`}, `${it.name} (${srcAbv(it.source)})`)))));
				}
			});
		}
	}

	/** "AC 16" badge for an equipment option containing armor (uses cached items; empty until loaded). */
	_getOptionAcLabel (arr) {
		const items = this._itemsCache;
		if (!items) return null;
		const find = (uid) => {
			const [name, src] = String(uid).toLowerCase().split("|");
			return items.find(it => it.name.toLowerCase() === name && (!src || it.source.toLowerCase() === src)) || items.find(it => it.name.toLowerCase() === name);
		};
		const resolved = (arr || []).map(it => typeof it === "string" ? find(it) : it?.item ? find(it.item) : null).filter(Boolean);
		const type = (it) => String(it.type || "").split("|")[0];
		const armor = resolved.find(it => ["LA", "MA", "HA"].includes(type(it)));
		const shield = resolved.find(it => type(it) === "S");
		if (!armor && !shield) return null;
		const ac = R().computeAc({scores: this.scores, armor, shield, classNames: [this.cls?.name]}).ac;
		return h("span", {class: "cb__eq-ac", title: "Armor Class with this option"}, `AC ${ac}`);
	}

	_equipmentTypeLabel (t) {
		return ({
			weaponMartial: "Martial weapon",
			weaponMartialMelee: "Martial melee weapon",
			weaponMartialRanged: "Martial ranged weapon",
			weaponSimple: "Simple weapon",
			weaponSimpleMelee: "Simple melee weapon",
			weaponSimpleRanged: "Simple ranged weapon",
			instrumentMusical: "Musical instrument",
			setGaming: "Gaming set",
			toolArtisan: "Artisan's tools",
			focusSpellcastingArcane: "Arcane focus",
			focusSpellcastingDruidic: "Druidic focus",
			focusSpellcastingHoly: "Holy symbol",
		})[t] || R().titleCase(String(t).replace(/([A-Z])/g, " $1"));
	}

	/** Chosen equipment entries (raw starting-equipment objects), resolved from option picks. */
	_getChosenEquipmentEntries () {
		const st = this._state;
		const out = [];
		const take = (defaultData, prefix) => (defaultData || []).forEach((grp, gi) => {
			if (grp._) grp._.forEach((it, ii) => out.push({it, key: `${prefix}${gi}_${ii}`}));
			const keys = Object.keys(grp).filter(k => k !== "_");
			if (!keys.length) return;
			const k = st.equipment.groupPicks[`${prefix}${gi}`] || keys[0];
			(grp[k] || []).forEach((it, ii) => out.push({it, key: `${prefix}${gi}${k}_${ii}`}));
		});
		if (this.cls?.startingEquipment && !st.equipment.takeGold) take(this.cls.startingEquipment.defaultData, "class");
		if (this.background?.startingEquipment) take(this.background.startingEquipment, "bg");
		return out;
	}

	_getEquipmentPlaceholders () {
		return this._getChosenEquipmentEntries().filter(({it}) => it && typeof it === "object" && it.equipmentType).map(({it, key}) => ({key, equipmentType: it.equipmentType}));
	}

	async _pResolveEquipment () {
		const out = [];
		let goldCp = 0;
		for (const {it, key} of this._getChosenEquipmentEntries()) {
			if (it?.item && it.containsValue != null) goldCp += Number(it.containsValue) || 0;
			if (typeof it === "string") {
				const item = await this._data.pFindItem(it);
				out.push(item ? {item, quantity: 1} : {name: R().titleCase(R().stripUid(it)), quantity: 1});
			} else if (it.item) {
				const item = await this._data.pFindItem(it.item);
				out.push(item ? {item, quantity: it.quantity || 1} : {name: R().titleCase(R().stripUid(it.item)), quantity: it.quantity || 1});
			} else if (it.value != null) {
				goldCp += Number(it.value) || 0;
			} else if (it.containsValue != null) {
				goldCp += Number(it.containsValue) || 0; // e.g. "a belt pouch containing 15 gp"
			} else if (it.special) {
				out.push({name: it.special, quantity: it.quantity || 1});
			} else if (it.equipmentType) {
				const pick = this._state.equipment.placeholderPicks[key];
				const item = pick ? await this._data.pFindItem(pick) : null;
				out.push(item ? {item, quantity: it.quantity || 1} : {name: this._equipmentTypeLabel(it.equipmentType), quantity: 1});
			}
		}
		if (this._state.equipment.takeGold && this.cls?.startingEquipment?.goldAlternative) {
			const m = String(this.cls.startingEquipment.goldAlternative).match(/(\d+)d(\d+)\s*[×x*]\s*(\d+)/);
			if (m) goldCp += Math.round(Number(m[1]) * (Number(m[2]) + 1) / 2 * Number(m[3]) * 100);
		}
		return {items: out, goldGp: goldCp / 100};
	}

	/* -------------------------------------------- step: details */

	_renderStep_details (main) {
		const st = this._state;
		main.appendChild(h("p", {class: "cb__lead"}, "Bring your character to life. Only a name and alignment are required."));
		main.appendChild(h("label", {class: "cb__field"},
			h("span", {}, "Name", h("button", {class: "ve-btn ve-btn-default ve-btn-xs cb__suggest", type: "button", onClick: (e) => { e.preventDefault(); this._set({name: this._randomName()}); }}, "🎲 Random name")),
			h("input", {class: "form-control", value: st.name, maxlength: 60, placeholder: "What are you called?", onInput: (e) => this._set({name: e.target.value}, {rerender: false})})));

		main.appendChild(h("div", {class: "cb__field-label"}, "Alignment"));
		main.appendChild(h("div", {class: "cb__align-grid"}, ALIGNMENTS.map(al => {
			const k = al.join("");
			const on = (st.alignment || []).join("") === k;
			return h("button", {class: `cb__align ${on ? "cb__align--on" : ""}`, onClick: () => this._set({alignment: al})}, ALIGNMENT_NAMES[k]);
		})));

		{
			const fillsAll = Object.values(st.details || {}).some(v => String(v || "").trim());
			main.appendChild(h("div", {class: "cb__generate"},
				h("button", {
					class: "cb__btn-auto",
					type: "button",
					title: "Write a backstory, personality, ideal, bond, flaw and appearance from your species, class, subclass, background, alignment and abilities. Each click writes a different story. You can edit everything afterwards.",
					onClick: async (e) => {
						if (fillsAll && !confirm("Replace your current personality and backstory with a generated one?")) return;
						const btn = e.currentTarget;
						btn.disabled = true;
						btn.textContent = "Writing…";
						try { this._set({details: {...this._state.details, ...await this._pGenerateBackstory()}}); } catch (err) {
							console.error(err);
							JqueryUtil.doToast({type: "danger", content: `Couldn't generate a backstory: ${err.message}`});
							btn.disabled = false;
							btn.textContent = "🎲 Generate backstory";
						}
					},
				}, "🎲 Generate backstory"),
				h("span", {class: "cb__muted"}, " A different story each time, built from your character — including why they'd join a party. Edit it however you like.")));
		}

		const bgSuggestions = this._getBackgroundCharacteristics();
		const field = (key, label, placeholder, rows = 2) => {
			const sugg = bgSuggestions[key];
			main.appendChild(h("label", {class: "cb__field"},
				h("span", {}, label, sugg?.length ? h("button", {class: "ve-btn ve-btn-default ve-btn-xs cb__suggest",
					type: "button",
					title: `Suggest from your ${this.background?.name} background`,
					onClick: (e) => { e.preventDefault(); this._set({details: {...this._state.details, [key]: sugg[Math.floor(Math.random() * sugg.length)]}}); }}, "🎲 Suggest") : null),
				h("textarea", {class: "form-control", rows, placeholder, onInput: (e) => this._set({details: {...this._state.details, [key]: e.target.value}}, {rerender: false})}, st.details[key] || "")));
		};
		field("personality", "Personality traits", "How do you act? What do people notice about you?");
		field("ideals", "Ideals", "What do you believe in?");
		field("bonds", "Bonds", "Who or what do you care about?");
		field("flaws", "Flaws", "What gets you into trouble?");
		field("appearance", "Appearance", "Height, build, distinguishing features…");
		field("backstory", "Backstory", "Where did you come from? Why are you adventuring?", 5);
		// Type @ in any of these to link site content (spells, items, creatures…)
		attachTagAutocompleteAll(main, {selector: "textarea"});
	}

	/** What the story generator knows about this character. */
	_getStoryContext () {
		const sub = this.subclass;
		return {
			name: this._state.name,
			species: this.raceBase?.name || this.race?.name,
			speciesVersion: this._state.raceVersion || null,
			className: this.cls?.name,
			subclass: sub?.name || "",
			subclassOption: this._getSubclassOption(),
			background: this.background?.name,
			alignment: this._state.alignment || ["N"],
			scores: this.scores,
			skills: this.skills || [],
			featureChoices: this._getResolvedGrants?.().notes || {},
			bgTables: this._getBackgroundCharacteristics(),
		};
	}

	/** Generated backstory, why they join the party, a secret, DM hooks, personality, ideal, bond, flaw and looks. */
	async _pGenerateBackstory () {
		const story = generateStory(this._getStoryContext());
		const out = {backstory: story.backstory, personality: story.personality, ideals: story.ideals, bonds: story.bonds, flaws: story.flaws};
		if (!String(this._state.details?.appearance || "").trim()) out.appearance = story.appearance;
		return out;
	}

	/** Suggested characteristics from 2014 background tables ("d8 Personality Trait" etc.). */
	_getBackgroundCharacteristics () {
		const out = {};
		const map = [["personality", /personality/i], ["ideals", /ideal/i], ["bonds", /bond/i], ["flaws", /flaw/i]];
		const walk = (ent) => {
			if (!ent || typeof ent !== "object") return;
			if (ent.type === "table" && ent.colLabels) {
				const label = ent.colLabels.join(" ");
				for (const [key, re] of map) if (re.test(label) && !out[key]) out[key] = (ent.rows || []).map(r => Renderer.stripTags(String(r[r.length - 1]?.entry ?? r[r.length - 1])));
			}
			for (const v of Object.values(ent)) (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []).forEach(walk);
		};
		(this.background?.entries || []).forEach(walk);
		return out;
	}

	/* -------------------------------------------- step: review */

	_renderStep_review (main) {
		const err = this._validate("review");
		if (err) {
			main.appendChild(h("div", {class: "cb__notice cb__notice--warn"}, "Almost there: ", err));
		} else {
			main.appendChild(h("div", {class: "cb__notice cb__notice--ok"}, "Everything's set. Review your sheet, then create your character."));
		}
		const holder = h("div", {class: "cb__review"}, h("div", {class: "cb__muted"}, "Building your sheet…"));
		main.appendChild(holder);
		this._pBuildCharacter().then(ch => {
			holder.innerHTML = "";
			try {
				const fn = Renderer.hover.getFnRenderCompact(UrlUtil.PG_CHARACTERS, {isStatic: true});
				const rendered = fn(ch, {isStatic: true});
				const tbl = h("table", {class: "ve-w-100 stats cb-stats"});
				if (rendered instanceof Node) tbl.appendChild(rendered);
				else tbl.innerHTML = String(rendered);
				holder.appendChild(tbl);
			} catch (e) {
				console.warn("Preview failed", e);
				holder.appendChild(h("pre", {class: "cb__json"}, JSON.stringify(ch, null, 2)));
			}
		}).catch(e => {
			holder.innerHTML = "";
			holder.appendChild(h("div", {class: "cb__error"}, `Couldn't build the character: ${e.message}`));
		});
	}

	/* -------------------------------------------- build & save */

	/** Resolve spell name refs ("command", "hellish rebuke|phb") to this edition's spell entities. */
	async _pResolveSpellRefs (refs) {
		if (!refs?.length) return [];
		const spells = await this._data.pGetSpells();
		return refs.map(ref => {
			const [name, src] = String(ref).toLowerCase().split("|");
			return spells.find(sp => sp.name.toLowerCase() === name && (!src || sp.source.toLowerCase() === src))
				|| spells.find(sp => sp.name.toLowerCase() === name)
				|| null;
		}).filter(Boolean);
	}

	async _pBuildCharacter () {
		const c = this.cls;
		const sc = this.scores;
		const {items, goldGp} = await this._pResolveEquipment();
		const spellsAll = c ? await this._data.pGetSpells() : [];
		const byUid = (uids) => (uids || []).map(u => spellsAll.find(sp => uidOf(sp) === u)).filter(Boolean);
		const extra = [
			...this._getExtraSpellGroups().flatMap(g => byUid(this._state.spellPicks[g.id])),
			// Always-prepared/known spells from subclass (domain spells) and race (e.g. Thaumaturgy)
			...await this._pResolveSpellRefs([...R().getFixedAdditionalSpells(this.subclass, 1, this._getSubclassOption()), ...R().getFixedAdditionalSpells(this.race, 1)]),
		];

		const optPicks = this._getChosenFeatureOptionEnts();

		const subFeatures = this.subclass ? R().getSubclassFeaturesAtLevel(this.subclass, 1) : [];
		const grants = this._getResolvedGrants();
		const build = {
			ruleset: this._ruleset,
			name: this._state.name.trim() || "Unnamed hero",
			owner: this._owner,
			alignment: this._state.alignment,
			race: this.race,
			raceBase: this.raceBase,
			raceVersion: this._state.raceVersion || null,
			raceSize: this._state.raceSize || null,
			spellAbility: this._state.raceSpellAbility || null,
			cls: c,
			subclass: this.subclass,
			subSubclass: this._getSubclassOption(),
			background: this.background,
			scores: sc,
			saves: [...new Set([...(c?.proficiency || []), ...grants.saves])],
			skills: [...new Set([...this.skills, ...grants.skills])],
			expertise: [...new Set([...this.validExpertise.filter(e => R().SKILLS[e]), ...grants.expertise])],
			languages: [...new Set([...this.languages, ...grants.languages])],
			tools: [...new Set([...this.tools, ...grants.tools, ...this.validExpertise.filter(e => !R().SKILLS[e]).map(e => `${R().titleCase(e)} (expertise)`)])],
			armorProfs: [...new Set([...(c?.startingProficiencies?.armor || []).map(a => typeof a === "object" ? a.proficiency : R().proficiencyText(a)).filter(Boolean), ...grants.armor.map(a => a.replace(/ armor$/, "").replace(/^shields$/, "shield"))])],
			weaponProfs: [...new Set([...(c?.startingProficiencies?.weapons || []).map(R().proficiencyText).filter(Boolean), ...grants.weapons.map(w => w.replace(/ weapons$/, ""))])],
			extraResist: [...grants.resist, ...Object.values(this._state.raceResist || {}).flat()],
			featureChoices: grants.notes,
			extraSenses: grants.senses,
			feats: this._getChosenFeats(),
			optionalFeatures: this._getChosenOptionalFeatures(),
			chosenFeatureOptions: optPicks,
			masteries: this._state.masteries,
			spells: {cantrips: byUid(this._state.spellPicks.cantrips), spells: byUid(this._preparedSpellPicks), spellbook: byUid(this._state.spellPicks.spellbook), extra},
			equipment: items,
			goldGp,
			companions: this._getCompanionPayloads(),
			details: this._state.details,
			level: 1,
			hpMax: c ? R().averageHpAtLevel1(c, sc, this._getHpCtx()) : 1,
			classFeatures: c ? R().getClassFeaturesAtLevel(c, 1) : [],
			subclassFeatures: subFeatures,
		};
		const ch = CbExport.toCharacter(build);
		R().recomputeDerived(ch, {isModern: this._isModern, race: this.race, getItem: await this._pGetItemLookup()});
		return ch;
	}

	/** Item data by {name, source} (exact source first), for weapons, armor and shields on the sheet. */
	async _pGetItemLookup () {
		if (!this._itemLookup) {
			const items = await this._data.pGetItems();
			const byKey = new Map();
			const byName = new Map();
			for (const it of items) {
				byKey.set(`${it.name}|${it.source}`.toLowerCase(), it);
				const n = it.name.toLowerCase();
				// Prefer this edition's core book for unsourced names
				if (!byName.has(n) || (this._isModern ? it.source === "XPHB" : it.source === "PHB")) byName.set(n, it);
			}
			this._itemLookup = ({name, source}) => byKey.get(`${name}|${source}`.toLowerCase()) || byName.get(String(name).toLowerCase()) || null;
		}
		return this._itemLookup;
	}

	async _pFinish () {
		const btn = this._root.querySelector(".cb__btn-finish");
		if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }
		try {
			const ch = await this._pBuildCharacter();
			const res = await this._onSave(ch, {startLevel: Number(this._state.startLevel) || 1});
			if (res?.ok) {
				this.clearDraft();
			} else if (btn) {
				btn.disabled = false;
				btn.textContent = this._finishLabel;
			}
		} catch (e) {
			console.error(e);
			JqueryUtil.doToast({type: "danger", content: `Couldn't save the character: ${e.message}`});
			if (btn) { btn.disabled = false; btn.textContent = this._finishLabel; }
		}
	}
}

globalThis.CharacterBuilderApp = CharacterBuilderApp;
