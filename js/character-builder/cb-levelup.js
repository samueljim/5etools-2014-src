/**
 * Level-up flow for an existing character, in the same guided style as the builder.
 * Steps: Class → Hit Points → What's New → Choices → Spells → Review. Only the steps a level needs are shown.
 */
import {CharacterBuilderApp, h, renderEntriesBlock, renderStatsBlock, renderTags, uidOf, srcAbv} from "./cb-app.js";
import {attachTagAutocomplete, attachTagAutocompleteAll} from "./cb-tag-autocomplete.js";
import {CbData} from "./cb-data.js";
import {RenderFeats} from "../render-feats.js";
import {RenderOptionalFeatures} from "../render-optionalfeatures.js";

const R = () => globalThis.CbRules;

const LU_STEPS = [
	{id: "lu_class", label: "Class"},
	{id: "lu_subclass", label: "Subclass"},
	{id: "lu_hp", label: "Hit Points"},
	{id: "lu_new", label: "What's New"},
	{id: "lu_choices", label: "Choices"},
	{id: "lu_cantrips", label: "Cantrips"},
	{id: "lu_spells", label: "Spells"},
	{id: "lu_review", label: "Review"},
];

const totalLevel = (ch) => (ch.class || []).reduce((s, c) => s + (Number(c.level) || 0), 0);

export class CharacterLevelUpApp extends CharacterBuilderApp {
	/**
	 * @param opts.character existing character JSON
	 * @param opts.onSave async (updatedCharacter) => {ok}
	 */
	/**
	 * @param opts.mode "levelup" | "spells" | "details"
	 * @param opts.onSwitchMode (mode) => void — header tabs ("json" for the advanced editor)
	 */
	constructor (opts) {
		const ruleset = globalThis.CharacterRuleset.getForCharacter(opts.character);
		super({...opts, ruleset, owner: opts.character.source});
		this._character = MiscUtil.copyFast(opts.character);
		this._mode = opts.mode || "levelup";
		this._onSwitchMode = opts.onSwitchMode;
		this._chainTo = opts.chainTo || null; // building a new character up to its starting level
		this._state = this._getInitialState();
		if (this._mode === "details") {
			// Working copy of the whole sheet — every field on the Sheet tab edits this directly
			this._sheet = MiscUtil.copyFast(opts.character);
			Renderer.character?._ensureStructuredEquipment?.(this._sheet);
		}
	}

	get _title () {
		if (this._mode === "spells") return `Spells — ${this._character.name}`;
		if (this._mode === "details") return `Edit sheet — ${this._character.name}`;
		if (this._mode === "subclass") return `Subclass — ${this._character.name}`;
		if (this._chainTo) return `Building ${this._character.name}: level ${totalLevel(this._character) + 1} of ${this._chainTo}`;
		return `Level up ${this._character.name}`;
	}

	get _finishLabel () {
		if (this._mode === "spells") return "Save spells";
		if (this._mode === "details") return "Save changes";
		if (this._mode === "subclass") return "Save subclass";
		return `Reach level ${totalLevel(this._character) + 1}`;
	}

	/** Back to the editor's menu (Level up / Spells / Sheet / History / Advanced) — instead of a row of tabs. */
	_headerExtras () {
		if (!this._onSwitchMode) return null;
		return h("button", {class: "ve-btn ve-btn-default ve-btn-sm cb__btn-menu", type: "button", title: "Choose something else to edit", onClick: () => this._onSwitchMode("home")}, "\u2630 Edit menu");
	}

	get _isNameEditable () { return false; }

	/** Everything chosen for a particular class level — cleared when the level-up target class changes. */
	_getTargetResetPatch () {
		this._preparedNeed = null;
		return {
			subclass: null,
			subSubclass: null,
			hpMethod: "average",
			hpRoll: null,
			asiMode: "asi",
			asiPicks: [],
			asiFeat: null,
			asiFeatPicks: [],
			optFeaturePicks: {},
			featPicks: {},
			featureOptionPicks: {},
			featGrantPicks: {},
			featAbilityPicks: {},
			expertise: [],
			masteries: [],
			mcSkillPicks: [],
			spellPicks: {cantrips: [], spells: [], spellbook: []},
			preparedAll: [],
			_spellsInit: false,
			swapOut: null,
			cantripOut: null,
		};
	}

	_getInitialState () {
		const det = this._getExistingDetails?.() || {};
		return {
			v: 1,
			step: this._mode === "spells" ? "ed_spells" : this._mode === "details" ? "ed_details" : this._mode === "subclass" ? "ed_subclass" : "lu_class",
			alignment: this._character?.alignment || null,
			details: det,
			name: this._character?.name,
			target: this._character?.class?.length === 1 ? "existing:0" : null,
			hpMethod: "average",
			hpRoll: null,
			subclass: null,
			asiMode: "asi",
			asiPicks: [],
			asiFeat: null,
			asiFeatPicks: [],
			optFeaturePicks: {},
			featPicks: {},
			featureOptionPicks: {},
			expertise: [],
			masteries: [],
			mcSkillPicks: [],
			spellPicks: {cantrips: [], spells: [], spellbook: []},
			bookScope: {},
		};
	}

	_loadDraft () { return null; }

	_saveDraft () { /* level-ups are short; no draft */ }

	/* -------------------------------------------- resolution */

	async pMount () {
		this._root.classList.remove("cb--json");
		this._root.classList.add("cb");
		this._root.innerHTML = "";
		this._root.appendChild(h("div", {class: "cb__loading"}, h("div", {class: "cb__spinner"}), h("div", {text: "Loading the rules…"})));
		const pg = UrlUtil.getCurrentPage?.();
		if (pg && UrlUtil.URL_TO_HASH_BUILDER && !UrlUtil.URL_TO_HASH_BUILDER[pg]) UrlUtil.URL_TO_HASH_BUILDER[pg] = (ent) => UrlUtil.encodeForHash([ent.name, ent.source]);
		try {
			this._data = await CbData.pGet(this._ruleset);
			this._raw = await DataUtil.class.loadJSON();
		} catch (e) {
			this._root.innerHTML = "";
			this._root.appendChild(h("div", {class: "cb__error"}, "Couldn't load the rules data. Please refresh the page."));
			return;
		}
		try {
			const allSpells = await this._data.pGetSpells();
			this._allSpellUids = new Set(allSpells.map(uidOf));
			// Unsourced sheet refs ("Fog Cloud"): prefer this edition's core book, then any book
			const core = this._isModern ? ["xphb"] : ["phb"];
			this._spellUidByName = new Map();
			[...allSpells].sort((a, b) => Number(core.includes(b.source.toLowerCase())) - Number(core.includes(a.source.toLowerCase())))
				.forEach(sp => { if (!this._spellUidByName.has(sp.name.toLowerCase())) this._spellUidByName.set(sp.name.toLowerCase(), uidOf(sp)); });
			await this._pInitManagedPool();
		} catch (e) { console.warn("Couldn't load class spell lists", e); }
		this._render();
	}

	/**
	 * Every spell the character's (first) caster class could have — its class list plus subclass/feat expanded spells.
	 * Only these sheet spells are managed (counted, removable) by the spell tools; anything else on the sheet
	 * (another class's spells, feat or item spells, homebrew) is left alone and kept on save.
	 */
	async _pInitManagedPool () {
		const uids = new Set();
		for (const e of (this._character.class || [])) {
			const cls = this._resolveClass(e);
			const subclass = this._resolveSubclass(cls, e.subclass);
			if (!cls || !R().getCasterInfo(cls, subclass)) continue;
			(await this._pGetSpellPool({cls, subclass, classLevel: 20, maxLvl: 9})).forEach(sp => uids.add(uidOf(sp)));
		}
		if (uids.size) this._managedPool = {uids};
	}

	/** Class entity for a character class entry (exact source first, so 2014 characters keep 2014 rules). */
	_resolveClass (entry) {
		return (this._raw.class || []).find(c => c.name === entry.name && c.source === entry.source)
			|| this._data.classes.find(c => c.name === entry.name)
			|| null;
	}

	_resolveSubclass (cls, sub) {
		if (!cls || !sub) return null;
		// Sheets store either the full or the short name ("The Genie" / "Genie")
		const norm = (x) => String(x || "").toLowerCase().replace(/^the\s+/, "").trim();
		const want = [sub.shortName, sub.name].filter(Boolean).map(norm);
		const isMatch = (sc) => sc.className === cls.name && (want.includes(norm(sc.shortName)) || want.includes(norm(sc.name)));
		return (this._raw.subclass || []).find(sc => isMatch(sc) && (sc.classSource || "PHB") === cls.source && (!sub.source || sc.source === sub.source))
			|| (this._raw.subclass || []).find(sc => isMatch(sc) && (sc.classSource || "PHB") === cls.source)
			|| (this._raw.subclass || []).find(isMatch)
			|| null;
	}

	get _baseScores () {
		const out = {};
		for (const ab of R().ABILITIES) out[ab] = Number(this._character[ab]) || 10;
		return out;
	}

	/** {cls, entryIx, isNew, oldLevel, newLevel, subclass} for the chosen target class */
	get target () {
		const t = this._state.target;
		if (!t) return null;
		if (t.startsWith("existing:")) {
			const ix = Number(t.split(":")[1]);
			const entry = this._character.class[ix];
			const cls = this._resolveClass(entry);
			const existingSub = this._resolveSubclass(cls, entry.subclass);
			// Set/change subclass (editor): same level; the picked subclass is applied from scratch, replacing the old one
			if (this._mode === "subclass") {
				const picked = this._state.subclass ? R().matchSubclass(this._raw.subclass, this._state.subclass, cls) : null;
				return {cls, entryIx: ix, isNew: false, oldLevel: entry.level, newLevel: entry.level, subclass: picked, prevSubclass: existingSub, hadSubclass: false, isSubclassEdit: true};
			}
			const pickedSub = !existingSub && this._state.subclass ? R().matchSubclass(this._raw.subclass, this._state.subclass, cls) : null;
			return {cls, entryIx: ix, isNew: false, oldLevel: entry.level, newLevel: entry.level + 1, subclass: existingSub || pickedSub, hadSubclass: !!existingSub};
		}
		const cls = this._data.find("classes", t.replace(/^new:/, ""));
		const pickedSub = this._state.subclass ? R().matchSubclass(this._raw.subclass, this._state.subclass, cls) : null;
		return {cls, entryIx: -1, isNew: true, oldLevel: 0, newLevel: 1, subclass: pickedSub, hadSubclass: false};
	}

	get cls () { return this.target?.cls || null; }

	get subclass () { return this.target?.subclass || null; }

	get race () { return this._data.races.find(r => r.name === this._character.race?.name && r.source === this._character.race?.source) || null; }

	get background () { return this._data.backgrounds.find(b => b.name === this._character.background?.name) || null; }

	get _needsSubclass () {
		const t = this.target;
		// ">=": a sheet that reached its subclass level without one (imported, hand-made) can still pick it
		return !!t?.cls && !t.hadSubclass && t.newLevel >= R().getSubclassLevel(t.cls) && this._getSubclassOptions(t.cls).length > 0;
	}

	/** Class levels whose subclass features/choices this level-up adds: all of them up to now if the subclass is new. */
	get _subclassLevelSpan () {
		const t = this.target;
		if (!t?.subclass) return [];
		if (t.hadSubclass) return [t.newLevel];
		const from = Math.min(R().getSubclassLevel(t.cls), t.newLevel);
		return Array.from({length: t.newLevel - from + 1}, (_, i) => from + i);
	}

	_getSubclassOptions (cls) {
		const seen = new Set();
		const isOfficial = (src) => typeof SourceUtil === "undefined" || (!SourceUtil.isNonstandardSource(src) && !SourceUtil.isPrereleaseSource?.(src));
		return (this._raw.subclass || []).filter(sc => sc.className === cls.name && (sc.classSource || "PHB") === cls.source && isOfficial(sc.source) && !(this._isModern && sc.reprintedAs?.length))
			.filter(sc => { const k = `${sc.name}|${sc.source}`; if (seen.has(k)) return false; seen.add(k); return true; })
			.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
	}

	_gainedFeatures () {
		const t = this.target;
		if (!t?.cls) return {cls: [], sub: []};
		return {
			cls: t.isSubclassEdit ? [] : R().getClassFeaturesAtLevel(t.cls, t.newLevel).filter(f => !f.gainSubclassFeature || !t.subclass),
			sub: this._subclassLevelSpan.flatMap(l => R().getSubclassFeaturesAtLevel(t.subclass, l)),
		};
	}

	get _hasAsi () { return this._gainedFeatures().cls.some(R().isAsiFeature); }

	/** Ability scores after this level's ASI (or ASI-granting feat). */
	get scores () {
		const base = this._baseScores;
		const bonus = Object.fromEntries(R().ABILITIES.map(a => [a, 0]));
		if (this._hasAsi && this._state.asiMode === "asi") {
			this._state.asiPicks.forEach((ab, i) => { if (ab) bonus[ab] += this._asiSet().choices[0].weights[i] ?? 1; });
		}
		const feat = this._getAsiFeat();
		if (feat) {
			const set = R().getAbilityOptionSets(feat.ability)[0];
			const fb = R().resolveAbilityBonuses(set, this._state.asiFeatPicks);
			for (const ab of R().ABILITIES) bonus[ab] += fb[ab];
		}
		const featBonus = this._getFeatAbilityBonusMap();
		const out = {};
		for (const ab of R().ABILITIES) out[ab] = Math.min(20, base[ab] + bonus[ab] + featBonus[ab]);
		return out;
	}

	_asiSet () {
		return this._state.asiSplit === "11"
			? {fixed: {}, choices: [{from: R().ABILITIES, weights: [1, 1]}]}
			: {fixed: {}, choices: [{from: R().ABILITIES, weights: [2]}]};
	}

	_getAsiFeat () {
		if (!this._hasAsi || this._state.asiMode !== "feat" || !this._state.asiFeat) return null;
		return this._data.findFeat(this._state.asiFeat);
	}

	/* -------------------------------------------- choices at this level */

	_getFeatureChoices () {
		const t = this.target;
		if (!t?.cls) return [];
		const out = [];
		// (The subclass itself is picked on its own step; its grants for every level it covers are asked here)
		const grantLevels = (src) => src === t.cls ? (t.isSubclassEdit ? [] : [t.newLevel]) : this._subclassLevelSpan;
		for (const src of [t.cls, t.subclass].filter(Boolean)) {
			for (const lvl of grantLevels(src)) {
				const sfx = lvl === t.newLevel ? "" : `@${lvl}`;
				R().getOptionalFeatureGrants(src, lvl).forEach((g, i) => out.push({id: `optf:${src.name}:${i}${sfx}`, kind: "optionalfeature", label: g.name, count: g.count, featureType: g.featureType}));
				R().getFeatGrants(src, lvl).forEach((g, i) => out.push({id: `featp:${src.name}:${i}${sfx}`, kind: "feat", label: g.name, count: g.count, category: g.category}));
			}
		}
		const {cls, sub} = this._gainedFeatures();
		[...cls, ...sub].forEach(f => {
			R().findFeatureOptionBlocks(f)
				// Lists of optional features (e.g. Battle Master's maneuvers) are chosen via their own progression
				.filter(blk => !blk.options.every(o => o.optionalfeature || (this._data.optionalFeatures || []).some(of => of.name === o.name)))
				.forEach((blk, i) => out.push({id: `fopt:${f.name}:${i}`, kind: "featureOption", label: blk.label || f.name, count: blk.count, options: blk.options}));
		});
		const mastery = R().getWeaponMasteryCount(t.cls, t.newLevel) - R().getWeaponMasteryCount(t.cls, t.oldLevel);
		if (mastery > 0) out.push({id: "mastery", kind: "mastery", label: "Weapon Mastery", count: mastery});
		if ([...cls, ...sub].some(R().isExpertiseFeature)) out.push({id: "expertise", kind: "expertise", label: "Expertise", count: 2});
		if (t.isNew) {
			const mc = R().getMulticlassProficiencies(t.cls);
			if (mc.skills.length) out.push({id: "mcskills", kind: "mcskills", label: `${t.cls.name} multiclass skill`, count: mc.skills[0].count, from: mc.skills[0].from});
		}
		return out;
	}

	_getChosenFeats () {
		const out = [];
		for (const ch of this._getFeatureChoicesSafe()) {
			if (ch.kind === "feat") (this._state.featPicks[ch.id] || []).forEach(uid => { const f = this._data.findFeat(uid); if (f) out.push(f); });
		}
		const asiFeat = this._getAsiFeat();
		if (asiFeat) out.push(asiFeat);
		return out;
	}

	/* -------------------------------------------- spells */

	get spellCounts () {
		const t = this.target;
		if (!t?.cls) return {cantrips: 0, spells: 0, spellbook: 0};
		const now = R().getSpellCounts(t.cls, t.newLevel, this.scores, t.subclass);
		const before = t.oldLevel ? R().getSpellCounts(t.cls, t.oldLevel, this._baseScores, t.subclass) : {cantrips: 0, spells: 0, spellbook: 0};
		return {
			mode: now.mode,
			cantrips: Math.max(0, now.cantrips - before.cantrips),
			spells: Math.max(0, now.spells - before.spells),
			spellbook: Math.max(0, now.spellbook - before.spellbook),
			totalPrepared: now.spells,
		};
	}

	get _hasCantripChoices () {
		return !!(this.spellCounts.cantrips || this._canSwapCantrip || this._getExtraSpellGroups().some(g => this._isCantripFilter(g.filter)));
	}

	get _hasLeveledChoices () {
		const n = this.spellCounts;
		return !!(n.spells || n.spellbook || this._canSwapSpell || (this._useFullPreparedList && n.totalPrepared) || this._getExtraSpellGroups().some(g => !this._isCantripFilter(g.filter)));
	}

	/** 2014 known casters and 2024 "change on level" casters may replace one spell when they level up. */
	get _canSwapSpell () {
		const c = this.cls;
		if (!c || this.target?.isNew || this._mode === "subclass") return false;
		return (!!c.spellsKnownProgression || c.preparedSpellsChange === "level") && this._existingSpellRefs(sp => sp.level > 0).length > 0;
	}

	/** 2024: any caster may replace one cantrip when gaining a level. */
	get _canSwapCantrip () {
		const c = this.cls;
		return !!c && !this.target?.isNew && this._mode !== "subclass" && this._isModern && !!c.cantripProgression && this._existingSpellRefs(sp => sp.level === 0).length > 0;
	}

	/** Existing spell refs on the sheet, filtered by spell level (from the levels key). */
	_existingSpellRefs (fn) {
		const out = [];
		for (const [lvl, v] of Object.entries(this._character.spells?.levels || {})) {
			for (const ref of (v.spells || [])) if (fn({level: Number(lvl), ref})) out.push(ref);
		}
		return out;
	}

	_getExtraSpellGroups () {
		const t = this.target;
		const span = this._subclassLevelSpan;
		return this._collectChooseSpellGroups([
			...this._getChosenFeats().map(f => ({ent: f, label: f.name})),
			// Subclass "choose a spell" grants (Lore's Magical Secrets, 2024 Savant spells, Land's cantrip...) at class level
			...(t?.subclass && span.length ? [{ent: t.subclass, label: t.subclass.name, isSubclass: true, option: this._getSubclassOption(), level: t.newLevel, fromLevel: t.hadSubclass ? t.newLevel : 0}] : []),
		], totalLevel(this._character) + 1);
	}

	_existingSpellUids () {
		const out = new Set();
		for (const lvl of Object.values(this._character.spells?.levels || {})) {
			for (const s of (lvl.spells || [])) {
				const [name, src] = String(s).split("|");
				out.add(`${name}|${src || (this._isModern ? "XPHB" : "PHB")}`.toLowerCase());
			}
		}
		return out;
	}

	/* -------------------------------------------- steps */

	_steps () {
		if (this._mode === "spells") {
			const ctx = this._getSpellCtx();
			const hasCantrips = ctx && this._getCtxSpellCounts(ctx).cantrips > 0;
			return [...(hasCantrips ? [{id: "ed_cantrips", label: "Cantrips"}] : []), {id: "ed_spells", label: "Spells"}];
		}
		if (this._mode === "details") return [{id: "ed_details", label: "Sheet"}];
		if (this._mode === "subclass") {
			const groups = this.target?.subclass ? this._getExtraSpellGroups() : [];
			return [
				{id: "ed_subclass", label: "Subclass"},
				...(this.target?.subclass && (this._getFeatureChoicesSafe().length || this._getBenefitGroups().length) ? [{id: "lu_choices", label: "Choices"}] : []),
				...(groups.some(g => this._isCantripFilter(g.filter)) ? [{id: "lu_cantrips", label: "Cantrips"}] : []),
				...(groups.some(g => !this._isCantripFilter(g.filter)) ? [{id: "lu_spells", label: "Spells"}] : []),
				{id: "ed_subclass_review", label: "Review"},
			];
		}
		return LU_STEPS.filter(s => {
			if (s.id === "lu_subclass") return !!this.cls && (this._needsSubclass || this._needsSubclassOption);
			if (s.id === "lu_choices") return !this.cls || this._hasAsi || this._getFeatureChoicesSafe().length > 0 || this._getBenefitGroups().length > 0;
			if (s.id === "lu_cantrips") return !!this.cls && this._hasCantripChoices;
			if (s.id === "lu_spells") return !this.cls || this._hasLeveledChoices;
			return true;
		});
	}

	_stepLabel (s) { return s.id === "lu_subclass" && this.cls?.subclassTitle ? this.cls.subclassTitle : s.label; }

	_validate (stepId) {
		const st = this._state;
		const t = this.target;
		switch (stepId) {
			case "lu_class": {
				if (!t?.cls) return "Choose which class to advance";
				if (t.isNew) {
					const reqNew = R().meetsMulticlassRequirements(t.cls, this._baseScores);
					if (!reqNew.ok) return `Multiclassing into ${t.cls.name} requires ${reqNew.text}`;
				}
				return null;
			}
			case "lu_subclass":
				if (this._needsSubclass && !st.subclass) return `Choose your ${t.cls.subclassTitle || "subclass"}`;
				if (this._needsSubclassOption) return `Choose your ${this._getSubclassOptionLabel(t.subclass || this._getSpellCtx()?.subclass)}`;
				return null;
			case "lu_hp": return st.hpMethod === "roll" && st.hpRoll == null ? "Roll your hit die" : null;
			case "lu_new": return null;
			case "lu_choices": {
				if (this._hasAsi) {
					if (st.asiMode === "asi") {
						const need = this._asiSet().choices[0].weights.length;
						const picks = st.asiPicks.filter(Boolean);
						if (picks.length < need) return "Choose where your ability score increase goes";
						if (new Set(picks).size !== picks.length) return "Each +1 must go to a different ability";
					} else {
						if (!this._getAsiFeat()) return "Choose a feat";
						const err = R().validateAbilityPicks(R().getAbilityOptionSets(this._getAsiFeat().ability)[0], st.asiFeatPicks);
						if (err) return err;
					}
				}
				for (const ch of this._getFeatureChoicesSafe()) {
					if (ch.kind === "optionalfeature" && (st.optFeaturePicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "feat" && (st.featPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "featureOption" && (st.featureOptionPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "mastery" && st.masteries.length < ch.count) return `Weapon Mastery: choose ${ch.count}`;
					if (ch.kind === "expertise" && st.expertise.length < ch.count) return `Expertise: choose ${ch.count}`;
					if (ch.kind === "mcskills" && st.mcSkillPicks.length < ch.count) return `Choose ${ch.count} skill`;
				}
				return this._validateFeatBenefits();
			}
			case "lu_cantrips": {
				const n = this.spellCounts;
				const sp = st.spellPicks;
				if ((sp.cantrips || []).length < n.cantrips) return `Choose ${n.cantrips} new cantrip${n.cantrips === 1 ? "" : "s"}`;
				for (const g of this._getExtraSpellGroups()) if (this._isCantripFilter(g.filter) && (sp[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				if (st.cantripOut && !(sp.cantripIn || []).length) return "Choose the cantrip that replaces the one you're swapping out";
				return null;
			}
			case "lu_spells": {
				const n = this.spellCounts;
				const sp = st.spellPicks;
				if (n.spellbook && (sp.spellbook || []).length < n.spellbook) return `Add ${n.spellbook} spells to your spellbook`;
				if (this._useFullPreparedList) {
					const need = this._preparedNeed ?? n.totalPrepared;
					if ((st.preparedAll || []).length < need) return `Choose ${need} prepared spells`;
					if ((st.preparedAll || []).length > n.totalPrepared) return `You can prepare at most ${n.totalPrepared} spells`;
				} else if (!n.spellbook && (sp.spells || []).length < n.spells) return `Choose ${n.spells} new spell${n.spells === 1 ? "" : "s"}`;
				for (const g of this._getExtraSpellGroups()) if (!this._isCantripFilter(g.filter) && (sp[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				if (st.swapOut && !(sp.swapIn || []).length) return "Choose the spell that replaces the one you're swapping out";
				return null;
			}
			case "ed_subclass":
				if (!t?.cls) return "Choose which class";
				if (!st.subclass) return `Choose your ${t.cls.subclassTitle || "subclass"}`;
				if (t.subclass && R().getSpellOptionNames(t.subclass).length && !this._getSubclassOption()) return `Choose your ${this._getSubclassOptionLabel(t.subclass)}`;
				return null;
			case "ed_subclass_review":
				for (const s of this._steps()) if (s.id !== "ed_subclass_review" && this._validate(s.id)) return `${s.label}: ${this._validate(s.id)}`;
				return null;
			case "ed_cantrips":
			case "ed_spells":
			case "ed_details":
				return null;
			case "lu_review": {
				for (const s of this._steps()) if (s.id !== "lu_review" && this._validate(s.id)) return `${s.label}: ${this._validate(s.id)}`;
				return null;
			}
		}
		return null;
	}

	/* -------------------------------------------- summary */

	_renderSummary () {
		const el = this._elSummary;
		if (!el) return;
		el.innerHTML = "";
		const ch = (this._mode !== "levelup" && this._sheet) || this._character;
		if (this._mode !== "levelup") {
			// Spells / Sheet: the character as it is (no level-up deltas)
			const sc = this._sheet ? Object.fromEntries(R().ABILITIES.map(ab => [ab, Number(this._sheet[ab]) || 10])) : this._baseScores;
			el.appendChild(h("div", {class: "cb__sum-head"},
				h("div", {class: "cb__sum-avatar"}, ch.name.charAt(0).toUpperCase()),
				h("div", {},
					h("div", {class: "cb__sum-name"}, ch.name),
					h("div", {class: "cb__sum-sub"}, `Level ${totalLevel(ch)} ${(ch.class || []).map(c => `${c.name}${c.subclass?.name ? ` (${c.subclass.shortName || c.subclass.name}${c.subclass.subSubclass ? `, ${c.subclass.subSubclass}` : ""})` : ""}`).join(" / ")}`),
				),
			));
			el.appendChild(h("div", {class: "cb__sum-vitals"}, this._vital("HP", ch.hp?.max ?? "?"), this._vital("AC", ch.ac?.[0]?.ac ?? "?"), this._vital("Prof.", ch.proficiencyBonus || `+${R().profBonus(totalLevel(ch))}`)));
			el.appendChild(h("div", {class: "cb__sum-abilities"}, R().ABILITIES.map(ab => h("div", {class: "cb__sum-ab"}, h("div", {class: "cb__sum-ab-label"}, ab.toUpperCase()), h("div", {class: "cb__sum-ab-mod"}, R().fmtMod(R().mod(sc[ab]))), h("div", {class: "cb__sum-ab-score"}, sc[ab])))));
			if (ch.spells?.dc) {
				el.appendChild(h("div", {class: "cb__sum-section"}, "Spellcasting"));
				el.appendChild(h("div", {class: "cb__sum-text"}, `Save DC ${ch.spells.dc} • Attack ${R().fmtMod(ch.spells.attackBonus || 0)}`));
			}
			return;
		}
		const lvlNow = totalLevel(ch);
		const sc = this.scores;
		const gain = this._hpGain();
		el.appendChild(h("div", {class: "cb__sum-head"},
			h("div", {class: "cb__sum-avatar"}, ch.name.charAt(0).toUpperCase()),
			h("div", {},
				h("div", {class: "cb__sum-name"}, ch.name),
				h("div", {class: "cb__sum-sub"}, `Level ${lvlNow} → ${lvlNow + 1}`),
				h("div", {class: "cb__sum-sub"}, (ch.class || []).map(c => `${c.name} ${c.level}`).join(" / ")),
			),
		));
		el.appendChild(h("div", {class: "cb__sum-vitals"},
			this._vital("HP", `${ch.hp?.max ?? "?"}${gain != null ? ` → ${(ch.hp?.max || 0) + gain}` : ""}`, gain != null ? `+${gain}` : ""),
			this._vital("Prof.", `+${R().profBonus(lvlNow + 1)}`, R().profBonus(lvlNow + 1) > R().profBonus(lvlNow) ? "Increased!" : ""),
		));
		el.appendChild(h("div", {class: "cb__sum-abilities"},
			R().ABILITIES.map(ab => {
				const changed = sc[ab] !== this._baseScores[ab];
				return h("div", {class: `cb__sum-ab ${changed ? "cb__sum-ab--save" : ""}`},
					h("div", {class: "cb__sum-ab-label"}, ab.toUpperCase()),
					h("div", {class: "cb__sum-ab-mod"}, R().fmtMod(R().mod(sc[ab]))),
					h("div", {class: "cb__sum-ab-score"}, changed ? `${this._baseScores[ab]} → ${sc[ab]}` : sc[ab]),
				);
			}),
		));
		const {cls, sub} = this._gainedFeatures();
		if (cls.length || sub.length) {
			el.appendChild(h("div", {class: "cb__sum-section"}, "New this level"));
			el.appendChild(h("div", {class: "cb__chips"}, [...cls, ...sub].map(f => h("span", {class: "cb__chip"}, f.name))));
		}
	}

	_hpGain () {
		const t = this.target;
		if (!t?.cls) return null;
		const bonus = this._hpBonusThisLevel(t);
		const conMod = R().mod(this.scores.con);
		// Raising Constitution also raises HP for every previous level
		const retroCon = (R().mod(this.scores.con) - R().mod(this._baseScores.con)) * totalLevel(this._character);
		const faces = R().getHitDieFaces(t.cls);
		const die = this._state.hpMethod === "roll" ? this._state.hpRoll : Math.floor(faces / 2) + 1;
		if (die == null) return null;
		return Math.max(1, die + conMod) + bonus + retroCon;
	}

	/**
	 * Extra HP from per-level bonuses for this level-up. Bonuses gained just now also apply to earlier levels:
	 * Tough taken now gives +2 per character level; Draconic Resilience gained now gives +1 per Sorcerer level.
	 */
	_hpBonusThisLevel (t) {
		const isNamed = (re) => (f) => re.test(f?.name || "");
		const newTotal = totalLevel(this._character) + 1;
		let bonus = 0;
		if ((this.race?.entries || []).some(isNamed(/^dwarven toughness$/i))) bonus += 1;
		const isTough = isNamed(/^tough$/i);
		if ((this._character.feats || []).some(isTough)) bonus += 2;
		else if (this._getChosenFeats().some(isTough)) bonus += 2 * newTotal;
		if (t.subclass) {
			const isResilience = isNamed(/^draconic resilience$/i);
			if (this._gainedFeatures().sub.some(isResilience)) bonus += t.newLevel;
			else if (t.hadSubclass && JSON.stringify(this._character.entries || []).match(/"name":"Draconic Resilience"/i)) bonus += 1;
		}
		return bonus;
	}

	/* -------------------------------------------- step: class */

	_renderStep_lu_class (main) {
		const st = this._state;
		const ch = this._character;
		main.appendChild(h("p", {class: "cb__lead"}, `Advance one of your classes, or multiclass into a new one. You're level ${totalLevel(ch)}; this will make you level ${totalLevel(ch) + 1}.`));

		main.appendChild(h("h3", {class: "cb__subhead"}, "Your classes"));
		const grid = h("div", {class: "cb__cards cb__cards--wide"});
		main.appendChild(grid);
		(ch.class || []).forEach((entry, ix) => {
			const cls = this._resolveClass(entry);
			const next = entry.level + 1;
			const feats = cls ? R().getClassFeaturesAtLevel(cls, next).map(f => f.name) : [];
			const id = `existing:${ix}`;
			grid.appendChild(h("button", {class: `cb__card ${st.target === id ? "cb__card--selected" : ""}`, disabled: next > 20, onClick: () => { if (st.target !== id) this._set({target: id, ...this._getTargetResetPatch()}); }},
				h("div", {class: "cb__card-top"}, h("span", {class: "cb__card-title"}, `${entry.name} ${entry.level} → ${next}`), h("span", {class: "cb__card-src"}, srcAbv(entry.source))),
				entry.subclass?.name ? h("div", {class: "cb__card-sub"}, entry.subclass.name) : null,
				h("div", {class: "cb__card-tags"}, (feats.length ? feats : ["No new class features"]).slice(0, 5).map(f => h("span", {class: "cb__tag"}, f))),
				st.target === id ? h("span", {class: "cb__card-check"}, "✓") : null,
			));
		});

		main.appendChild(h("h3", {class: "cb__subhead"}, "Multiclass"));
		main.appendChild(h("p", {class: "cb__muted"}, "Multiclassing requires meeting the ability score prerequisites of your new class (and your current ones)."));
		const curReqOk = (ch.class || []).every(e => { const c = this._resolveClass(e); return !c || R().meetsMulticlassRequirements(c, this._baseScores).ok; });
		const taken = new Set((ch.class || []).map(c => c.name));
		this._renderPicker(main, {
			items: this._data.classes.filter(c => !taken.has(c.name)),
			scopeKey: "class",
			selected: st.target?.startsWith("new:") ? [st.target.slice(4)] : [],
			card: (c) => {
				const req = R().meetsMulticlassRequirements(c, this._baseScores);
				return {
					subtitle: `Hit die d${R().getHitDieFaces(c)}`,
					tags: [req.text ? `Requires ${req.text}` : null, ...R().getClassFeaturesAtLevel(c, 1).map(f => f.name).slice(0, 2)],
					disabledReason: !req.ok ? `Requires ${req.text}` : (!curReqOk ? "Your current class prerequisites aren't met" : null),
				};
			},
			detail: (c) => this._renderClassDetail(c),
			onChange: ([uid]) => this._set({target: `new:${uid}`, ...this._getTargetResetPatch()}),
		});
	}

	/* -------------------------------------------- step: subclass */

	_renderStep_lu_subclass (main) {
		const st = this._state;
		const t = this.target;
		const title = t.cls.subclassTitle || "subclass";
		if (this._needsSubclass) {
			const subLvl = R().getSubclassLevel(t.cls);
			main.appendChild(h("p", {class: "cb__lead"}, t.newLevel === subLvl
				? `At level ${subLvl}, ${t.cls.name}s choose their ${title.toLowerCase()}. Click a card to read everything it gives you.`
				: `${t.cls.name}s choose their ${title.toLowerCase()} at level ${subLvl} — this character hasn't yet, so choose it now. You'll get its features for levels ${subLvl}–${t.newLevel}.`));
			this._renderPicker(main, {
				items: this._getSubclassOptions(t.cls),
				scopeKey: "subclass",
				memoKey: "lu_subclass:pick",
				selected: st.subclass ? [st.subclass] : [],
				searchPlaceholder: `Search ${title.toLowerCase()}s…`,
				card: (sc) => ({subtitle: this._getSubclassCardSubtitle(sc, subLvl)}),
				detail: (sc) => this._renderSubclassDetail(sc),
				onChange: ([uid]) => this._set({subclass: uid, subSubclass: null, optFeaturePicks: {}, featPicks: {}, featureOptionPicks: {}, featGrantPicks: {}, expertise: [], spellPicks: {cantrips: [], spells: [], spellbook: []}, _spellsInit: false}),
			});
		} else {
			main.appendChild(h("p", {class: "cb__lead"}, `Your ${title.toLowerCase()} needs one more choice.`));
		}
		const sub = t.subclass;
		if (sub) this._renderSubclassOptionPicker(main, sub);
	}

	/* -------------------------------------------- set / change subclass (editor) */

	/** Class entries old enough to have a subclass (or to be given one). */
	_getSubclassEditEntries () {
		return (this._character.class || []).map((e, ix) => ({e, ix, cls: this._resolveClass(e)}))
			.filter(({e, cls}) => cls && e.level >= R().getSubclassLevel(cls) && this._getSubclassOptions(cls).length);
	}

	_renderStep_ed_subclass (main) {
		const st = this._state;
		const entries = this._getSubclassEditEntries();
		if (!entries.length) {
			const first = (this._character.class || [])[0];
			const cls = first && this._resolveClass(first);
			main.appendChild(h("p", {class: "cb__lead"}, cls ? `${cls.name}s choose their ${(cls.subclassTitle || "subclass").toLowerCase()} at level ${R().getSubclassLevel(cls)} — level up to get it.` : "This character has no class yet."));
			return;
		}
		if (entries.length > 1) {
			main.appendChild(h("div", {class: "cb__field-label"}, "Which class?"));
			main.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"}, entries.map(({e, ix}) => h("button", {
				class: `cb__seg ${st.target === `existing:${ix}` ? "cb__seg--active" : ""}`,
				type: "button",
				onClick: () => { if (st.target !== `existing:${ix}`) this._set({target: `existing:${ix}`, ...this._getTargetResetPatch()}); },
			}, `${e.name} ${e.level}${e.subclass?.name ? ` (${e.subclass.shortName || e.subclass.name})` : ""}`))));
		} else if (!st.target) {
			st.target = `existing:${entries[0].ix}`;
		}
		const t = this.target;
		if (!t?.cls) return;
		const entry = this._character.class[t.entryIx];
		const title = t.cls.subclassTitle || "subclass";
		main.appendChild(h("p", {class: "cb__lead"}, t.prevSubclass
			? `Currently: ${t.prevSubclass.name}${entry.subclass?.subSubclass ? ` (${entry.subclass.subSubclass})` : ""}. Choosing a ${title.toLowerCase()} here replaces it: its features, spells and resources are swapped for the new one's (levels ${R().getSubclassLevel(t.cls)}–${entry.level}).`
			: `This ${t.cls.name} hasn't chosen a ${title.toLowerCase()} yet. Choose one to add its features for levels ${R().getSubclassLevel(t.cls)}–${entry.level}.`));
		this._renderPicker(main, {
			items: this._getSubclassOptions(t.cls),
			scopeKey: "subclass",
			memoKey: "ed_subclass:pick",
			selected: st.subclass ? [st.subclass] : [],
			searchPlaceholder: `Search ${title.toLowerCase()}s…`,
			card: (sc) => ({subtitle: this._getSubclassCardSubtitle(sc, R().getSubclassLevel(t.cls)), tags: [t.prevSubclass && uidOf(sc) === uidOf(t.prevSubclass) ? "Current" : null]}),
			detail: (sc) => this._renderSubclassDetail(sc),
			onChange: ([uid]) => this._set({subclass: uid, subSubclass: null, optFeaturePicks: {}, featPicks: {}, featureOptionPicks: {}, featGrantPicks: {}, expertise: [], spellPicks: {cantrips: [], spells: [], spellbook: []}}),
		});
		if (t.subclass) this._renderSubclassOptionPicker(main, t.subclass);
	}

	/** What changing the subclass does to the sheet (shown on Review, applied on save). */
	_getSubclassEditDiff () {
		const t = this.target;
		const entry = this._character.class[t.entryIx];
		const lvl = entry.level;
		const old = t.prevSubclass;
		const oldOpt = old ? (entry.subclass?.subSubclass || this._inferSubclassOption() || null) : null;
		const sub = t.subclass;
		const opt = this._getSubclassOption();
		const levels = Array.from({length: lvl}, (_, i) => i + 1);
		const nm = (r) => String(r).split("|")[0].split("#")[0].toLowerCase();
		const oldFeatures = old ? R().getSubclassFeaturesThrough(old, 1, lvl) : [];
		const newFeatures = this._gainedFeatures().sub;
		const newSpells = sub ? [...new Set(levels.flatMap(l => R().getFixedAdditionalSpells(sub, l, opt)))] : [];
		const newNames = new Set(newSpells.map(nm));
		const oldSpells = old ? [...new Set(levels.flatMap(l => R().getFixedAdditionalSpells(old, l, oldOpt)))] : [];
		// Spells picked from the old subclass's expanded list (e.g. a Genie's extra spells) aren't allowed any more
		const newExpanded = new Set(sub ? R().getExpandedSpells(sub, {classLevel: lvl, optionName: opt}).map(nm) : []);
		const have = new Set(this._existingSpellRefs(() => true).map(nm));
		const oldExpanded = old ? R().getExpandedSpells(old, {classLevel: lvl, optionName: oldOpt}).map(nm).filter(n => have.has(n) && !newExpanded.has(n) && !newNames.has(n)) : [];
		const G = globalThis.CharacterBuilderFeatureGrants;
		const scan = (fs) => {
			const out = {armor: [], weapons: [], skills: [], tools: [], languages: []};
			for (const f of fs) {
				const g = G?.scanFeatureGrants?.(f);
				if (!g) continue;
				out.armor.push(...g.armor); out.weapons.push(...g.weapons); out.skills.push(...g.skills.map(x => x.replace(/_/g, " "))); out.tools.push(...g.tools.map(R().titleCase)); out.languages.push(...g.languages.map(R().titleCase));
			}
			return out;
		};
		const oldGrants = scan(oldFeatures);
		const newGrants = scan(newFeatures);
		const isDr = (f) => /^draconic resilience$/i.test(f?.name || "");
		// Old feature names (incl. sub-features stored separately), except ones the class or new subclass also has
		const keepNames = new Set([...R().getFeatureNameTree(R().getClassFeaturesThroughLevel?.(t.cls, lvl) || Array.from({length: lvl}, (_, i) => R().getClassFeaturesAtLevel(t.cls, i + 1)).flat()), ...R().getFeatureNameTree(newFeatures)]);
		const removeFeatures = [...R().getFeatureNameTree(oldFeatures)].filter(n => !keepNames.has(n));
		return {
			lvl,
			old,
			oldOpt,
			sub,
			opt,
			removeFeatures,
			addFeatures: newFeatures,
			addFeatureNames: [...R().getFeatureNameTree(newFeatures)],
			removeSpells: [...oldSpells.filter(r => !newNames.has(nm(r))), ...oldExpanded],
			lostChosenSpells: oldExpanded,
			addSpells: newSpells,
			removeProfs: [...oldGrants.armor, ...oldGrants.weapons].filter(x => ![...newGrants.armor, ...newGrants.weapons].includes(x)),
			keptProfs: [...oldGrants.skills, ...oldGrants.tools, ...oldGrants.languages].filter(x => ![...newGrants.skills, ...newGrants.tools, ...newGrants.languages].includes(x)),
			hpDelta: ((newFeatures.some(isDr) ? 1 : 0) - (oldFeatures.some(isDr) ? 1 : 0)) * lvl,
			isCasterChange: !!R().getCasterInfo(null, sub) !== !!R().getCasterInfo(null, old),
		};
	}

	_isFeatureOnSheet (name) {
		const sec = (this._character.entries || []).find(e => e?.type === "section" && /features/i.test(e.name || ""));
		return (sec?.entries || []).some(e => e?.name === name);
	}

	_renderStep_ed_subclass_review (main) {
		const t = this.target;
		if (!t?.subclass) { main.appendChild(h("p", {}, "Choose a subclass first.")); return; }
		const d = this._getSubclassEditDiff();
		const list = (title, items, cls = "") => items.length ? h("div", {class: `cb__review-block ${cls}`}, h("div", {class: "cb__field-label"}, title), h("ul", {}, items.map(x => h("li", {html: x})))) : null;
		main.appendChild(h("p", {class: "cb__lead"}, `${t.cls.name} ${d.lvl}: ${d.old ? `${d.old.name}${d.oldOpt ? ` (${d.oldOpt})` : ""} → ` : ""}${d.sub.name}${d.opt ? ` (${d.opt})` : ""}`));
		const spell = (r) => renderTags(`{@spell ${String(r).split("#")[0]}}`);
		[
			list("Features removed", d.removeFeatures.filter(n => this._isFeatureOnSheet(n))),
			list("Features added", d.addFeatureNames),
			list("Spells removed", d.removeSpells.map(spell)),
			list("Spells added (always prepared/known)", d.addSpells.map(spell)),
			list("Chosen subclass features", [...this._getChosenOptionalFeatures(), ...this._getChosenFeatureOptionEnts(), ...this._getChosenFeats()].map(f => f.name)),
			list("Proficiencies removed", d.removeProfs),
			d.hpDelta ? list("Hit points", [`${d.hpDelta > 0 ? "+" : "−"}${Math.abs(d.hpDelta)} max HP (Draconic Resilience)`]) : null,
		].filter(Boolean).forEach(el => main.appendChild(el));
		const notes = [
			d.lostChosenSpells.length ? `You had chosen ${d.lostChosenSpells.length} spell(s) from the old subclass's list; they're removed — pick replacements in Spells afterwards.` : null,
			d.keptProfs.length ? `Kept (in case they came from elsewhere): ${d.keptProfs.join(", ")} — remove them on Edit sheet if they were only from the old subclass.` : null,
			d.isCasterChange ? "This changes whether the class casts spells — check your spells and slots in Spells afterwards." : null,
		].filter(Boolean);
		if (notes.length) main.appendChild(h("div", {class: "cb__notice"}, h("ul", {}, notes.map(n => h("li", {}, n)))));
	}

	async _pBuildSubclassEdit () {
		const t = this.target;
		const d = this._getSubclassEditDiff();
		const ch = MiscUtil.copyFast(this._character);
		const entry = ch.class[t.entryIx];
		const nm = (r) => String(r).split("|")[0].split("#")[0].toLowerCase();
		entry.subclass = {name: d.sub.name, shortName: d.sub.shortName || d.sub.name, source: d.sub.source, ...(d.opt ? {subSubclass: d.opt} : {})};

		// Features: old subclass out, new subclass (and the choices it needed) in
		let section = (ch.entries || []).find(e => e?.type === "section" && /features/i.test(e.name || ""));
		if (!section) {
			section = {type: "section", name: "Features & Traits", entries: []};
			ch.entries = [section, ...(ch.entries || [])];
		}
		const removeNames = new Set(d.removeFeatures);
		section.entries = (section.entries || []).filter(e => !removeNames.has(e?.name));
		const addFeature = (f, suffix = "") => {
			const name = `${f.name}${suffix}`;
			if (!section.entries.some(e => e?.name === name)) section.entries.push({type: "entries", name, entries: MiscUtil.copyFast(f.entries || [])});
		};
		d.addFeatures.forEach(f => addFeature(f));
		this._getChosenOptionalFeatures().forEach(of => addFeature(of));
		this._getChosenFeatureOptionEnts().forEach(f => addFeature(f));
		const feats = this._getChosenFeats();
		feats.forEach(f => addFeature(f, " (Feat)"));
		if (feats.length) ch.feats = [...(ch.feats || []), ...feats.map(f => ({name: f.name, source: f.source}))];

		// Proficiencies
		const grants = this._getResolvedGrants();
		if (d.removeProfs.length) ch.bonusProficiencies = (ch.bonusProficiencies || []).filter(x => !d.removeProfs.includes(x));
		ch.skillProficiencies = [...new Set([...(ch.skillProficiencies || []), ...grants.skills])];
		ch.expertise = [...new Set([...(ch.expertise || []), ...this._state.expertise, ...grants.expertise])];
		if (grants.languages.length) ch.languages = [...new Set([...(ch.languages || []), ...grants.languages])];
		if (grants.tools.length) ch.toolProficiencies = [...new Set([...(ch.toolProficiencies || []), ...grants.tools])];
		if (grants.armor.length || grants.weapons.length) ch.bonusProficiencies = [...new Set([...(ch.bonusProficiencies || []), ...grants.armor, ...grants.weapons])];
		if (grants.resist.length) ch.resist = [...new Set([...(ch.resist || []), ...grants.resist])];
		if (grants.senses.length) ch.senses = [...new Set([...(ch.senses || []), ...grants.senses])];

		// HP (Draconic Resilience: +1 per Sorcerer level)
		if (d.hpDelta && ch.hp) {
			ch.hp.max = Math.max(1, (Number(ch.hp.max) || 0) + d.hpDelta);
			ch.hp.current = Math.min(ch.hp.max, Math.max(0, (Number(ch.hp.current ?? ch.hp.max) || 0) + d.hpDelta));
		}

		// Spells: old subclass spells out, new ones (and chosen subclass spells) in; slots for the new caster setup
		const spellsAll = await this._data.pGetSpells();
		const byUid = (uids) => (uids || []).map(u => spellsAll.find(sp => uidOf(sp) === u)).filter(Boolean);
		const addSpells = [...await this._pResolveSpellRefs(d.addSpells), ...this._getExtraSpellGroups().flatMap(g => byUid(this._state.spellPicks[g.id]))];
		const entries = (ch.class || []).map(c => { const cEnt = this._resolveClass(c); return {cls: cEnt, subclass: this._resolveSubclass(cEnt, c.subclass), level: c.level}; });
		const isCaster = entries.some(e => R().getCasterInfo(e.cls, e.subclass));
		if (ch.spells || addSpells.length || isCaster) {
			ch.spells ||= {levels: {}};
			ch.spells.levels ||= {};
			const removeSpells = new Set(d.removeSpells.map(nm));
			for (const lv of Object.values(ch.spells.levels)) lv.spells = (lv.spells || []).filter(r => !removeSpells.has(nm(r)));
			if (Array.isArray(ch.spells.prepared)) ch.spells.prepared = ch.spells.prepared.filter(r => !removeSpells.has(nm(r)));
			for (const sp of addSpells) {
				const lv = (ch.spells.levels[String(sp.level)] ||= {spells: []});
				lv.spells ||= [];
				const ref = `${sp.name}|${sp.source}`;
				if (!lv.spells.some(r => nm(r) === sp.name.toLowerCase())) lv.spells.push(ref);
			}
			const caster = entries.map(e => R().getCasterInfo(e.cls, e.subclass)).find(Boolean);
			if (caster) {
				ch.spells.spellcastingAbility ||= caster.ability;
				ch.spells.casterProgression = caster.progression;
				const prof = R().profBonus(totalLevel(ch));
				const ab = ch.spells.spellcastingAbility;
				ch.spells.dc = 8 + prof + R().mod(Number(ch[ab]) || 10);
				ch.spells.attackBonus = prof + R().mod(Number(ch[ab]) || 10);
			}
			const {slots, pact} = R().getCharacterSpellSlots(entries, this._ruleset);
			for (let i = 1; i <= 9; i++) {
				const k = String(i);
				const n = slots[i - 1] || 0;
				if (n || ch.spells.levels[k]) {
					const lv = (ch.spells.levels[k] ||= {spells: []});
					const prevMax = Number(lv.maxSlots) || 0;
					lv.maxSlots = n;
					lv.slotsRemaining = Math.max(0, Math.min(n, Number(lv.slotsRemaining ?? prevMax) + (n - prevMax)));
				}
			}
			if (pact) {
				const lv = (ch.spells.levels[String(pact.level)] ||= {spells: []});
				lv.maxSlots = (slots[pact.level - 1] || 0) + pact.count;
				lv.slotsRemaining = Math.min(lv.slotsRemaining ?? lv.maxSlots, lv.maxSlots);
			}
		}

		// Class resources: drop the old subclass's (Superiority Dice, …), add/refresh the new one's
		const scores = Object.fromEntries(R().ABILITIES.map(ab => [ab, Number(ch[ab]) || 10]));
		const oldClassArr = MiscUtil.copyFast(this._character.class || []);
		const newRes = R().getClassResources(ch.class, {scores, isModern: this._isModern});
		const newKeys = new Set(newRes.map(r => r.key));
		const oldOnly = new Set(R().getClassResources(oldClassArr, {scores, isModern: this._isModern}).map(r => r.key).filter(k => !newKeys.has(k)));
		ch.customTrackers = R().mergeClassResources((ch.customTrackers || []).filter(tr => !oldOnly.has(tr.auto)), newRes, ch.dismissedTrackers);
		if (!ch.customTrackers.length) delete ch.customTrackers;
		return ch;
	}

	/* -------------------------------------------- step: hit points */

	_renderStep_lu_hp (main) {
		const st = this._state;
		const t = this.target;
		const faces = R().getHitDieFaces(t.cls);
		const avg = Math.floor(faces / 2) + 1;
		const conMod = R().mod(this.scores.con);
		main.appendChild(h("p", {class: "cb__lead"}, `Each ${t.cls.name} level gives you a d${faces} hit die. Take the reliable average, or roll for it.`));
		main.appendChild(h("div", {class: "cb__segmented"},
			h("button", {class: `cb__seg ${st.hpMethod === "average" ? "cb__seg--active" : ""}`, onClick: () => this._set({hpMethod: "average"})},
				h("div", {class: "cb__seg-label"}, `Take the average: ${avg}`), h("div", {class: "cb__seg-sub"}, "Recommended — no risk")),
			h("button", {class: `cb__seg ${st.hpMethod === "roll" ? "cb__seg--active" : ""}`, onClick: () => this._set({hpMethod: "roll"})},
				h("div", {class: "cb__seg-label"}, `Roll a d${faces}`), h("div", {class: "cb__seg-sub"}, `Anywhere from 1 to ${faces}`)),
		));
		if (st.hpMethod === "roll") {
			main.appendChild(h("div", {class: "cb__roll-row"},
				h("button", {class: "ve-btn ve-btn-primary", disabled: st.hpRoll != null, onClick: () => this._set({hpRoll: 1 + Math.floor(Math.random() * faces)})}, st.hpRoll == null ? `Roll d${faces}` : "Rolled"),
				st.hpRoll != null ? h("span", {class: "cb__die"}, st.hpRoll) : null,
				st.hpRoll != null ? h("span", {class: "cb__muted"}, "Rolls are final — no rerolls!") : null,
			));
		}
		const gain = this._hpGain();
		if (gain != null) {
			main.appendChild(h("div", {class: "cb__notice cb__notice--ok"},
				`You gain ${gain} hit points (${st.hpMethod === "roll" ? st.hpRoll : avg} ${conMod >= 0 ? "+" : "−"} ${Math.abs(conMod)} Con${gain - Math.max(1, (st.hpMethod === "roll" ? st.hpRoll : avg) + conMod) ? `, + ${gain - Math.max(1, (st.hpMethod === "roll" ? st.hpRoll : avg) + conMod)} from traits/Constitution increase` : ""}). Max HP ${this._character.hp?.max || 0} → ${(this._character.hp?.max || 0) + gain}.`));
		}
	}

	/* -------------------------------------------- step: what's new */

	_renderStep_lu_new (main) {
		const t = this.target;
		const {cls, sub} = this._gainedFeatures();
		const newTotal = totalLevel(this._character) + 1;
		main.appendChild(h("p", {class: "cb__lead"}, `Here's everything you gain as a level ${t.newLevel} ${t.cls.name}.`));
		const highlights = [];
		if (R().profBonus(newTotal) > R().profBonus(newTotal - 1)) highlights.push(`Proficiency bonus increases to +${R().profBonus(newTotal)} (attacks, skills, saves and spell DC all improve)`);
		const caster = R().getCasterInfo(t.cls, t.subclass);
		if (caster) {
			const maxNow = R().getMaxSpellLevel(t.cls, t.newLevel, t.subclass);
			const maxBefore = t.oldLevel ? R().getMaxSpellLevel(t.cls, t.oldLevel, t.subclass) : 0;
			if (maxNow > maxBefore) highlights.push(`You can now cast level ${maxNow} spells`);
		}
		if (t.isNew) {
			const mc = R().getMulticlassProficiencies(t.cls);
			const profs = [...mc.armor.map(a => `${a} armor`), ...mc.weapons, ...mc.tools];
			if (profs.length) highlights.push(`Multiclass proficiencies: ${profs.join(", ")}`);
		}
		if (highlights.length) main.appendChild(h("ul", {class: "cb__highlights"}, highlights.map(x => h("li", {}, x))));
		if (!cls.length && !sub.length) main.appendChild(h("p", {class: "cb__muted"}, "No new features at this level — but your hit points and other numbers still grow."));
		for (const f of [...cls, ...sub]) main.appendChild(renderEntriesBlock(f.name, f.entries));
	}

	/* -------------------------------------------- step: choices */

	_renderStep_lu_choices (main) {
		const st = this._state;
		const t = this.target;
		main.appendChild(h("p", {class: "cb__lead"}, "Decisions for this level. Click any card to read exactly what it does."));

		if (this._hasAsi) {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, "Ability Score Improvement"));
			sec.appendChild(h("div", {class: "cb__segmented"},
				h("button", {class: `cb__seg ${st.asiMode === "asi" ? "cb__seg--active" : ""}`, onClick: () => this._set({asiMode: "asi", asiFeat: null, asiFeatPicks: []})}, h("div", {class: "cb__seg-label"}, "Increase abilities"), h("div", {class: "cb__seg-sub"}, "+2 to one, or +1 to two (max 20)")),
				h("button", {class: `cb__seg ${st.asiMode === "feat" ? "cb__seg--active" : ""}`, onClick: () => this._set({asiMode: "feat", asiPicks: []})}, h("div", {class: "cb__seg-label"}, "Take a feat"), h("div", {class: "cb__seg-sub"}, "A special ability instead")),
			));
			if (st.asiMode === "asi") {
				sec.appendChild(h("div", {class: "cb__segmented cb__segmented--sm"},
					[["2", "+2 to one ability"], ["11", "+1 to two abilities"]].map(([id, label]) => h("button", {class: `cb__seg ${(st.asiSplit || "2") === id ? "cb__seg--active" : ""}`, onClick: () => this._set({asiSplit: id, asiPicks: []})}, label))));
				const set = this._asiSet();
				set.choices[0].weights.forEach((w, i) => {
					sec.appendChild(h("label", {class: "cb__bonus-slot"}, h("span", {class: "cb__bonus-amt"}, `+${w}`),
						h("select", {class: "form-control", onChange: (e) => { const next = [...st.asiPicks]; next[i] = e.target.value || null; this._set({asiPicks: next}); }},
							h("option", {value: ""}, "Choose…"),
							R().ABILITIES.map(ab => h("option", {value: ab, selected: st.asiPicks[i] === ab, disabled: (this._baseScores[ab] + w > 20) || (st.asiPicks.includes(ab) && st.asiPicks[i] !== ab)},
								`${R().ABILITY_NAMES[ab]} (${this._baseScores[ab]} → ${Math.min(20, this._baseScores[ab] + w)}${R().mod(this._baseScores[ab] + w) > R().mod(this._baseScores[ab]) ? `, modifier ${R().fmtMod(R().mod(this._baseScores[ab] + w))}` : ""})`)))));
				});
			} else {
				const ctx = {level: totalLevel(this._character) + 1, scores: this._baseScores, isSpellcaster: !!this._character.spells, armorProfs: []};
				const items = this._isModern ? this._data.getFeatsByCategory(["G"]) : this._data.feats.filter(f => !["EB", "FS", "O"].includes(String(f.category).toUpperCase()));
				const owned = new Set((this._character.feats || []).map(f => `${f.name}|${f.source}`.toLowerCase()));
				this._renderPicker(sec, {
					items,
					scopeKey: "feat",
					selected: st.asiFeat ? [st.asiFeat] : [],
					searchPlaceholder: "Search feats…",
					card: (f) => {
						const pre = R().checkFeatPrerequisites(f, ctx);
						const isOwned = owned.has(uidOf(f)) && !f.repeatable;
						return {subtitle: f.ability ? "Includes an ability increase" : "", disabledReason: isOwned ? "You already have this feat" : (pre.ok ? null : `Requires ${pre.text}`)};
					},
					detail: (f) => renderStatsBlock(RenderFeats.getRenderedFeat(f)),
					onChange: ([uid]) => this._set({asiFeat: uid, asiFeatPicks: []}),
				});
				const feat = this._getAsiFeat();
				const set = feat ? R().getAbilityOptionSets(feat.ability)[0] : null;
				if (set) {
					sec.appendChild(h("div", {class: "cb__ms-label"}, `${feat.name} ability increase`));
					this._renderBonusPicker(sec, set, st.asiFeatPicks, (picks) => this._set({asiFeatPicks: picks}));
				}
			}
		}

		for (const ch of this._getFeatureChoicesSafe()) {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			sec.appendChild(h("h3", {class: "cb__subhead"}, ch.label));
			if (ch.kind === "optionalfeature") {
				const owned = new Set((this._character.entries?.[0]?.entries || []).map(e => e?.name));
				this._renderPicker(sec, {
					items: this._data.getOptionalFeaturesByType(ch.featureType),
					scopeKey: "optfeature",
					max: ch.count,
					selected: st.optFeaturePicks[ch.id] || [],
					card: (of) => {
						const lvlReq = of.prerequisite?.[0]?.level;
						const need = typeof lvlReq === "object" ? lvlReq.level : lvlReq;
						return {subtitle: (of.featureType || []).join(", "), disabledReason: owned.has(of.name) ? "You already have this" : (need && need > t.newLevel ? `Requires level ${need}` : null)};
					},
					detail: (of) => renderStatsBlock(RenderOptionalFeatures.getRenderedOptionalFeature(of)),
					onChange: (uids) => this._set({optFeaturePicks: {...st.optFeaturePicks, [ch.id]: uids}}),
				});
			} else if (ch.kind === "feat") {
				const items = ch.category ? this._data.getFeatsByCategory(ch.category) : this._data.feats;
				this._renderPicker(sec, {
					items,
					scopeKey: "feat",
					max: ch.count,
					selected: st.featPicks[ch.id] || [],
					card: (f) => ({subtitle: f.category ? (Parser.featCategoryToFull?.(f.category) || f.category) : ""}),
					detail: (f) => renderStatsBlock(RenderFeats.getRenderedFeat(f)),
					onChange: (uids) => this._set({featPicks: {...st.featPicks, [ch.id]: uids}}),
				});
			} else if (ch.kind === "featureOption") {
				const opts = ch.options.map(o => this._resolveFeatureOption(o, t.cls)).filter((e, i, a) => a.findIndex(o => o.name === e.name) === i);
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
			} else if (ch.kind === "expertise") {
				const profs = [...new Set(this._character.skillProficiencies || [])].filter(s => !(this._character.expertise || []).includes(s));
				sec.appendChild(h("div", {class: "cb__skill-grid"}, profs.map(sk => {
					const on = st.expertise.includes(sk);
					return h("button", {class: `cb__skill ${on ? "cb__skill--on" : ""}`, disabled: !on && st.expertise.length >= ch.count, onClick: () => this._set({expertise: on ? st.expertise.filter(x => x !== sk) : [...st.expertise, sk]})}, h("span", {class: "cb__skill-name"}, R().titleCase(sk)));
				})));
			} else if (ch.kind === "mcskills") {
				const have = new Set(this._character.skillProficiencies || []);
				sec.appendChild(h("div", {class: "cb__skill-grid"}, ch.from.filter(sk => !have.has(sk)).map(sk => {
					const on = st.mcSkillPicks.includes(sk);
					return h("button", {class: `cb__skill ${on ? "cb__skill--on" : ""}`, disabled: !on && st.mcSkillPicks.length >= ch.count, onClick: () => this._set({mcSkillPicks: on ? st.mcSkillPicks.filter(x => x !== sk) : [...st.mcSkillPicks, sk]})}, h("span", {class: "cb__skill-name"}, R().titleCase(sk)));
				})));
			}
		}
		this._renderFeatBenefits(main);
	}

	_renderSubclassDetailAt (sc, level) {
		const wrap = h("div");
		wrap.appendChild(h("h3", {class: "cb__detail-title"}, sc.name, h("span", {class: "cb__card-src"}, ` ${srcAbv(sc.source)}`)));
		const levels = [...new Set((sc.subclassFeatures || []).flat().map(f => f?.level).filter(Boolean))].sort((a, b) => a - b);
		wrap.appendChild(h("div", {class: "cb__muted"}, `Features at levels ${levels.join(", ")}`));
		for (const f of R().getSubclassFeaturesAtLevel(sc, level)) wrap.appendChild(renderEntriesBlock(f.name, f.entries));
		return wrap;
	}

	/* -------------------------------------------- subclass spell options & expanded lists */

	/** The class entry the spell tools act on (target class on level-up, first caster class otherwise). */
	_getSpellEntry () {
		if (this._mode === "levelup" || this._mode === "subclass") return this.target?.isNew ? null : this._character.class?.[this.target?.entryIx];
		return (this._character.class || []).find(e => { const c = this._resolveClass(e); return c && R().getCasterInfo(c, this._resolveSubclass(c, e.subclass)); }) || null;
	}

	_getSubclassOption () {
		if (this._mode === "subclass") return this._state.subSubclass || null; // a fresh pick: no old option carries over
		return this._state.subSubclass || this._getSpellEntry()?.subclass?.subSubclass || this._inferSubclassOption() || null;
	}

	/** Older sheets don't record the subclass option (e.g. Genie kind): infer it from the spells they have. */
	_inferSubclassOption () {
		if (this._mode === "levelup" && this.target?.isNew) return null;
		if (this._inferredOption !== undefined) return this._inferredOption;
		this._inferredOption = null;
		try {
			const e = this._getSpellEntry();
			const cls = e && this._resolveClass(e);
			const sub = cls && this._resolveSubclass(cls, e.subclass);
			const names = sub ? R().getSpellOptionNames(sub) : [];
			if (!names.length) return null;
			const have = new Set(Object.values(this._character.spells?.levels || {}).flatMap(l => l.spells || []).map(r => String(r).split("|")[0].toLowerCase()));
			let best = null;
			let bestN = 0;
			for (const opt of names) {
				const n = R().getExpandedSpells(sub, {classLevel: 20, maxSpellLevel: 9, optionName: opt}).filter(r => have.has(String(r).split("|")[0].toLowerCase())).length
					+ (R().getFixedAdditionalSpells(sub, 20, opt) || []).filter(r => have.has(String(r).split("|")[0].toLowerCase())).length;
				if (n > bestN) { best = opt; bestN = n; }
			}
			this._inferredOption = best;
		} catch (err) { /* leave unknown */ }
		return this._inferredOption;
	}

	get _needsSubclassOption () {
		const ctx = this._getSpellCtx();
		return !!ctx?.subclass && R().getSpellOptionNames(ctx.subclass).length > 0 && !this._getSubclassOption();
	}

	_getExpandedSources (ctx) {
		const sub = ctx?.subclass || this._getSpellCtx()?.subclass;
		const opt = this._getSubclassOption();
		const ownedFeats = (this._character.feats || []).map(f => this._data.findFeat(`${f.name}|${f.source}`)).filter(Boolean);
		return [
			sub ? {ent: sub, label: `${sub.shortName || sub.name}${opt ? ` (${opt})` : ""}`, option: opt} : null,
			this.background ? {ent: this.background, label: this.background.name} : null,
			this.race ? {ent: this.race, label: this.race.name} : null,
			...[...ownedFeats, ...this._getChosenFeats()].map(f => ({ent: f, label: f.name})),
		].filter(Boolean);
	}

	/* -------------------------------------------- spell management (level-up prepared list + Spells mode) */

	/** The caster class the spell tools work on: the levelled class, or the character's first caster class. */
	_getSpellCtx () {
		if (this._mode === "levelup" || this._mode === "subclass") {
			const t = this.target;
			return t?.cls ? {cls: t.cls, subclass: t.subclass, level: t.newLevel, scores: this._mode === "subclass" ? this._baseScores : this.scores} : null;
		}
		// Spells/Sheet modes: every caster class together (multiclass spells are one mixed list)
		const all = [];
		for (const e of (this._character.class || [])) {
			const cls = this._resolveClass(e);
			const sub = this._resolveSubclass(cls, e.subclass);
			if (cls && R().getCasterInfo(cls, sub)) all.push({cls, subclass: sub, level: e.level, scores: this._baseScores});
		}
		return all.length ? {...all[0], all} : null;
	}

	/** Spell counts for a context; several caster classes add together (one mixed list, no spellbook split). */
	_getCtxSpellCounts (ctx) {
		if (!(ctx?.all?.length > 1)) return R().getSpellCounts(ctx.cls, ctx.level, ctx.scores, ctx.subclass);
		const out = {cantrips: 0, spells: 0, spellbook: 0, mode: "known", isCombined: true};
		for (const c of ctx.all) {
			const n = R().getSpellCounts(c.cls, c.level, c.scores, c.subclass);
			out.cantrips += n.cantrips || 0;
			out.spells += n.spellbook ? Math.max(n.spellbook, n.spells || 0) : (n.spells || 0);
		}
		return out;
	}

	_getCtxMaxSpellLevel (ctx) {
		return Math.max(1, ...(ctx?.all || [ctx]).map(c => R().getMaxSpellLevel(c.cls, c.level, c.subclass)));
	}

	/** The spell pool for a context: every caster class's list (each up to its own max level), mixed together. */
	async _pGetCtxSpellPool (ctx) {
		const parts = ctx?.all?.length > 1 ? ctx.all : [ctx];
		const byUid = new Map();
		const origins = new Map();
		for (const c of parts) {
			const maxLvl = Math.max(1, R().getMaxSpellLevel(c.cls, c.level, c.subclass));
			const list = await this._pGetSpellPool({cls: c.cls, subclass: c.subclass, classLevel: c.level, maxLvl});
			for (const sp of list) {
				if (!byUid.has(uidOf(sp))) byUid.set(uidOf(sp), sp);
				const o = this._spellOrigins.get(uidOf(sp)) || (parts.length > 1 ? c.cls.name : null);
				if (o && !origins.has(uidOf(sp))) origins.set(uidOf(sp), o);
			}
		}
		this._spellOrigins = origins;
		this._alwaysShownSpells = new Set(origins.keys());
		return [...byUid.values()].sort((a, b) => a.level - b.level || SortUtil.ascSortLower(a.name, b.name));
	}

	_refToUid (ref) {
		const [name, src] = String(ref).split("|");
		if (!src && this._spellUidByName?.has(name.toLowerCase())) return this._spellUidByName.get(name.toLowerCase());
		return `${name}|${src || (this._isModern ? "XPHB" : "PHB")}`.toLowerCase();
	}

	/** Lower-cased names of spells that are always prepared/known (domain, oath, racial) — not managed by the player. */
	_alwaysPreparedNames (ctx) {
		return new Set(this._getGrantedSpells(ctx).map(g => g.name));
	}

	/**
	 * Spells the character simply has (don't count against limits): subclass (incl. the chosen option, e.g. Genie
	 * Marid), species, background and feats. [{name (lower-case), ref, origin}]
	 */
	_getGrantedSpells (ctx) {
		const out = new Map();
		if (!ctx) return [];
		const charLevel = totalLevel(this._character) + (this._mode === "levelup" ? 1 : 0);
		const add = (refs, origin) => refs.forEach(ref => {
			const name = String(ref).split("|")[0].toLowerCase();
			if (!out.has(name)) out.set(name, {name, ref: String(ref), origin});
		});
		const opt = this._getSubclassOption();
		for (const c of (ctx.all || [ctx])) {
			const o = c.subclass === ctx.subclass ? opt : null;
			for (let l = 1; l <= c.level; l++) add(R().getFixedAdditionalSpells(c.subclass, l, o), `${c.subclass?.shortName || c.subclass?.name || "Subclass"}${o ? ` (${o})` : ""}`);
		}
		for (let l = 1; l <= charLevel; l++) {
			add(R().getFixedAdditionalSpells(this.race, l), this.race?.name || "Species");
			add(R().getFixedAdditionalSpells(this.background, l), this.background?.name || "Background");
		}
		for (const f of (this._character.feats || []).map(f => this._data.findFeat(`${f.name}|${f.source}`)).filter(Boolean)) {
			for (let l = 1; l <= charLevel; l++) add(R().getFixedAdditionalSpells(f, l), f.name);
		}
		return [...out.values()];
	}

	/** Uids of spells the player added as extras (items, DM gifts…): kept on the sheet, outside class limits. */
	_getExtraSheetUids () {
		return new Set((this._character.spells?.extra || []).map(r => this._refToUid(r)));
	}

	/** The player-managed spells currently on the sheet: {cantrips: [uid], leveled: [uid]} */
	_getManagedSheetSpells (ctx) {
		const always = this._alwaysPreparedNames(ctx);
		const cantrips = [];
		const leveled = [];
		const pool = this._managedPool?.uids || null;
		const extras = this._getExtraSheetUids();
		for (const [lvl, v] of Object.entries(this._character.spells?.levels || {})) {
			for (const ref of (v.spells || [])) {
				if (always.has(String(ref).split("|")[0].toLowerCase())) continue;
				const uid = this._refToUid(ref);
				if (this._mode === "spells") {
					// Spells editor: one list for everything the character casts (anything goes; limits are guidance).
					// Spells we can't find in the data are left alone so they're never lost.
					if (this._allSpellUids && !this._allSpellUids.has(uid)) continue;
				} else {
					if (pool && !pool.has(uid)) continue; // not this class's spell: leave it alone
					if (extras.has(uid)) continue; // an extra spell (outside the limits)
				}
				(Number(lvl) === 0 ? cantrips : leveled).push(uid);
			}
		}
		return {cantrips, leveled, always};
	}

	/**
	 * Casters that prepare from their whole class list (2014 Cleric/Druid/Paladin, 2024 Cleric/Druid/Paladin/Ranger/Wizard)
	 * re-pick the full list. 2024 Bard/Sorcerer/Warlock (preparedSpellsChange "level") swap one spell per level instead.
	 */
	get _useFullPreparedList () {
		const t = this.target;
		const ctx = this._getSpellCtx();
		if (!ctx || t?.isNew || this._mode === "subclass") return false;
		const n = this._getCtxSpellCounts(ctx);
		const casterClasses = (this._character.class || []).filter(e => { const c = this._resolveClass(e); return c && R().getCasterInfo(c, this._resolveSubclass(c, e.subclass)); });
		return n.mode === "prepared" && ctx.cls.preparedSpellsChange !== "level" && casterClasses.length <= 1;
	}

	_initManagedSpellPicks () {
		if (this._state._spellsInit) return;
		const ctx = this._getSpellCtx();
		if (!ctx) return;
		const {cantrips, leveled} = this._getManagedSheetSpells(ctx);
		const n = this._getCtxSpellCounts(ctx);
		const preparedRefs = this._character.spells?.prepared;
		const prepared = n.spellbook
			? (preparedRefs?.length ? preparedRefs.map(r => this._refToUid(r)) : leveled.slice(0, n.spells))
			: leveled;
		const sp = this._state.spellPicks;
		if (this._mode === "spells") {
			this._state.spellPicks = {...sp, cantrips, spells: prepared, spellbook: n.spellbook ? leveled : []};
		} else {
			this._state.preparedAll = prepared;
		}
		this._state._spellsInit = true;
	}

	_renderAlwaysPrepared (main, ctx) {
		if (this._spellPart === "cantrips") return;
		const granted = this._getGrantedSpells(ctx);
		if (!granted.length) return;
		main.appendChild(h("h3", {class: "cb__subhead"}, "Granted spells"));
		main.appendChild(h("p", {class: "cb__muted"}, "You always have these from your subclass, species, background or feats. They don't count against your limits and are kept on your sheet."));
		main.appendChild(h("div", {class: "cb__chips"}, granted.map(g => h("span", {class: "cb__chip cb__chip--fixed", title: `From ${g.origin}`}, h("span", {html: renderTags(`{@spell ${g.ref.split("|")[0]}|${g.ref.split("|")[1] || ""}|${g.ref.split("|")[0].toTitleCase()}}`)}), h("span", {class: "cb__muted"}, ` \u2022 ${g.origin}`)))));
	}

	_renderStep_ed_cantrips (main) { this._renderStep_ed_spells(main); }

	_renderStep_ed_spells (main) {
		const ctx = this._getSpellCtx();
		if (!ctx) {
			main.appendChild(h("p", {class: "cb__lead"}, "This character doesn't cast spells."));
			return;
		}
		this._initManagedSpellPicks();
		const st = this._state;
		const n = this._getCtxSpellCounts(ctx);
		const maxLvl = this._getCtxMaxSpellLevel(ctx);
		if (ctx.subclass && R().getSpellOptionNames(ctx.subclass).length && this._spellPart !== "cantrips") {
			const sec = h("section", {class: "cb__feature-choice"});
			main.appendChild(sec);
			this._renderSubclassOptionPicker(sec, ctx.subclass);
		}
		const who = n.isCombined ? `Together your ${ctx.all.map(c => `${c.cls.name} ${c.level}`).join(" / ")} levels give` : null;
		if (n.isCombined) {
			main.appendChild(h("p", {class: "cb__lead"}, this._spellPart === "cantrips"
				? `${who} ${n.cantrips} cantrip${n.cantrips === 1 ? "" : "s"}, chosen from all your classes' lists.`
				: `${who} about ${n.spells} spells (up to level ${maxLvl}), chosen from all your classes' lists mixed together. Cantrips don't count toward this.`));
		} else if (this._spellPart === "cantrips") main.appendChild(h("p", {class: "cb__lead"}, `As a level ${ctx.level} ${ctx.cls.name} you know ${n.cantrips} cantrip${n.cantrips === 1 ? "" : "s"}. Cantrips can be cast at will and don't count toward your spell limit.`));
		else main.appendChild(h("p", {class: "cb__lead"}, `As a level ${ctx.level} ${ctx.cls.name} you ${n.spellbook ? `prepare ${n.spells} spells from your spellbook` : n.mode === "known" ? `know ${n.spells} spells` : `prepare ${n.spells} spells`}, up to level ${maxLvl}. Cantrips don't count toward this.`));
		const holder = h("div", {class: "cb__muted"}, "Loading spells…");
		main.appendChild(holder);
		const always = this._alwaysPreparedNames(ctx);
		Promise.all([this._pGetCtxSpellPool(ctx), this._data.pGetSpells()]).then(([list, allSpells]) => {
			holder.remove();
			// Guided by default: only spells the character can learn (their lists, up to the spell level they can
			// cast), plus anything already on the sheet. "Show every spell" adds the rest for item/DM-granted spells,
			// marked "Not on your lists".
			const allowed = new Set(list.map(uidOf));
			this._spellsNotAllowed = new Set(allSpells.filter(sp => !allowed.has(uidOf(sp))).map(uidOf));
			this._spellMaxLevel = maxLvl;
			const showAll = !!this._state.showAllSpells;
			const chosen = new Set([...(st.spellPicks.cantrips || []), ...(st.spellPicks.spells || []), ...(st.spellPicks.spellbook || [])]);
			const byName = (a, b) => a.level - b.level || SortUtil.ascSortLower(a.name, b.name);
			const items = (fn) => [
				...list.filter(sp => fn(sp) && !always.has(sp.name.toLowerCase())).sort(byName),
				...allSpells.filter(sp => fn(sp) && !allowed.has(uidOf(sp)) && !always.has(sp.name.toLowerCase()) && (showAll || chosen.has(uidOf(sp)))).sort(byName),
			];
			// "Show every spell" sits in each list's filter row, next to the book filter
			const showAllToggle = () => h("label", {class: "cb__show-all", title: "Include spells outside your lists (from magic items, your DM…). They're marked \u201cNot on your lists\u201d."},
				h("input", {type: "checkbox", checked: showAll, onChange: (e) => this._set({showAllSpells: e.target.checked})}),
				" Show every spell");
			const upd = (key, uids) => this._set({spellPicks: {...this._state.spellPicks, [key]: uids}});
			// When guided, say how many search matches are hidden because they're outside the character's lists
			const hiddenHintFor = (fn) => showAll ? null : (q) => {
				const n = allSpells.filter(sp => fn(sp) && !allowed.has(uidOf(sp)) && !chosen.has(uidOf(sp)) && !always.has(sp.name.toLowerCase()) && sp.name.toLowerCase().includes(q)).length;
				if (!n) return null;
				return h("div", {class: "cb__hidden-hint"},
					h("span", {}, `${n} more spell${n === 1 ? "" : "s"} match \u201c${q}\u201d outside your lists.`),
					h("button", {class: "ve-btn ve-btn-default ve-btn-xs", type: "button", onClick: () => this._set({showAllSpells: true})}, "Show them"));
			};
			const isCantrip = (sp) => sp.level === 0;
			const isLeveled = (sp) => sp.level > 0;
			if (n.cantrips || (st.spellPicks.cantrips || []).length) this._renderSpellGroup(main, "Cantrips", items(isCantrip), 999, st.spellPicks.cantrips, (u) => upd("cantrips", u), "cantrips", {softLimit: n.cantrips, extraFilter: showAllToggle, hiddenHint: hiddenHintFor(isCantrip)});
			if (n.spellbook) {
				const book = st.spellPicks.spellbook || [];
				this._renderSpellGroup(main, "Spellbook", items(isLeveled), 999, book, (u) => this._set({spellPicks: {...this._state.spellPicks, spellbook: u, spells: (this._state.spellPicks.spells || []).filter(x => u.includes(x))}}), "spellbook", {softLimit: Math.max(n.spellbook, book.length), extraFilter: showAllToggle, hiddenHint: hiddenHintFor(isLeveled)});
				const inBook = items(isLeveled).filter(sp => book.includes(uidOf(sp)));
				this._renderSpellGroup(main, "Prepared today (from your spellbook)", inBook, 999, (st.spellPicks.spells || []).filter(u => book.includes(u)), (u) => upd("spells", u), "spells", {softLimit: n.spells, extraFilter: showAllToggle, hiddenHint: hiddenHintFor(isLeveled)});
			} else {
				this._renderSpellGroup(main, n.isCombined ? "Spells" : n.mode === "known" ? "Spells known" : "Prepared spells", items(isLeveled), 999, st.spellPicks.spells, (u) => upd("spells", u), "spells", {softLimit: n.spells, extraFilter: showAllToggle, hiddenHint: hiddenHintFor(isLeveled)});
			}
			this._renderAlwaysPrepared(main, ctx);
		});
	}

	/* -------------------------------------------- sheet editor (everything on the character sheet) */

	_renderStep_ed_details (main) {
		const S = this._sheet;
		const touch = () => this._renderSummary();
		const sec = (id, title, lead) => {
			const el = h("section", {class: "cb__sheet-sec", id: `cb-sheet-${id}`}, h("h3", {class: "cb__sheet-title"}, title), lead ? h("p", {class: "cb__muted cb__sheet-lead"}, lead) : null);
			main.appendChild(el);
			return el;
		};
		const SECTIONS = [["vitals", "Combat"], ["abilities", "Abilities"], ["skills", "Skills"], ["profs", "Proficiencies"], ["defenses", "Senses & defenses"], ["gear", "Equipment & money"], ["trackers", "Trackers"], ["companions", "Companions"], ["story", "Story"]];
		main.appendChild(h("p", {class: "cb__lead"}, "Edit anything on your sheet. Level-ups and spells have their own tabs; changes here are saved when you press Save changes. In notes and story fields, type @ to link a spell, item, creature or condition."));
		main.appendChild(h("nav", {class: "cb__sheet-nav"}, SECTIONS.map(([id, label]) => h("button", {
			class: "cb__chip cb__chip--btn",
			type: "button",
			onClick: () => {
				const el = main.querySelector(`#cb-sheet-${id}`);
				const scroller = this._elMain || main;
				if (el) scroller.scrollTo({top: el.offsetTop - scroller.offsetTop - 8, behavior: "smooth"});
			},
		}, label))));

		const numField = (label, get, set, {min = null, max = null, placeholder = "", hint = "", step = 1} = {}) => h("label", {class: "cb__field cb__field--num"},
			h("span", {}, label),
			h("input", {
				class: "form-control",
				type: "number",
				...(min != null ? {min} : {}),
				...(max != null ? {max} : {}),
				step,
				placeholder,
				value: get() ?? "",
				onInput: (e) => {
					const raw = e.target.value.trim();
					let v = raw === "" ? null : Number(raw);
					if (v != null && !Number.isFinite(v)) return;
					if (v != null && min != null) v = Math.max(min, v);
					if (v != null && max != null) v = Math.min(max, v);
					set(v);
					touch();
				},
			}),
			hint ? h("small", {class: "cb__muted"}, hint) : null);
		const textField = (label, get, set, {placeholder = "", rows = 0, hint = ""} = {}) => h("label", {class: "cb__field"},
			h("span", {}, label),
			rows
				? h("textarea", {class: "form-control", rows, placeholder, onInput: (e) => { set(e.target.value); touch(); }}, get() || "")
				: h("input", {class: "form-control", placeholder, value: get() || "", onInput: (e) => { set(e.target.value); touch(); }}),
			hint ? h("small", {class: "cb__muted"}, hint) : null);

		/* Combat */
		{
			const el = sec("vitals", "Combat");
			S.hp ||= {};
			S.ac = Array.isArray(S.ac) && S.ac.length ? S.ac : [{ac: 10}];
			const ac0 = typeof S.ac[0] === "object" ? S.ac[0] : (S.ac[0] = {ac: Number(S.ac[0]) || 10});
			S.speed = typeof S.speed === "object" && S.speed ? S.speed : {walk: Number(S.speed) || 30};
			el.appendChild(h("div", {class: "cb__sheet-grid"},
				numField("Max HP", () => S.hp.max, v => { S.hp.max = v ?? 1; S.hp.average = S.hp.max; }, {min: 1}),
				numField("Current HP", () => S.hp.current ?? S.hp.max, v => { S.hp.current = v ?? 0; }, {min: 0}),
				numField("Temp HP", () => S.hp.temp || 0, v => { S.hp.temp = v || 0; }, {min: 0}),
				numField("Armor Class", () => ac0.ac, v => { ac0.ac = v ?? 10; }, {min: 0}),
				numField("Initiative bonus", () => S.initiative, v => { if (v == null) delete S.initiative; else S.initiative = v; }, {placeholder: "Dex", hint: "Blank = Dex modifier"}),
				h("label", {class: "cb__field cb__field--num"},
					h("span", {}, "Size"),
					h("select", {class: "form-control", onChange: (e) => { S.size = e.target.value || undefined; }},
						h("option", {value: ""}, "—"),
						["T", "S", "M", "L", "H", "G"].map(sz => h("option", {value: sz, selected: [].concat(S.size || [])[0] === sz}, Parser.sizeAbvToFull(sz))))),
			));
			el.appendChild(textField("AC comes from", () => (ac0.from || []).map(x => Renderer.stripTags(String(x))).join(", "), v => { const parts = v.split(",").map(x => x.trim()).filter(Boolean); if (parts.length) ac0.from = parts; else delete ac0.from; }, {placeholder: "e.g. chain mail, shield"}));
			el.appendChild(h("div", {class: "cb__field-label"}, "Speed (ft.)"));
			el.appendChild(h("div", {class: "cb__sheet-grid"}, ["walk", "fly", "swim", "climb", "burrow"].map(k => numField(R().titleCase(k), () => S.speed[k], v => { if (v == null || (k !== "walk" && !v)) delete S.speed[k]; else S.speed[k] = v; }, {min: 0, step: 5}))));
			const classes = S.class || [];
			if (classes.length) {
				el.appendChild(h("div", {class: "cb__field-label"}, "Hit dice remaining"));
				el.appendChild(h("div", {class: "cb__sheet-grid"}, classes.map(c => numField(`${c.name} (${c.hitDie || "d?"})`, () => c.currentHitDice ?? c.level, v => { c.currentHitDice = v ?? 0; }, {min: 0, max: Number(c.level) || 20}))));
			}
			el.appendChild(h("div", {class: "cb__sheet-grid"},
				textField("Proficiency bonus", () => S.proficiencyBonus || `+${R().profBonus(totalLevel(S))}`, v => { S.proficiencyBonus = v.trim() || `+${R().profBonus(totalLevel(S))}`; }),
				numField("Age", () => S.age, v => { if (v == null) delete S.age; else S.age = v; }, {min: 0}),
			));
		}

		/* Abilities + saves */
		{
			const el = sec("abilities", "Ability scores & saving throws", "Enter final scores (including species, feat and item bonuses).");
			const saves = new Set((S.saveProficiencies || []).map(x => String(x).toLowerCase().slice(0, 3)));
			const prof = () => parseInt(String(S.proficiencyBonus || "").replace("+", "")) || R().profBonus(totalLevel(S));
			el.appendChild(h("div", {class: "cb__sheet-abilities"}, R().ABILITIES.map(ab => {
				const modEl = h("span", {class: "cb__sheet-ab-mod"}, R().fmtMod(R().mod(Number(S[ab]) || 10)));
				return h("div", {class: "cb__sheet-ab"},
					h("div", {class: "cb__sheet-ab-label", title: R().ABILITY_NAMES[ab]}, ab.toUpperCase()),
					h("input", {class: "form-control",
						type: "number",
						min: 1,
						max: 30,
						value: S[ab] ?? 10,
						"aria-label": R().ABILITY_NAMES[ab],
						onInput: (e) => {
							const v = Math.max(1, Math.min(30, Number(e.target.value) || 10));
							S[ab] = v;
							modEl.textContent = R().fmtMod(R().mod(v));
							touch();
						}}),
					modEl,
					h("button", {
						class: `cb__chip cb__chip--btn cb__sheet-save ${saves.has(ab) ? "cb__chip--on" : ""}`,
						type: "button",
						title: "Proficient in this saving throw",
						onClick: (e) => {
							if (saves.has(ab)) saves.delete(ab); else saves.add(ab);
							S.saveProficiencies = R().ABILITIES.filter(a => saves.has(a));
							e.currentTarget.classList.toggle("cb__chip--on", saves.has(ab));
							e.currentTarget.textContent = saves.has(ab) ? `✓ Save +${prof()}` : "Save";
						},
					}, saves.has(ab) ? `✓ Save +${prof()}` : "Save"));
			})));
		}

		/* Skills */
		{
			const el = sec("skills", "Skills", "Click to cycle: not proficient → proficient → expertise.");
			const norm = (x) => String(x).toLowerCase().replace(/[_\s]+/g, "");
			const has = (arr, sk) => (arr || []).some(x => norm(x) === norm(sk));
			el.appendChild(h("div", {class: "cb__skill-grid"}, Object.keys(R().SKILLS).map(sk => {
				const state = () => has(S.expertise, sk) ? 2 : has(S.skillProficiencies, sk) ? 1 : 0;
				const btn = h("button", {type: "button",
					onClick: () => {
						const next = (state() + 1) % 3;
						S.skillProficiencies = (S.skillProficiencies || []).filter(x => norm(x) !== norm(sk));
						S.expertise = (S.expertise || []).filter(x => norm(x) !== norm(sk));
						if (next >= 1) S.skillProficiencies.push(sk);
						if (next === 2) S.expertise.push(sk);
						paint();
					}});
				const paint = () => {
					const st = state();
					const pb = parseInt(String(S.proficiencyBonus || "").replace("+", "")) || R().profBonus(totalLevel(S));
					const bonus = R().mod(Number(S[R().SKILLS[sk]]) || 10) + pb * st;
					btn.className = `cb__skill ${st ? "cb__skill--on" : ""} ${st === 2 ? "cb__skill--expert" : ""}`;
					btn.title = ["Not proficient", "Proficient", "Expertise"][st];
					btn.replaceChildren(
						h("span", {class: "cb__skill-name"}, `${st === 2 ? "★ " : ""}${R().titleCase(sk)}`),
						h("span", {class: "cb__skill-ab"}, R().SKILLS[sk].toUpperCase()),
						h("span", {class: "cb__skill-bonus"}, R().fmtMod(bonus)));
				};
				paint();
				return btn;
			})));
		}

		/* Tag-list editor used by proficiencies + defenses */
		const tagList = (parent, label, key, {suggestions = [], placeholder = "Add…", lower = false} = {}) => {
			const toArr = (v) => Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : v ? [v] : [];
			// Strings are editable tags; structured entries (e.g. conditional resistances) are kept as they are
			const items = toArr(S[key]);
			const write = () => { if (items.length) S[key] = [...items]; else delete S[key]; };
			const tagText = (it) => typeof it === "string" ? it : (it?.name || it?.special || [].concat(it?.resist || it?.immune || it?.vulnerable || it?.conditionImmune || []).filter(x => typeof x === "string").join(", ") + (it?.note ? ` (${it.note})` : "") || "Special");
			const wrap = h("div", {class: "cb__sheet-tags"});
			const listId = `cb-sheet-dl-${key}`;
			const chips = h("div", {class: "cb__chips"});
			const paint = () => chips.replaceChildren(...(items.length ? items.map((it, ix) => h("span", {class: "cb__chip cb__chip--on cb__sheet-tag"},
				h("span", {html: renderTags(tagText(it))}),
				h("button", {class: "cb__sheet-tag-x", type: "button", title: `Remove ${Renderer.stripTags(tagText(it))}`, "aria-label": `Remove ${Renderer.stripTags(tagText(it))}`, onClick: () => { items.splice(ix, 1); write(); paint(); }}, "×"))) : [h("span", {class: "cb__muted"}, "None")]));
			const input = h("input", {class: "form-control", placeholder, list: suggestions.length ? listId : null, onKeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }});
			const add = () => {
				let v = input.value.trim();
				if (!v) return;
				if (lower) v = v.toLowerCase();
				if (!items.some(x => typeof x === "string" && Renderer.stripTags(x).toLowerCase() === v.toLowerCase())) items.push(v);
				input.value = "";
				write();
				paint();
			};
			paint();
			wrap.append(
				h("div", {class: "cb__field-label"}, label),
				chips,
				h("div", {class: "cb__sheet-add"}, input, h("button", {class: "ve-btn ve-btn-default ve-btn-sm", type: "button", onClick: add}, "+ Add")),
				suggestions.length ? h("datalist", {id: listId}, suggestions.map(sg => h("option", {value: sg}))) : null,
			);
			parent.appendChild(wrap);
		};

		{
			const el = sec("profs", "Proficiencies & languages");
			tagList(el, "Languages", "languages", {suggestions: (Parser.LANGUAGES_ALL || []), placeholder: "e.g. Elvish"});
			tagList(el, "Tools", "toolProficiencies", {placeholder: "e.g. thieves' tools", lower: true, suggestions: ["thieves' tools", "herbalism kit", "smith's tools", "disguise kit", "forgery kit", "navigator's tools", "poisoner's kit", "tinker's tools", "alchemist's supplies", "calligrapher's supplies", "cook's utensils", "playing card set", "dice set", "lute", "flute", "vehicles (land)", "vehicles (water)"]});
			tagList(el, "Armor, weapons & other", "bonusProficiencies", {placeholder: "e.g. light armor, martial weapons", lower: true, suggestions: ["light armor", "medium armor", "heavy armor", "shields", "simple weapons", "martial weapons"]});
		}
		{
			const el = sec("defenses", "Senses & defenses");
			tagList(el, "Senses", "senses", {placeholder: "e.g. Darkvision 60 ft.", suggestions: ["Darkvision 60 ft.", "Darkvision 120 ft.", "Blindsight 10 ft.", "Tremorsense 30 ft.", "Truesight 30 ft."]});
			tagList(el, "Resistances", "resist", {suggestions: Parser.DMG_TYPES, lower: true, placeholder: "e.g. fire"});
			tagList(el, "Immunities", "immune", {suggestions: Parser.DMG_TYPES, lower: true, placeholder: "e.g. poison"});
			tagList(el, "Vulnerabilities", "vulnerable", {suggestions: Parser.DMG_TYPES, lower: true, placeholder: "e.g. cold"});
			tagList(el, "Condition immunities", "conditionImmune", {suggestions: Parser.CONDITIONS, lower: true, placeholder: "e.g. frightened"});
		}

		/* Equipment + currency */
		{
			const el = sec("gear", "Equipment & money");
			S.equipment = Array.isArray(S.equipment) ? S.equipment : [];
			const table = h("div", {class: "cb__sheet-items"});
			const paint = () => {
				table.replaceChildren(...(S.equipment.length ? S.equipment.map((it, ix) => h("div", {class: "cb__sheet-item"},
					h("input", {class: "form-control cb__sheet-qty", type: "number", min: 0, value: it.quantity ?? 1, "aria-label": "Quantity", onInput: (e) => { it.quantity = Math.max(0, Number(e.target.value) || 0); }}),
					h("div", {class: "cb__sheet-item-name", html: renderTags(it.name || "")}),
					h("input", {class: "form-control cb__sheet-item-note", "data-tag-ac": "true", placeholder: "Notes (equipped, attuned…) \u2014 type @ to link", value: it.description || "", onInput: (e) => { it.description = e.target.value; }}),
					h("button", {class: "ve-btn ve-btn-default ve-btn-xs", type: "button", title: "Remove item", "aria-label": `Remove ${Renderer.stripTags(it.name || "item")}`, onClick: () => { S.equipment.splice(ix, 1); paint(); }}, "×"),
				)) : [h("div", {class: "cb__muted"}, "No items yet.")]));
				attachTagAutocompleteAll(table);
			};
			paint();
			el.appendChild(table);
			// The same "Add an item" dialog as the character sheet (adds to this editor's copy until you save)
			el.appendChild(h("div", {class: "cb__sheet-add"}, h("button", {class: "ve-btn ve-btn-primary ve-btn-sm",
				type: "button",
				onClick: () => Renderer.character._pOpenAddItemModal(S, null, {
					onAdd: (item) => {
						const existing = S.equipment.find(e => e.name === item.name && !e.description && !item.description);
						if (existing) existing.quantity = (Number(existing.quantity) || 0) + (item.quantity || 1);
						else S.equipment.push(item);
						paint();
						touch();
					},
				})}, "+ Add item")));
			S.currency = (S.currency && typeof S.currency === "object") ? S.currency : {};
			el.appendChild(h("div", {class: "cb__field-label"}, "Money"));
			el.appendChild(h("div", {class: "cb__sheet-grid cb__sheet-grid--coins"}, ["pp", "gp", "ep", "sp", "cp"].map(c => numField(c.toUpperCase(), () => S.currency[c] || 0, v => { if (v) S.currency[c] = v; else delete S.currency[c]; }, {min: 0}))));
		}

		/* Trackers (limited-use features, conditions) */
		{
			const el = sec("trackers", "Trackers", "Track limited-use features (Rage, Ki, Channel Divinity…) and ongoing effects. They appear on your sheet.");
			S.customTrackers = Array.isArray(S.customTrackers) ? S.customTrackers : [];
			const list = h("div", {class: "cb__sheet-items"});
			const paint = () => {
				list.replaceChildren(...(S.customTrackers.length ? S.customTrackers.map((t, ix) => h("div", {class: "cb__sheet-item cb__sheet-item--tracker"},
					h("input", {class: "form-control", value: t.name || "", placeholder: "Name", "aria-label": "Tracker name", onInput: (e) => { t.name = e.target.value; }}),
					t.type === "condition"
						? h("span", {class: "cb__muted"}, "On/off")
						: h("span", {class: "cb__sheet-tracker-count"},
							h("input", {class: "form-control cb__sheet-qty", type: "number", min: 0, value: t.current ?? t.max ?? 1, "aria-label": "Current uses", onInput: (e) => { t.current = Math.max(0, Number(e.target.value) || 0); }}),
							" / ",
							h("input", {class: "form-control cb__sheet-qty", type: "number", min: 1, value: t.max ?? 1, "aria-label": "Maximum uses", onInput: (e) => { t.max = Math.max(1, Number(e.target.value) || 1); }})),
					h("input", {class: "form-control cb__sheet-item-note", "data-tag-ac": "true", value: t.description || "", placeholder: "Notes \u2014 type @ to link", onInput: (e) => { t.description = e.target.value; }}),
					h("button", {class: "ve-btn ve-btn-default ve-btn-xs",
						type: "button",
						title: "Remove tracker",
						"aria-label": `Remove ${t.name || "tracker"}`,
						onClick: () => {
						// An automatic class resource the player removes stays removed (not re-added on level-up)
							if (t.auto) S.dismissedTrackers = [...new Set([...(S.dismissedTrackers || []), t.auto])];
							S.customTrackers.splice(ix, 1);
							paint();
						}}, "×"),
				)) : [h("div", {class: "cb__muted"}, "No trackers yet.")]));
				attachTagAutocompleteAll(list);
			};
			paint();
			el.appendChild(list);
			// The same "Add a tracker" dialog as the character sheet (class resources are added automatically)
			el.appendChild(h("div", {class: "cb__sheet-add"},
				h("button", {class: "ve-btn ve-btn-primary ve-btn-sm",
					type: "button",
					onClick: () => Renderer.character._pOpenAddTrackerModal(S, null, {
						onAdd: (payloads) => { S.customTrackers.push(...payloads); paint(); touch(); },
					})}, "+ Add tracker")));
		}

		/* Companions: familiars, pets, mounts, summons, sidekicks */
		{
			const el = sec("companions", "Companions", "Familiars, pets, mounts, summons and sidekicks. Each links to its creature's stat block on your sheet.");
			S.companions = Array.isArray(S.companions) ? S.companions : [];
			const list = h("div", {class: "cb__sheet-items"});
			const typeLabel = Object.fromEntries(Renderer.character._COMPANION_TYPES);
			const paint = () => {
				list.replaceChildren(...(S.companions.length ? S.companions.map((c, ix) => {
					const [cName, cSrc] = String(c.creature || "").split("|");
					c.hp ||= {current: 1, max: 1};
					return h("div", {class: "cb__sheet-item cb__sheet-item--companion"},
						h("div", {class: "cb__sheet-companion-name"},
							h("input", {class: "form-control", value: c.name || "", placeholder: "Name", "aria-label": "Companion name", onInput: (e) => { c.name = e.target.value; }}),
							h("div", {class: "cb__muted", html: [typeLabel[c.type] || "", c.creature ? renderTags(`{@creature ${cName}|${cSrc || ""}}`) : ""].filter(Boolean).join(" \u2022 ")})),
						h("span", {class: "cb__sheet-tracker-count", title: "Hit points (current / max)"},
							"HP ",
							h("input", {class: "form-control cb__sheet-qty", type: "number", min: 0, value: c.hp.current ?? c.hp.max, "aria-label": "Current HP", onInput: (e) => { c.hp.current = Math.max(0, Number(e.target.value) || 0); }}),
							" / ",
							h("input", {class: "form-control cb__sheet-qty", type: "number", min: 1, value: c.hp.max, "aria-label": "Max HP", onInput: (e) => { c.hp.max = Math.max(1, Number(e.target.value) || 1); }}),
							" AC ",
							h("input", {class: "form-control cb__sheet-qty", type: "number", min: 0, value: c.ac ?? 10, "aria-label": "AC", onInput: (e) => { c.ac = Math.max(0, Number(e.target.value) || 0); }})),
						h("input", {class: "form-control cb__sheet-item-note", "data-tag-ac": "true", value: c.notes || "", placeholder: "Notes \u2014 type @ to link", onInput: (e) => { c.notes = e.target.value; }}),
						h("button", {class: "ve-btn ve-btn-default ve-btn-xs", type: "button", title: "Remove companion", "aria-label": `Remove ${c.name || "companion"}`, onClick: () => { S.companions.splice(ix, 1); paint(); }}, "\u00d7"),
					);
				}) : [h("div", {class: "cb__muted"}, "No companions yet.")]));
				attachTagAutocompleteAll(list);
			};
			paint();
			el.appendChild(list);
			el.appendChild(h("div", {class: "cb__sheet-add"},
				h("button", {class: "ve-btn ve-btn-primary ve-btn-sm",
					type: "button",
					onClick: () => Renderer.character._pOpenAddCompanionModal(S, null, {
						onAdd: (c) => { S.companions.push(c); paint(); touch(); },
					})}, "+ Add companion")));
		}

		/* Story: alignment, personality, appearance, backstory, notes */
		{
			const el = sec("story", "Story");
			const tmp = h("div");
			super._renderStep_details(tmp);
			tmp.querySelector(".cb__lead")?.remove();
			// Renaming would create a duplicate character (the name is part of its id)
			const nameInput = tmp.querySelector(".cb__field input");
			if (nameInput) {
				nameInput.disabled = true;
				nameInput.title = "Names can't be changed here (it would create a duplicate character).";
			}
			// "Random name" / "🎲 Suggest" are for new characters only; here they'd overwrite what's been written
			tmp.querySelectorAll(".cb__suggest").forEach(el => el.remove());
			// Generating a whole backstory is for new characters only; here it would overwrite what's been written
			tmp.querySelector(".cb__generate")?.remove();
			el.append(...tmp.childNodes);
			el.appendChild(textField("Notes", () => S.customText, v => { if (v) S.customText = v; else delete S.customText; }, {rows: 4, placeholder: "Anything else \u2014 allies, quests, reminders. Type @ to link a spell, item, creature…", hint: "Shown in the Notes section of your sheet."}));
			attachTagAutocompleteAll(el, {selector: "textarea"});
		}
	}

	/** Drop empty optional fields the sheet editor may have created. */
	_cleanSheet (ch) {
		for (const k of ["senses", "resist", "immune", "vulnerable", "conditionImmune", "customTrackers", "companions"]) if (Array.isArray(ch[k]) && !ch[k].length) delete ch[k];
		if (ch.currency && !Object.keys(ch.currency).length) delete ch.currency;
		if (ch.size === undefined) delete ch.size;
		(ch.customTrackers || []).forEach((t, i) => { if (!String(t.name || "").trim()) t.name = `Tracker ${i + 1}`; });
		if (Array.isArray(ch.equipment)) ch.equipment = ch.equipment.filter(e => e && String(e.name || "").trim());
		if (ch.hp && ch.hp.current != null && ch.hp.max != null && ch.hp.current > ch.hp.max) ch.hp.current = ch.hp.max;
	}

	_getExistingDetails () {
		const sec = (this._character?.entries || []).find(e => e?.type === "section" && /personality/i.test(e.name || ""));
		const get = (re) => {
			const ent = (sec?.entries || []).find(e => re.test(e?.name || ""));
			return ent ? (ent.entries || []).filter(x => typeof x === "string").join("\n\n") : "";
		};
		return {
			personality: get(/personality/i),
			ideals: get(/ideal/i),
			bonds: get(/bond/i),
			flaws: get(/flaw/i),
			backstory: get(/backstory/i),
			appearance: (this._character?.fluff?.entries || []).filter(x => typeof x === "string" && !/^write notes here$/i.test(x)).join("\n\n"),
		};
	}

	/** Make sure every granted spell is on the sheet. (Old "extra spells" markers are now ordinary picks.) */
	async _pApplyGrantedSpells (ch, ctx) {
		ch.spells ||= {levels: {}};
		ch.spells.levels ||= {};
		delete ch.spells.extra;
		for (const sp of await this._pResolveSpellRefs(this._getGrantedSpells(ctx).map(g => g.ref))) {
			const lvl = (ch.spells.levels[String(sp.level)] ||= {spells: []});
			lvl.spells ||= [];
			if (!lvl.spells.some(r => String(r).split("|")[0].toLowerCase() === sp.name.toLowerCase())) lvl.spells.push(`${sp.name}|${sp.source}`);
		}
	}

	/** Replace the player-managed spells on the sheet with `uids` (keeping always-prepared spells). */
	async _pApplyManagedSpells (ch, ctx, {cantrips, leveled, prepared}) {
		const spellsAll = await this._data.pGetSpells();
		const byUid = (uids) => (uids || []).map(u => spellsAll.find(sp => uidOf(sp) === u)).filter(Boolean);
		const managed = this._getManagedSheetSpells(ctx);
		const drop = new Set([...(cantrips ? managed.cantrips : []), ...(leveled ? managed.leveled : [])]);
		ch.spells ||= {levels: {}};
		ch.spells.levels ||= {};
		for (const lvl of Object.values(ch.spells.levels)) lvl.spells = (lvl.spells || []).filter(r => !drop.has(this._refToUid(r)));
		for (const sp of [...byUid(cantrips), ...byUid(leveled)]) {
			const lvl = (ch.spells.levels[String(sp.level)] ||= {spells: []});
			lvl.spells ||= [];
			const ref = `${sp.name}|${sp.source}`;
			if (!lvl.spells.includes(ref)) lvl.spells.push(ref);
		}
		if (prepared) ch.spells.prepared = byUid(prepared).map(sp => `${sp.name}|${sp.source}`);
	}

	/* -------------------------------------------- spells: level up */

	_renderStep_lu_cantrips (main) { this._renderStep_lu_spells(main); }

	_renderStep_lu_spells (main) {
		const st = this._state;
		const t = this.target;
		const n = this.spellCounts;
		const maxLvl = Math.max(1, R().getMaxSpellLevel(t.cls, t.newLevel, t.subclass));
		main.appendChild(h("p", {class: "cb__lead"}, this._spellPart === "cantrips"
			? (n.cantrips ? `Learn ${n.cantrips} new cantrip${n.cantrips === 1 ? "" : "s"}. Cantrips are cast at will and don't count toward your spell limit.` : "You can swap one cantrip for another as you level up.")
			: n.spellbook
				? `Add ${n.spellbook} spells of up to level ${maxLvl} to your spellbook.`
				: n.mode === "prepared"
					? `You can now prepare ${n.totalPrepared} spells (up to level ${maxLvl}). Pick ${n.spells || "any"} new ones — you can change prepared spells after a long rest.`
					: `Learn ${n.spells} new spell${n.spells === 1 ? "" : "s"} of up to level ${maxLvl}.`));
		const holder = h("div", {class: "cb__muted"}, "Loading spells…");
		main.appendChild(holder);
		const known = this._existingSpellUids();
		this._pGetSpellPool({cls: t.cls, subclass: t.subclass, classLevel: t.newLevel, maxLvl}).then(async list => {
			holder.remove();
			const fresh = list.filter(sp => !known.has(uidOf(sp)));
			const upd = (key, uids) => this._set({spellPicks: {...this._state.spellPicks, [key]: uids}});
			if (n.cantrips) this._renderSpellGroup(main, "New cantrips", fresh.filter(sp => sp.level === 0), n.cantrips, st.spellPicks.cantrips, (u) => upd("cantrips", u), "cantrips");
			if (this._useFullPreparedList) {
				// Prepare-casters choose their whole prepared list again (it can change after any long rest anyway)
				this._initManagedSpellPicks();
				const ctx = this._getSpellCtx();
				const always = this._alwaysPreparedNames(ctx);
				if (n.spellbook) {
					this._renderSpellGroup(main, "Spellbook additions", fresh.filter(sp => sp.level > 0), n.spellbook, st.spellPicks.spellbook, (u) => upd("spellbook", u), "spellbook");
					const book = new Set([...this._getManagedSheetSpells(ctx).leveled, ...(st.spellPicks.spellbook || [])]);
					const pool = list.filter(sp => sp.level > 0 && book.has(uidOf(sp)));
					this._preparedNeed = Math.min(n.totalPrepared, pool.length);
					this._renderSpellGroup(main, `Prepared spells (from your spellbook) — up to ${n.totalPrepared}`, pool, n.totalPrepared, (st.preparedAll || []).filter(u => book.has(u)), (u) => this._set({preparedAll: u}), "preparedAll");
				} else {
					const pool = list.filter(sp => sp.level > 0 && !always.has(sp.name.toLowerCase()));
					this._preparedNeed = Math.min(n.totalPrepared, pool.length);
					this._renderSpellGroup(main, `Prepared spells — choose ${n.totalPrepared}`, pool, n.totalPrepared, st.preparedAll || [], (u) => this._set({preparedAll: u}), "preparedAll");
				}
				this._renderAlwaysPrepared(main, ctx);
			} else if (n.spellbook) this._renderSpellGroup(main, "Spellbook additions", fresh.filter(sp => sp.level > 0), n.spellbook, st.spellPicks.spellbook, (u) => upd("spellbook", u), "spellbook");
			else if (n.spells) this._renderSpellGroup(main, n.mode === "known" ? "New spells known" : "New prepared spells", fresh.filter(sp => sp.level > 0), n.spells, st.spellPicks.spells, (u) => upd("spells", u), "spells");
			const all = await this._data.pGetSpells();
			const shownLists = new Set();
			for (const g of this._getExtraSpellGroups()) {
				this._renderSpellListChoice(main, g, shownLists);
				this._renderSpellGroup(main, g.label, this._filterSpellsByChoose(all, g.filter).filter(sp => !known.has(uidOf(sp))), g.count, st.spellPicks[g.id] || [], (u) => upd(g.id, u), g.id);
			}
			if (this._canSwapSpell) {
				this._renderSwap(main, {
					title: "Swap a spell (optional)",
					hint: "When you gain a level you may replace one spell you know with another from your class list.",
					outKey: "swapOut",
					inKey: "swapIn",
					existing: this._existingSpellRefs(sp => sp.level > 0),
					pool: fresh.filter(sp => sp.level > 0),
				});
			}
			if (this._canSwapCantrip) {
				this._renderSwap(main, {
					title: "Swap a cantrip (optional)",
					hint: "When you gain a level you may replace one cantrip with another from your class list.",
					outKey: "cantripOut",
					inKey: "cantripIn",
					existing: this._existingSpellRefs(sp => sp.level === 0),
					pool: fresh.filter(sp => sp.level === 0),
				});
			}
		});
	}

	_renderSwap (main, {title, hint, outKey, inKey, existing, pool}) {
		if ((this._spellPart === "cantrips") !== (outKey === "cantripOut")) return;
		const st = this._state;
		const sec = h("section", {class: "cb__feature-choice"});
		main.appendChild(sec);
		sec.appendChild(h("h3", {class: "cb__subhead"}, title));
		sec.appendChild(h("p", {class: "cb__muted"}, hint));
		sec.appendChild(h("label", {class: "cb__eq-placeholder"}, h("span", {}, "Replace"),
			h("select", {class: "form-control", onChange: (e) => this._set({[outKey]: e.target.value || null, spellPicks: {...st.spellPicks, [inKey]: []}})},
				h("option", {value: ""}, "Keep all my spells"),
				existing.map(ref => h("option", {value: ref, selected: st[outKey] === ref}, String(ref).split("|")[0])))));
		if (st[outKey]) {
			this._renderSpellGroup(sec, `Replacement for ${String(st[outKey]).split("|")[0]}`, pool, 1, st.spellPicks[inKey] || [], (u) => this._set({spellPicks: {...this._state.spellPicks, [inKey]: u}}), inKey);
		}
	}

	/* -------------------------------------------- step: review */

	_renderStep_lu_review (main) {
		const err = this._validate("lu_review");
		main.appendChild(h("div", {class: `cb__notice ${err ? "cb__notice--warn" : "cb__notice--ok"}`}, err ? `Almost there: ${err}` : "Ready! Review the changes below."));
		const holder = h("div", {class: "cb__review"}, h("div", {class: "cb__muted"}, "Building your sheet…"));
		main.appendChild(holder);
		this._pBuildCharacter().then(updated => {
			holder.innerHTML = "";
			const before = this._character;
			const rows = [
				["Level", totalLevel(before), totalLevel(updated)],
				["Classes", (before.class || []).map(c => `${c.name} ${c.level}`).join(" / "), (updated.class || []).map(c => `${c.name} ${c.level}${c.subclass?.name ? ` (${c.subclass.name})` : ""}`).join(" / ")],
				["Max HP", before.hp?.max, updated.hp?.max],
				["Proficiency", before.proficiencyBonus, updated.proficiencyBonus],
				...R().ABILITIES.filter(ab => before[ab] !== updated[ab]).map(ab => [R().ABILITY_NAMES[ab], before[ab], updated[ab]]),
			];
			const slotsBefore = Object.entries(before.spells?.levels || {}).filter(([, v]) => v.maxSlots).map(([k, v]) => `${k}:${v.maxSlots}`).join(" ");
			const slotsAfter = Object.entries(updated.spells?.levels || {}).filter(([, v]) => v.maxSlots).map(([k, v]) => `${k}:${v.maxSlots}`).join(" ");
			if (slotsBefore !== slotsAfter) rows.push(["Spell slots", slotsBefore || "—", slotsAfter]);
			holder.appendChild(h("table", {class: "cb__progression cb__diff"},
				h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "Before"), h("th", {}, "After"))),
				h("tbody", {}, rows.map(([k, a, b]) => h("tr", {class: String(a) !== String(b) ? "cb__progression-row--now" : ""}, h("td", {}, k), h("td", {}, String(a ?? "—")), h("td", {}, String(b ?? "—")))))));
			holder.appendChild(h("p", {class: "cb__muted"}, "Save to apply these changes — you'll be taken to the updated character sheet."));
		});
	}

	/* -------------------------------------------- build */

	async _pBuildCharacter () {
		if (this._mode === "spells") return this._pBuildSpellsEdit();
		if (this._mode === "details") return this._pBuildDetailsEdit();
		if (this._mode === "subclass") return this._pBuildSubclassEdit();
		const t = this.target;
		const ch = MiscUtil.copyFast(this._character);
		const sc = this.scores;
		const level = totalLevel(ch) + 1;
		const prof = R().profBonus(level);

		// Class entry
		if (t.isNew) {
			const entry = {name: t.cls.name, source: t.cls.source, level: 1, hitDie: `d${R().getHitDieFaces(t.cls)}`, currentHitDice: 1};
			if (t.subclass) entry.subclass = {name: t.subclass.name, shortName: t.subclass.shortName || t.subclass.name, source: t.subclass.source, ...(this._state.subSubclass ? {subSubclass: this._state.subSubclass} : {})};
			ch.class.push(entry);
			const mc = R().getMulticlassProficiencies(t.cls);
			ch.bonusProficiencies = [...new Set([...(ch.bonusProficiencies || []), ...mc.armor.map(a => a === "shield" ? "shields" : `${a} armor`), ...mc.weapons.map(w => /weapon/.test(w) ? w : `${w} weapons`)])];
			if (mc.tools.length) ch.toolProficiencies = [...new Set([...(ch.toolProficiencies || []), ...mc.tools])];
		} else {
			const entry = ch.class[t.entryIx];
			entry.level += 1;
			entry.currentHitDice = (Number(entry.currentHitDice) || entry.level - 1) + 1;
			if (!entry.subclass && t.subclass) entry.subclass = {name: t.subclass.name, shortName: t.subclass.shortName || t.subclass.name, source: t.subclass.source};
			if (entry.subclass && this._state.subSubclass) entry.subclass.subSubclass = this._state.subSubclass;
		}

		// Scores, HP, proficiency
		for (const ab of R().ABILITIES) ch[ab] = sc[ab];
		const gain = this._hpGain() || 0;
		ch.hp = {...(ch.hp || {}), max: (ch.hp?.max || 0) + gain, current: (ch.hp?.current ?? ch.hp?.max ?? 0) + gain, average: (ch.hp?.average || ch.hp?.max || 0) + gain};
		ch.hp.formula = `${(ch.class || []).map(c => `${c.level}d${String(c.hitDie || "d8").replace(/^d/, "")}`).join(" + ")} + ${R().mod(sc.con) * level}`;
		ch.proficiencyBonus = `+${prof}`;
		ch.ruleset ||= this._ruleset;

		// Skills / expertise / other proficiencies (incl. grants from features and feats gained this level)
		const grants = this._getResolvedGrants();
		ch.skillProficiencies = [...new Set([...(ch.skillProficiencies || []), ...this._state.mcSkillPicks, ...grants.skills])];
		ch.expertise = [...new Set([...(ch.expertise || []), ...this._state.expertise, ...grants.expertise])];
		if (grants.saves.length) ch.saveProficiencies = [...new Set([...(ch.saveProficiencies || []), ...grants.saves])];
		if (grants.languages.length) ch.languages = [...new Set([...(ch.languages || []), ...grants.languages])];
		if (grants.tools.length) ch.toolProficiencies = [...new Set([...(ch.toolProficiencies || []), ...grants.tools])];
		if (grants.armor.length || grants.weapons.length) ch.bonusProficiencies = [...new Set([...(ch.bonusProficiencies || []), ...grants.armor, ...grants.weapons])];
		if (grants.resist.length) ch.resist = [...new Set([...(ch.resist || []), ...grants.resist])];
		if (grants.senses.length) ch.senses = [...new Set([...(ch.senses || []), ...grants.senses])];
		const isProf = (sk) => ch.skillProficiencies.includes(sk);
		ch.passive = 10 + R().mod(sc.wis) + (isProf("perception") ? prof : 0) + (ch.expertise.includes("perception") ? prof : 0);

		// Features
		let section = (ch.entries || []).find(e => e?.type === "section" && /features/i.test(e.name || ""));
		if (!section) {
			section = {type: "section", name: "Features & Traits", entries: []};
			ch.entries = [section, ...(ch.entries || [])];
		}
		const addFeature = (f, suffix = "") => {
			const name = `${f.name}${suffix}`;
			if (!section.entries.some(e => e?.name === name)) section.entries.push({type: "entries", name, entries: MiscUtil.copyFast(f.entries || [])});
		};
		const {cls, sub} = this._gainedFeatures();
		cls.filter(f => !R().isAsiFeature(f)).forEach(f => addFeature(f));
		sub.forEach(f => addFeature(f));
		this._getChosenOptionalFeatures().forEach(of => addFeature(of));
		this._getChosenFeatureOptionEnts().forEach(f => addFeature(f));
		const feats = this._getChosenFeats();
		feats.forEach(f => addFeature(f, " (Feat)"));
		if (feats.length) ch.feats = [...(ch.feats || []), ...feats.map(f => ({name: f.name, source: f.source}))];
		if (this._state.masteries.length) ch.weaponMasteries = [...new Set([...(ch.weaponMasteries || []), ...this._state.masteries])];

		// Spells
		const spellsAll = await this._data.pGetSpells();
		const byUid = (uids) => (uids || []).map(u => spellsAll.find(sp => uidOf(sp) === u)).filter(Boolean);
		// Full-list preparers choose `preparedAll` instead of "new spells" (applied below)
		const newSpells = [...byUid(this._state.spellPicks.cantrips), ...(this._useFullPreparedList ? [] : byUid(this._state.spellPicks.spells)), ...byUid(this._state.spellPicks.spellbook),
			...this._getExtraSpellGroups().flatMap(g => byUid(this._state.spellPicks[g.id])),
			// Domain/oath spells at this class level (and the full list so far if the subclass was just chosen),
			// plus racial spells unlocked at this character level
			...await this._pResolveSpellRefs([
				...(t.subclass && !t.hadSubclass
					? Array.from({length: t.newLevel}, (_, i) => R().getFixedAdditionalSpells(t.subclass, i + 1, this._getSubclassOption())).flat()
					: R().getFixedAdditionalSpells(t.subclass, t.newLevel, this._getSubclassOption())),
				...R().getFixedAdditionalSpells(this.race, level),
			])];
		const entries = (ch.class || []).map(c => {
			const cEnt = this._resolveClass(c);
			return {cls: cEnt, subclass: this._resolveSubclass(cEnt, c.subclass) || (c.name === t.cls.name ? t.subclass : null), level: c.level};
		});
		const {slots, pact} = R().getCharacterSpellSlots(entries, this._ruleset);
		const isCaster = entries.some(e => R().getCasterInfo(e.cls, e.subclass)) || newSpells.length || ch.spells;
		if (isCaster) {
			ch.spells ||= {levels: {}};
			ch.spells.levels ||= {};
			const caster = entries.map(e => R().getCasterInfo(e.cls, e.subclass)).find(Boolean);
			if (caster && !ch.spells.spellcastingAbility) {
				ch.spells.spellcastingAbility = caster.ability;
				ch.spells.casterProgression = caster.progression;
			}
			const ab = ch.spells.spellcastingAbility || caster?.ability;
			if (ab) {
				ch.spells.dc = 8 + prof + R().mod(sc[ab]);
				ch.spells.attackBonus = prof + R().mod(sc[ab]);
			}
			// Swaps: drop the replaced spell/cantrip (the replacement is added with the new spells below)
			for (const outRef of [this._state.swapOut, this._state.cantripOut].filter(Boolean)) {
				for (const lvl of Object.values(ch.spells.levels)) lvl.spells = (lvl.spells || []).filter(r => r !== outRef);
			}
			newSpells.push(...byUid(this._state.spellPicks.swapIn), ...byUid(this._state.spellPicks.cantripIn));
			if (this._useFullPreparedList && this._state.preparedAll) {
				const ctx = this._getSpellCtx();
				const n = this._getCtxSpellCounts(ctx);
				if (n.spellbook) {
					// Book keeps everything (plus additions, added below); prepared list replaced
					ch.spells.prepared = byUid(this._state.preparedAll).map(sp => `${sp.name}|${sp.source}`);
				} else {
					await this._pApplyManagedSpells(ch, ctx, {leveled: this._state.preparedAll});
				}
			}
			for (const sp of newSpells) {
				const k = String(sp.level);
				const lvl = (ch.spells.levels[k] ||= {spells: []});
				lvl.spells ||= [];
				const ref = `${sp.name}|${sp.source}`;
				if (!lvl.spells.includes(ref)) lvl.spells.push(ref);
			}
			// Slots: leveled slots from the (multi)class table; pact slots override their level's count
			for (let i = 1; i <= 9; i++) {
				const k = String(i);
				const n = slots[i - 1] || 0;
				if (n || ch.spells.levels[k]) {
					const lvl = (ch.spells.levels[k] ||= {spells: []});
					const prevMax = Number(lvl.maxSlots) || 0;
					lvl.maxSlots = n;
					lvl.slotsRemaining = Math.max(0, (Number(lvl.slotsRemaining ?? prevMax)) + (n - prevMax));
				}
			}
			if (pact) {
				const lvl = (ch.spells.levels[String(pact.level)] ||= {spells: []});
				lvl.maxSlots = (slots[pact.level - 1] || 0) + pact.count;
				lvl.slotsRemaining = lvl.maxSlots;
				ch.spells.pactMagic = true;
			}
		}

		// AC only changes automatically if it's ability-based (unarmored)
		const acEntry = ch.ac?.[0];
		if (acEntry && (acEntry.from || []).some(f => /unarmored/i.test(f))) {
			const recalced = R().computeAc({scores: sc, classNames: (ch.class || []).map(c => c.name)});
			ch.ac = [{ac: recalced.ac, from: recalced.from}];
		}
		// Class resources (Rage, Ki/Focus, Channel Divinity…): new maximums for this level, new ones added
		ch.customTrackers = R().mergeClassResources(ch.customTrackers, R().getClassResources(ch.class, {scores: sc, isModern: this._isModern}), ch.dismissedTrackers);
		if (!ch.customTrackers.length) delete ch.customTrackers;
		return ch;
	}

	async _pBuildSpellsEdit () {
		const ch = MiscUtil.copyFast(this._character);
		const ctx = this._getSpellCtx();
		if (!ctx) return ch;
		const opt = this._getSubclassOption(); // chosen, or inferred from the spells the sheet already has
		if (opt) {
			const entry = (ch.class || []).find(e => e.name === ctx.cls.name);
			if (entry?.subclass && !entry.subclass.subSubclass) entry.subclass.subSubclass = opt;
			if (entry?.subclass && this._state.subSubclass) entry.subclass.subSubclass = this._state.subSubclass;
		}
		this._initManagedSpellPicks();
		const n = this._getCtxSpellCounts(ctx);
		const sp = this._state.spellPicks;
		if (n.spellbook) await this._pApplyManagedSpells(ch, ctx, {cantrips: sp.cantrips, leveled: sp.spellbook, prepared: (sp.spells || []).filter(u => (sp.spellbook || []).includes(u))});
		else await this._pApplyManagedSpells(ch, ctx, {cantrips: sp.cantrips, leveled: sp.spells});
		await this._pApplyGrantedSpells(ch, ctx);
		return ch;
	}

	_pBuildDetailsEdit () {
		const ch = MiscUtil.copyFast(this._sheet || this._character);
		this._cleanSheet(ch);
		// Class resources follow the sheet automatically (e.g. Bardic Inspiration uses after a Charisma change);
		// ones the player removed stay removed
		const scores = Object.fromEntries(R().ABILITIES.map(ab => [ab, Number(ch[ab]) || 10]));
		ch.customTrackers = R().mergeClassResources(ch.customTrackers, R().getClassResources(ch.class || [], {scores, isModern: this._isModern}), ch.dismissedTrackers);
		if (!ch.customTrackers.length) delete ch.customTrackers;
		const d = this._state.details || {};
		if (this._state.alignment) ch.alignment = this._state.alignment;
		const personality = [];
		if (d.personality) personality.push({type: "entries", name: "Personality Traits", entries: [d.personality]});
		if (d.ideals) personality.push({type: "entries", name: "Ideals", entries: [d.ideals]});
		if (d.bonds) personality.push({type: "entries", name: "Bonds", entries: [d.bonds]});
		if (d.flaws) personality.push({type: "entries", name: "Flaws", entries: [d.flaws]});
		if (d.backstory) personality.push({type: "entries", name: "Backstory", entries: d.backstory.split(/\n{2,}/).filter(Boolean)});
		ch.entries = (ch.entries || []).filter(e => !(e?.type === "section" && /personality/i.test(e.name || "")));
		if (personality.length) ch.entries.push({type: "section", name: "Background & Personality", entries: personality});
		ch.fluff = {...(ch.fluff || {}), entries: d.appearance ? d.appearance.split(/\n{2,}/).filter(Boolean) : []};
		return Promise.resolve(ch);
	}

	async _pFinish () {
		const btn = this._root.querySelector(".cb__btn-finish");
		if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
		try {
			const updated = await this._pBuildCharacter();
			const res = await this._onSave(updated);
			if (!res?.ok && btn) { btn.disabled = false; btn.textContent = this._finishLabel; }
		} catch (e) {
			console.error(e);
			JqueryUtil.doToast({type: "danger", content: `Couldn't level up: ${e.message}`});
			if (btn) { btn.disabled = false; btn.textContent = this._finishLabel; }
		}
	}

	_cancel () {
		this._onCancel?.();
	}

	get _firstStepBackLabel () { return this._onSwitchMode ? "\u2190 Edit menu" : "\u2190 Back to sheet"; }

	_exitFromFirstStep () {
		if (this._onSwitchMode) this._onSwitchMode("home");
		else this._cancel();
	}

	/* -------------------------------------------- unsaved changes */

	/** State that reflects the player's edits (not navigation or view settings). */
	_getEditSnapshot () {
		const {step, bookScope, _spellsInit, showAllSpells, ...rest} = this._state;
		return JSON.stringify([rest, this._sheet || null]);
	}

	_render () {
		super._render();
		// The clean baseline is taken after the first full render (which fills in defaults and current spells)
		if (this._data && this._cleanSnapshot == null) this._cleanSnapshot = this._getEditSnapshot();
	}

	/** True if the player changed anything since the editor opened. */
	isDirty () {
		return this._cleanSnapshot != null && this._getEditSnapshot() !== this._cleanSnapshot;
	}

	_getSubclassOptionsForAuto () { return this._getSubclassOptions(this.target.cls); }

	async _pAutoFillSpells () {
		await super._pAutoFillSpells();
		if (!this._useFullPreparedList) return;
		this._initManagedSpellPicks();
		const ctx = this._getSpellCtx();
		const n = this._getCtxSpellCounts(ctx);
		const maxLvl = Math.max(1, R().getMaxSpellLevel(ctx.cls, ctx.level, ctx.subclass));
		const always = this._alwaysPreparedNames(ctx);
		const book = n.spellbook ? new Set([...this._getManagedSheetSpells(ctx).leveled, ...(this._state.spellPicks.spellbook || [])]) : null;
		const pool = (await this._pGetSpellPool({cls: ctx.cls, subclass: ctx.subclass, classLevel: ctx.level, maxLvl})).filter(sp => sp.level > 0 && !always.has(sp.name.toLowerCase()) && (!book || book.has(uidOf(sp))));
		const cur = [...(this._state.preparedAll || [])].filter(u => pool.some(sp => uidOf(sp) === u));
		// (getSpellCounts().spells is the total you can prepare at this level)
		for (const sp of R().rankSpells(pool)) { if (cur.length >= n.spells) break; if (!cur.includes(uidOf(sp))) cur.push(uidOf(sp)); }
		cur.splice(n.spells);
		this._set({preparedAll: cur}, {rerender: false});
	}

	/* -------------------------------------------- grants (features + feats) at this level */

	_getGrantFeatures () {
		const {cls, sub} = this._gainedFeatures();
		const t = this.target;
		// A subclass chosen now (late) also brings the features it had at earlier levels? No — only this level's.
		return [...cls, ...sub, ...this._getChosenFeatureOptionEnts()].filter(f => !(t?.hadSubclass === false && f.gainSubclassFeature));
	}

	get _benefitsTitle () { return "New proficiencies & feat benefits"; }

	_getBenefitGroups () {
		const groups = [...this._getFeatGrantInfo().groups];
		const bag = this._getFeatureGrantBag();
		const allLangs = [...R().getStandardLanguages(this._ruleset), ...R().EXOTIC_LANGUAGES];
		const allTools = [...R().ARTISAN_TOOLS, ...R().GAMING_SETS, ...R().MUSICAL_INSTRUMENTS, ...R().OTHER_TOOLS];
		bag.skillChoices.forEach(g => groups.push({...g, label: `${g.label}: skill proficiency${g.expertiseOnChosen ? " (with expertise)" : ""}`}));
		bag.languageChoices.forEach(g => groups.push({...g, kind: "language", label: `${g.label}: language`, from: allLangs.filter(l => !(this._character.languages || []).includes(l))}));
		bag.toolChoices.forEach(g => groups.push({...g, kind: "tool", label: `${g.label}: tool proficiency`, from: allTools}));
		return groups;
	}

	_getProficientSkillsForExpertise () {
		return [...new Set([...(this._character.skillProficiencies || []), ...this._state.mcSkillPicks])].filter(s => !(this._character.expertise || []).includes(s));
	}

	_getCurrentSaves () { return this._character.saveProficiencies || []; }

	_isFeatAbilityHandledElsewhere (f) { return this._state.asiMode === "feat" && uidOf(f) === this._state.asiFeat; }

	/** Recommended ASI: +2 to the top-priority ability with an even score ≤ 18, else +1 to two odd scores. */
	_autoFillAsi (patch) {
		if (!this._hasAsi) return;
		const st = this._state;
		if (st.asiMode === "feat" && st.asiFeat) return;
		const prio = R().getAbilityPriority(this.target.cls);
		const base = this._baseScores;
		const plus2 = prio.find(ab => base[ab] <= 18 && base[ab] % 2 === 0);
		if (plus2 && prio.indexOf(plus2) <= 1) {
			Object.assign(patch, {asiMode: "asi", asiSplit: "2", asiPicks: [plus2]});
		} else {
			// Odd scores gain a modifier from +1: round up the two most important odd scores
			const odds = prio.filter(ab => base[ab] < 20 && base[ab] % 2 === 1).slice(0, 2);
			const two = [...odds, ...prio.filter(ab => base[ab] < 20 && !odds.includes(ab))].slice(0, 2);
			Object.assign(patch, {asiMode: "asi", asiSplit: "11", asiPicks: two});
		}
	}
}

globalThis.CharacterLevelUpApp = CharacterLevelUpApp;
