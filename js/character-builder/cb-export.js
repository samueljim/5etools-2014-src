/**
 * Turn resolved builder choices into the character JSON format rendered by the character sheet
 * (render.js / characters page). Field shapes match characters saved by the editor.
 */

const R = () => globalThis.CbRules;

const tagItem = (it) => `{@item ${it.name}|${String(it.source).toLowerCase()}}`;
const spellRef = (sp) => `${sp.name}|${sp.source}`;
const featureEntry = (f, {nameSuffix = ""} = {}) => ({type: "entries", name: `${f.name}${nameSuffix}`, entries: MiscUtil.copyFast(f.entries || [])});

export class CbExport {
	/**
	 * @param b Resolved build: {ruleset, name, owner, alignment, race, cls, subclass, background, scores, saves,
	 *   skills, expertise, languages, tools, armorProfs, weaponProfs, feats, optionalFeatures, chosenFeatureOptions,
	 *   masteries, spells: {cantrips, spells, spellbook, extra}, equipment: [{item?, name?, quantity}], goldGp,
	 *   details: {personality, ideals, bonds, flaws, appearance, backstory}, level, hpMax, classFeatures, subclassFeatures}
	 */
	static toCharacter (b) {
		const Rr = R();
		const level = b.level || 1;
		const prof = Rr.profBonus(level);
		const scores = b.scores;

		const armor = (b.equipment || []).map(e => e.item).find(it => it && ["LA", "MA", "HA"].includes(String(it.type || "").split("|")[0]));
		const shield = (b.equipment || []).map(e => e.item).find(it => it && String(it.type || "").split("|")[0] === "S");
		const classNames = [b.cls.name];
		const acInfo = Rr.computeAc({scores, armor, shield, classNames});

		const weaponProfs = (b.weaponProfs || []).map(w => String(w).toLowerCase());
		const isProficientWith = (it) => {
			if (!it) return false;
			if (it.weaponCategory && weaponProfs.some(w => w.startsWith(it.weaponCategory))) return true;
			return weaponProfs.some(w => w.includes(it.name.toLowerCase()));
		};
		const actions = (b.equipment || [])
			.map(e => e.item)
			.filter(it => it?.weapon || it?.dmg1)
			.filter((it, ix, arr) => arr.findIndex(o => o.name === it.name) === ix)
			.map(it => Rr.getWeaponAction(it, {scores, prof, isProficient: isProficientWith(it)}))
			.filter(Boolean);

		const passive = 10 + Rr.mod(scores.wis) + ((b.skills || []).includes("perception") ? prof : 0) + ((b.expertise || []).includes("perception") ? prof : 0);

		const speed = Rr.getSpeed(b.race);
		const senses = [];
		if (b.race?.darkvision) senses.push(`Darkvision ${b.race.darkvision} ft.`);
		if (b.race?.blindsight) senses.push(`Blindsight ${b.race.blindsight} ft.`);

		const ch = {
			name: b.name,
			source: b.owner,
			ruleset: b.ruleset,
			// The base species (the sheet looks its traits up by name), plus the chosen version and species choices
			race: {
				name: (b.raceBase || b.race).name,
				source: (b.raceBase || b.race).source,
				...(b.raceVersion ? {version: b.raceVersion} : {}),
				...(b.spellAbility ? {spellAbility: b.spellAbility} : {}),
				...(b.raceSize ? {size: b.raceSize} : {}),
			},
			class: [this._classEntry(b, level)],
			background: {name: b.background.name, source: b.background.source},
			alignment: b.alignment?.length ? b.alignment : ["N"],
			ac: [{ac: acInfo.ac, from: acInfo.from}],
			hp: {average: b.hpMax, formula: `${level}d${Rr.getHitDieFaces(b.cls)} + ${Rr.mod(scores.con) * level}`, current: b.hpMax, max: b.hpMax, temp: 0},
			size: b.raceSize || Rr.getSize(b.race),
			speed,
			str: scores.str,
			dex: scores.dex,
			con: scores.con,
			int: scores.int,
			wis: scores.wis,
			cha: scores.cha,
			passive,
			saveProficiencies: [...(b.saves || [])],
			skillProficiencies: [...new Set(b.skills || [])],
			expertise: [...new Set(b.expertise || [])],
			proficiencyBonus: `+${prof}`,
			languages: [...new Set(b.languages || [])],
			toolProficiencies: [...new Set(b.tools || [])],
			bonusProficiencies: [...new Set([...(b.armorProfs || []).map(a => `${a} armor`.replace("shield armor", "shields")), ...(b.weaponProfs || []).map(w => /weapon/.test(w) ? w : `${w} weapons`)])],
			deathSaves: {successes: 0, failures: 0},
			// Class resources (Rage, Second Wind, Arcane Recovery…) as trackers, ready for rests
			customTrackers: Rr.mergeClassResources([], Rr.getClassResources([{name: b.cls.name, level, subclass: b.subclass}], {scores, isModern: b.ruleset === "one", feats: b.feats})),
			action: actions,
			equipment: (b.equipment || []).map(e => ({name: e.item ? tagItem(e.item) : e.name, quantity: e.quantity || 1})),
			currency: {gp: Math.floor(b.goldGp || 0)},
			entries: this._entries(b, level),
			fluff: {entries: b.details?.appearance ? [b.details.appearance] : []},
		};
		(b.extraSenses || []).forEach(s => { if (!senses.some(x => x.split(" ")[0] === s.split(" ")[0])) senses.push(s); });
		if (senses.length) ch.senses = senses;
		const resist = [...new Set([...(b.race?.resist || []).filter(r => typeof r === "string"), ...(b.extraResist || [])])];
		if (resist.length) ch.resist = resist;
		for (const k of ["immune", "vulnerable", "conditionImmune"]) {
			const vals = (b.race?.[k] || []).filter(x => typeof x === "string");
			if (vals.length) ch[k] = [...new Set(vals)];
		}
		if (b.masteries?.length) ch.weaponMasteries = [...b.masteries];
		if (b.companions?.length) ch.companions = b.companions.map(c => ({...c}));
		if (b.featureChoices && Object.keys(b.featureChoices).length) ch.featureChoices = MiscUtil.copyFast(b.featureChoices);
		if (b.feats?.length) ch.feats = b.feats.map(f => ({name: f.name, source: f.source}));

		const spells = this._spells(b, level);
		if (spells) ch.spells = spells;

		return ch;
	}

	static _classEntry (b, level) {
		const out = {
			name: b.cls.name,
			source: b.cls.source,
			level,
			hitDie: `d${R().getHitDieFaces(b.cls)}`,
			currentHitDice: level,
		};
		if (b.subclass) out.subclass = {name: b.subclass.name, shortName: b.subclass.shortName || b.subclass.name, source: b.subclass.source, ...(b.subSubclass ? {subSubclass: b.subSubclass} : {})};
		return out;
	}

	static _entries (b, level) {
		const features = [];
		// Species traits
		for (const e of (b.race?.entries || [])) {
			if (e && typeof e === "object" && e.name && !R().GENERIC_RACE_ENTRIES.test(e.name)) features.push(featureEntry(e));
		}
		// Class + subclass features
		for (const f of (b.classFeatures || [])) features.push(featureEntry(f));
		for (const f of (b.subclassFeatures || [])) features.push(featureEntry(f));
		// Chosen options (fighting style, invocations, feature options)
		for (const of of (b.optionalFeatures || [])) features.push(featureEntry(of));
		for (const opt of (b.chosenFeatureOptions || [])) features.push(featureEntry(opt));
		// Feats
		for (const f of (b.feats || [])) features.push(featureEntry(f, {nameSuffix: " (Feat)"}));
		// Background feature (2014) — background entries with a "Feature:" name
		for (const e of (b.background?.entries || [])) {
			const found = this._findNamed(e, n => /^feature:/i.test(n));
			if (found) features.push(featureEntry(found));
		}
		if (b.masteries?.length) {
			features.push({type: "entries", name: "Weapon Mastery", entries: [`You can use the mastery properties of: ${b.masteries.map(m => `{@item ${m}}`).join(", ")}.`]});
		}

		const out = [{type: "section", name: "Features & Traits", entries: features}];

		const d = b.details || {};
		const personality = [];
		if (d.personality) personality.push({type: "entries", name: "Personality Traits", entries: [d.personality]});
		if (d.ideals) personality.push({type: "entries", name: "Ideals", entries: [d.ideals]});
		if (d.bonds) personality.push({type: "entries", name: "Bonds", entries: [d.bonds]});
		if (d.flaws) personality.push({type: "entries", name: "Flaws", entries: [d.flaws]});
		if (d.backstory) personality.push({type: "entries", name: "Backstory", entries: d.backstory.split(/\n{2,}/).filter(Boolean)});
		if (personality.length) out.push({type: "section", name: "Background & Personality", entries: personality});
		return out;
	}

	static _findNamed (ent, fn) {
		if (!ent || typeof ent !== "object") return null;
		if (ent.name && fn(ent.name)) return ent;
		for (const v of Object.values(ent)) {
			const arr = Array.isArray(v) ? v : (v && typeof v === "object" ? [v] : []);
			for (const it of arr) {
				const f = this._findNamed(it, fn);
				if (f) return f;
			}
		}
		return null;
	}

	static _spells (b, level) {
		const caster = R().getCasterInfo(b.cls, b.subclass);
		const s = b.spells || {};
		const hasAny = (s.cantrips?.length || s.spells?.length || s.spellbook?.length || s.extra?.length);
		if (!caster && !hasAny) return null;

		const ability = caster?.ability || b.spellAbility || "int";
		const prof = R().profBonus(level);
		const abMod = R().mod(b.scores[ability]);
		const out = {
			spellcastingAbility: ability,
			casterProgression: caster?.progression || null,
			dc: 8 + prof + abMod,
			attackBonus: prof + abMod,
			levels: {},
		};
		const add = (sp) => {
			const k = String(sp.level);
			(out.levels[k] ||= {spells: []}).spells.includes(spellRef(sp)) || out.levels[k].spells.push(spellRef(sp));
		};
		(s.cantrips || []).forEach(add);
		(s.spells || []).forEach(add);
		// Wizards: spellbook spells go on the sheet; the prepared subset is marked
		(s.spellbook || []).forEach(add);
		(s.extra || []).forEach(add);
		if (s.spellbook?.length) out.prepared = (s.spells || []).map(spellRef);

		const pact = R().getPactSlots(b.cls, level);
		if (pact) {
			const k = String(pact.level);
			(out.levels[k] ||= {spells: []}).maxSlots = pact.count;
			out.levels[k].slotsRemaining = pact.count;
			out.pactMagic = true;
		} else {
			R().getSpellSlots(b.cls, level, b.subclass).forEach((n, i) => {
				if (!n) return;
				const k = String(i + 1);
				(out.levels[k] ||= {spells: []}).maxSlots = n;
				out.levels[k].slotsRemaining = n;
			});
		}
		return out;
	}
}

globalThis.CbExport = CbExport;
