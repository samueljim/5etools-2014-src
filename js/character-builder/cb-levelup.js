/**
 * Level-up flow for an existing character, in the same guided style as the builder.
 * Steps: Class → Hit Points → What's New → Choices → Spells → Review. Only the steps a level needs are shown.
 */
import {CharacterBuilderApp, h, renderEntriesBlock, renderStatsBlock, renderTags, uidOf, srcAbv} from "./cb-app.js";
import {CbData} from "./cb-data.js";
import {RenderFeats} from "../render-feats.js";
import {RenderOptionalFeatures} from "../render-optionalfeatures.js";

const R = () => globalThis.CbRules;

const LU_STEPS = [
	{id: "lu_class", label: "Class"},
	{id: "lu_hp", label: "Hit Points"},
	{id: "lu_new", label: "What's New"},
	{id: "lu_choices", label: "Choices"},
	{id: "lu_spells", label: "Spells"},
	{id: "lu_review", label: "Review"},
];

const totalLevel = (ch) => (ch.class || []).reduce((s, c) => s + (Number(c.level) || 0), 0);

export class CharacterLevelUpApp extends CharacterBuilderApp {
	/**
	 * @param opts.character existing character JSON
	 * @param opts.onSave async (updatedCharacter) => {ok}
	 */
	constructor (opts) {
		const ruleset = globalThis.CharacterRuleset.getForCharacter(opts.character);
		super({...opts, ruleset, owner: opts.character.source});
		this._character = MiscUtil.copyFast(opts.character);
		this._state = this._getInitialState();
	}

	get _title () { return `Level up ${this._character.name}`; }

	get _finishLabel () { return `Reach level ${totalLevel(this._character) + 1}`; }

	get _isNameEditable () { return false; }

	_getInitialState () {
		return {
			v: 1,
			step: "lu_class",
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
		this._data.pGetSpells();
		this._render();
	}

	/** Class entity for a character class entry (exact source first, so 2014 characters keep 2014 rules). */
	_resolveClass (entry) {
		return (this._raw.class || []).find(c => c.name === entry.name && c.source === entry.source)
			|| this._data.classes.find(c => c.name === entry.name)
			|| null;
	}

	_resolveSubclass (cls, sub) {
		if (!cls || !sub) return null;
		return (this._raw.subclass || []).find(sc => sc.className === cls.name && (sc.classSource || "PHB") === cls.source
			&& (sc.shortName === sub.shortName || sc.name === sub.name) && (!sub.source || sc.source === sub.source))
			|| (this._raw.subclass || []).find(sc => sc.className === cls.name && (sc.shortName === sub.shortName || sc.name === sub.name))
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
			const pickedSub = !existingSub && this._state.subclass ? (this._raw.subclass || []).find(sc => uidOf(sc) === this._state.subclass) : null;
			return {cls, entryIx: ix, isNew: false, oldLevel: entry.level, newLevel: entry.level + 1, subclass: existingSub || pickedSub, hadSubclass: !!existingSub};
		}
		const cls = this._data.find("classes", t.replace(/^new:/, ""));
		const pickedSub = this._state.subclass ? (this._raw.subclass || []).find(sc => uidOf(sc) === this._state.subclass) : null;
		return {cls, entryIx: -1, isNew: true, oldLevel: 0, newLevel: 1, subclass: pickedSub, hadSubclass: false};
	}

	get cls () { return this.target?.cls || null; }

	get subclass () { return this.target?.subclass || null; }

	get race () { return this._data.races.find(r => r.name === this._character.race?.name && r.source === this._character.race?.source) || null; }

	get background () { return this._data.backgrounds.find(b => b.name === this._character.background?.name) || null; }

	get _needsSubclass () {
		const t = this.target;
		return !!t?.cls && !t.hadSubclass && t.newLevel === R().getSubclassLevel(t.cls) && this._getSubclassOptions(t.cls).length > 0;
	}

	_getSubclassOptions (cls) {
		const seen = new Set();
		return (this._raw.subclass || []).filter(sc => sc.className === cls.name && (sc.classSource || "PHB") === cls.source)
			.filter(sc => { const k = `${sc.name}|${sc.source}`; if (seen.has(k)) return false; seen.add(k); return true; })
			.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
	}

	_gainedFeatures () {
		const t = this.target;
		if (!t?.cls) return {cls: [], sub: []};
		return {
			cls: R().getClassFeaturesAtLevel(t.cls, t.newLevel).filter(f => !f.gainSubclassFeature || !t.subclass),
			sub: t.subclass ? R().getSubclassFeaturesAtLevel(t.subclass, t.newLevel) : [],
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
		if (this._needsSubclass) out.push({id: "subclass", kind: "subclass", label: t.cls.subclassTitle || "Subclass", count: 1});
		for (const src of [t.cls, t.subclass].filter(Boolean)) {
			R().getOptionalFeatureGrants(src, t.newLevel).forEach((g, i) => out.push({id: `optf:${src.name}:${i}`, kind: "optionalfeature", label: g.name, count: g.count, featureType: g.featureType}));
			R().getFeatGrants(src, t.newLevel).forEach((g, i) => out.push({id: `featp:${src.name}:${i}`, kind: "feat", label: g.name, count: g.count, category: g.category}));
		}
		const {cls, sub} = this._gainedFeatures();
		[...cls, ...sub].forEach(f => {
			R().findFeatureOptionBlocks(f).forEach((blk, i) => out.push({id: `fopt:${f.name}:${i}`, kind: "featureOption", label: f.name, count: blk.count, options: blk.options}));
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

	get _isSpellStepNeeded () {
		const n = this.spellCounts;
		return !!(n.cantrips || n.spells || n.spellbook || this._getExtraSpellGroups().length || this._canSwapSpell || this._canSwapCantrip);
	}

	/** 2014 known casters and 2024 "change on level" casters may replace one spell when they level up. */
	get _canSwapSpell () {
		const c = this.cls;
		if (!c || this.target?.isNew) return false;
		return (!!c.spellsKnownProgression || c.preparedSpellsChange === "level") && this._existingSpellRefs(sp => sp.level > 0).length > 0;
	}

	/** 2024: any caster may replace one cantrip when gaining a level. */
	get _canSwapCantrip () {
		const c = this.cls;
		return !!c && !this.target?.isNew && this._isModern && !!c.cantripProgression && this._existingSpellRefs(sp => sp.level === 0).length > 0;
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
		const groups = [];
		const fromAdditional = (ent, label) => {
			const blk = ent?.additionalSpells?.[0];
			if (!blk) return;
			const walk = (obj, prefix) => {
				for (const [k, v] of Object.entries(obj || {})) {
					if (Array.isArray(v)) v.forEach((it, i) => { if (it && typeof it === "object" && it.choose) groups.push({id: `${label}:${prefix}${k}:${i}`, label, filter: it.choose, count: it.count || 1}); });
					else if (v && typeof v === "object") walk(v, `${prefix}${k}.`);
				}
			};
			walk(blk, "");
		};
		this._getChosenFeats().forEach(f => fromAdditional(f, f.name));
		return groups;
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
		return LU_STEPS.filter(s => {
			if (s.id === "lu_choices") return !this.cls || this._hasAsi || this._getFeatureChoicesSafe().length > 0 || this._getBenefitGroups().length > 0;
			if (s.id === "lu_spells") return !this.cls || this._isSpellStepNeeded;
			return true;
		});
	}

	_stepLabel (s) { return s.label; }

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
					if (ch.kind === "subclass" && !st.subclass) return `Choose your ${ch.label}`;
					if (ch.kind === "optionalfeature" && (st.optFeaturePicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "feat" && (st.featPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "featureOption" && (st.featureOptionPicks[ch.id] || []).length < ch.count) return `${ch.label}: choose ${ch.count}`;
					if (ch.kind === "mastery" && st.masteries.length < ch.count) return `Weapon Mastery: choose ${ch.count}`;
					if (ch.kind === "expertise" && st.expertise.length < ch.count) return `Expertise: choose ${ch.count}`;
					if (ch.kind === "mcskills" && st.mcSkillPicks.length < ch.count) return `Choose ${ch.count} skill`;
				}
				return this._validateFeatBenefits();
			}
			case "lu_spells": {
				const n = this.spellCounts;
				const sp = st.spellPicks;
				if ((sp.cantrips || []).length < n.cantrips) return `Choose ${n.cantrips} new cantrip${n.cantrips === 1 ? "" : "s"}`;
				if (n.spellbook && (sp.spellbook || []).length < n.spellbook) return `Add ${n.spellbook} spells to your spellbook`;
				if (!n.spellbook && (sp.spells || []).length < n.spells) return `Choose ${n.spells} new spell${n.spells === 1 ? "" : "s"}`;
				for (const g of this._getExtraSpellGroups()) if ((sp[g.id] || []).length < g.count) return `${g.label}: choose ${g.count}`;
				if (st.swapOut && !(sp.swapIn || []).length) return "Choose the spell that replaces the one you're swapping out";
				if (st.cantripOut && !(sp.cantripIn || []).length) return "Choose the cantrip that replaces the one you're swapping out";
				return null;
			}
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
		const ch = this._character;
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
		const bonus = R().getHpBonusPerLevel({race: this.race, feats: [...this._getChosenFeats(), ...(this._character.feats || [])], features: this._gainedFeatures().sub});
		const conMod = R().mod(this.scores.con);
		// Raising Constitution also raises HP for every previous level
		const retroCon = (R().mod(this.scores.con) - R().mod(this._baseScores.con)) * totalLevel(this._character);
		const faces = R().getHitDieFaces(t.cls);
		const die = this._state.hpMethod === "roll" ? this._state.hpRoll : Math.floor(faces / 2) + 1;
		if (die == null) return null;
		return Math.max(1, die + conMod) + bonus + retroCon;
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
			grid.appendChild(h("button", {class: `cb__card ${st.target === id ? "cb__card--selected" : ""}`, disabled: next > 20, onClick: () => this._set({target: id, subclass: null, asiPicks: [], asiFeat: null, optFeaturePicks: {}, featPicks: {}, featureOptionPicks: {}, spellPicks: {cantrips: [], spells: [], spellbook: []}, masteries: [], expertise: []})},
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
			onChange: ([uid]) => this._set({target: `new:${uid}`, subclass: null, asiPicks: [], asiFeat: null, optFeaturePicks: {}, featPicks: {}, featureOptionPicks: {}, spellPicks: {cantrips: [], spells: [], spellbook: []}, masteries: [], expertise: [], mcSkillPicks: []}),
		});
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
			if (ch.kind === "subclass") {
				this._renderPicker(sec, {
					items: this._getSubclassOptions(t.cls),
					scopeKey: "subclass",
					selected: st.subclass ? [st.subclass] : [],
					card: (sc) => ({subtitle: R().getSubclassFeaturesAtLevel(sc, t.newLevel).map(f => f.name).filter(n => n !== sc.name).slice(0, 3).join(", ")}),
					detail: (sc) => this._renderSubclassDetailAt(sc, t.newLevel),
					onChange: ([uid]) => this._set({subclass: uid}),
				});
			} else if (ch.kind === "optionalfeature") {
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
				const opts = ch.options.map(o => {
					const [name] = String(o.classFeature || o.subclassFeature || o.optionalfeature || "").split("|");
					return this._findClassFeatureByName(name) || {name, source: t.cls.source, entries: []};
				});
				this._renderPicker(sec, {
					items: opts,
					max: ch.count,
					selected: st.featureOptionPicks[ch.id] || [],
					card: () => ({}),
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

	/* -------------------------------------------- step: spells */

	_renderStep_lu_spells (main) {
		const st = this._state;
		const t = this.target;
		const n = this.spellCounts;
		const maxLvl = Math.max(1, R().getMaxSpellLevel(t.cls, t.newLevel, t.subclass));
		main.appendChild(h("p", {class: "cb__lead"}, n.spellbook
			? `Add ${n.spellbook} spells of up to level ${maxLvl} to your spellbook.`
			: n.mode === "prepared"
				? `You can now prepare ${n.totalPrepared} spells (up to level ${maxLvl}). Pick ${n.spells || "any"} new ones — you can change prepared spells after a long rest.`
				: `Learn ${n.spells} new spell${n.spells === 1 ? "" : "s"} of up to level ${maxLvl}.`));
		const holder = h("div", {class: "cb__muted"}, "Loading spells…");
		main.appendChild(holder);
		const known = this._existingSpellUids();
		this._data.pGetClassSpells(t.cls, maxLvl).then(async list => {
			holder.remove();
			const fresh = list.filter(sp => !known.has(uidOf(sp)));
			const upd = (key, uids) => this._set({spellPicks: {...this._state.spellPicks, [key]: uids}});
			if (n.cantrips) this._renderSpellGroup(main, "New cantrips", fresh.filter(sp => sp.level === 0), n.cantrips, st.spellPicks.cantrips, (u) => upd("cantrips", u), "cantrips");
			if (n.spellbook) this._renderSpellGroup(main, "Spellbook additions", fresh.filter(sp => sp.level > 0), n.spellbook, st.spellPicks.spellbook, (u) => upd("spellbook", u), "spellbook");
			else if (n.spells) this._renderSpellGroup(main, n.mode === "known" ? "New spells known" : "New prepared spells", fresh.filter(sp => sp.level > 0), n.spells, st.spellPicks.spells, (u) => upd("spells", u), "spells");
			for (const g of this._getExtraSpellGroups()) {
				const items = this._filterSpellsByChoose(await this._data.pGetSpells(), g.filter).filter(sp => !known.has(uidOf(sp)));
				this._renderSpellGroup(main, g.label, items, g.count, st.spellPicks[g.id] || [], (u) => upd(g.id, u), g.id);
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
			try {
				const fn = Renderer.hover.getFnRenderCompact(UrlUtil.PG_CHARACTERS, {isStatic: true});
				const tbl = h("table", {class: "ve-w-100 stats cb-stats"});
				const rendered = fn(updated, {isStatic: true});
				if (rendered instanceof Node) tbl.appendChild(rendered); else tbl.innerHTML = String(rendered);
				holder.appendChild(tbl);
			} catch (e) { /* preview is best-effort */ }
		});
	}

	/* -------------------------------------------- build */

	async _pBuildCharacter () {
		const t = this.target;
		const ch = MiscUtil.copyFast(this._character);
		const sc = this.scores;
		const level = totalLevel(ch) + 1;
		const prof = R().profBonus(level);

		// Class entry
		if (t.isNew) {
			const entry = {name: t.cls.name, source: t.cls.source, level: 1, hitDie: `d${R().getHitDieFaces(t.cls)}`, currentHitDice: 1};
			if (t.subclass) entry.subclass = {name: t.subclass.name, shortName: t.subclass.shortName || t.subclass.name, source: t.subclass.source};
			ch.class.push(entry);
			const mc = R().getMulticlassProficiencies(t.cls);
			ch.bonusProficiencies = [...new Set([...(ch.bonusProficiencies || []), ...mc.armor.map(a => a === "shield" ? "shields" : `${a} armor`), ...mc.weapons.map(w => /weapon/.test(w) ? w : `${w} weapons`)])];
			if (mc.tools.length) ch.toolProficiencies = [...new Set([...(ch.toolProficiencies || []), ...mc.tools])];
		} else {
			const entry = ch.class[t.entryIx];
			entry.level += 1;
			entry.currentHitDice = (Number(entry.currentHitDice) || entry.level - 1) + 1;
			if (!entry.subclass && t.subclass) entry.subclass = {name: t.subclass.name, shortName: t.subclass.shortName || t.subclass.name, source: t.subclass.source};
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
		if (t.subclass && !t.hadSubclass && t.newLevel > 1) R().getSubclassFeaturesAtLevel(t.subclass, t.newLevel).forEach(f => addFeature(f));
		this._getChosenOptionalFeatures().forEach(of => addFeature(of));
		Object.entries(this._state.featureOptionPicks).forEach(([, uids]) => uids.forEach(u => { const f = this._findClassFeatureByName(String(u).split("|")[0]); if (f) addFeature(f); }));
		const feats = this._getChosenFeats();
		feats.forEach(f => addFeature(f, " (Feat)"));
		if (feats.length) ch.feats = [...(ch.feats || []), ...feats.map(f => ({name: f.name, source: f.source}))];
		if (this._state.masteries.length) ch.weaponMasteries = [...new Set([...(ch.weaponMasteries || []), ...this._state.masteries])];

		// Spells
		const spellsAll = await this._data.pGetSpells();
		const byUid = (uids) => (uids || []).map(u => spellsAll.find(sp => uidOf(sp) === u)).filter(Boolean);
		const newSpells = [...byUid(this._state.spellPicks.cantrips), ...byUid(this._state.spellPicks.spells), ...byUid(this._state.spellPicks.spellbook),
			...this._getExtraSpellGroups().flatMap(g => byUid(this._state.spellPicks[g.id])),
			// Domain/oath spells at this class level (and the full list so far if the subclass was just chosen),
			// plus racial spells unlocked at this character level
			...await this._pResolveSpellRefs([
				...(t.subclass && !t.hadSubclass
					? Array.from({length: t.newLevel}, (_, i) => R().getFixedAdditionalSpells(t.subclass, i + 1)).flat()
					: R().getFixedAdditionalSpells(t.subclass, t.newLevel)),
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
		return ch;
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

	_getSubclassOptionsForAuto () { return this._getSubclassOptions(this.target.cls); }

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
