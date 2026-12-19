"use strict";

/**
 * Character builder rules engine (2014 "classic" and 2024 "one").
 *
 * Pure functions over 5etools data objects — no DOM. Everything that varies by edition is read from the data
 * (class `startingProficiencies`, `cantripProgression`, `preparedSpells(Progression)`, `featProgression`,
 * background `ability`/`feats`, ...) rather than hardcoded tables, so both rulesets and non-core content work.
 */
(function (global) {
	const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
	const ABILITY_NAMES = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};

	const SKILLS = {
		"acrobatics": "dex",
		"animal handling": "wis",
		"arcana": "int",
		"athletics": "str",
		"deception": "cha",
		"history": "int",
		"insight": "wis",
		"intimidation": "cha",
		"investigation": "int",
		"medicine": "wis",
		"nature": "int",
		"perception": "wis",
		"performance": "cha",
		"persuasion": "cha",
		"religion": "int",
		"sleight of hand": "dex",
		"stealth": "dex",
		"survival": "wis",
	};

	/** What each ability score affects — shown so players understand the impact of their choices. */
	const ABILITY_IMPACT = {
		str: "Melee attacks and damage, carrying capacity, Athletics",
		dex: "AC (light/medium armor), initiative, ranged & finesse attacks, Acrobatics, Stealth, Sleight of Hand",
		con: "Hit points every level, concentration saves",
		int: "Arcana, History, Investigation, Nature, Religion; Wizard/Artificer spells",
		wis: "Perception, Insight, Survival, Medicine; Cleric/Druid/Ranger spells",
		cha: "Persuasion, Deception, Intimidation, Performance; Bard/Sorcerer/Warlock/Paladin spells",
	};

	const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
	const POINT_BUY_COST = {8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9};
	const POINT_BUY_BUDGET = 27;

	const STANDARD_LANGUAGES_2014 = ["Common", "Dwarvish", "Elvish", "Giant", "Gnomish", "Goblin", "Halfling", "Orc"];
	const STANDARD_LANGUAGES_2024 = ["Common", "Common Sign Language", "Draconic", "Dwarvish", "Elvish", "Giant", "Gnomish", "Goblin", "Halfling", "Orc"];
	const EXOTIC_LANGUAGES = ["Abyssal", "Celestial", "Deep Speech", "Draconic", "Druidic", "Infernal", "Primordial", "Sylvan", "Thieves' Cant", "Undercommon"];

	const ARTISAN_TOOLS = ["Alchemist's Supplies", "Brewer's Supplies", "Calligrapher's Supplies", "Carpenter's Tools", "Cartographer's Tools", "Cobbler's Tools", "Cook's Utensils", "Glassblower's Tools", "Jeweler's Tools", "Leatherworker's Tools", "Mason's Tools", "Painter's Supplies", "Potter's Tools", "Smith's Tools", "Tinker's Tools", "Weaver's Tools", "Woodcarver's Tools"];
	const GAMING_SETS = ["Dice Set", "Dragonchess Set", "Playing Card Set", "Three-Dragon Ante Set"];
	const MUSICAL_INSTRUMENTS = ["Bagpipes", "Drum", "Dulcimer", "Flute", "Horn", "Lute", "Lyre", "Pan Flute", "Shawm", "Viol"];
	const OTHER_TOOLS = ["Disguise Kit", "Forgery Kit", "Herbalism Kit", "Navigator's Tools", "Poisoner's Kit", "Thieves' Tools", "Vehicles (Land)", "Vehicles (Water)"];

	const mod = (score) => Math.floor(((Number(score) || 10) - 10) / 2);
	const fmtMod = (n) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
	const profBonus = (level) => Math.ceil((Math.max(1, level)) / 4) + 1;
	const titleCase = (s) => String(s || "").replace(/\b\w/g, c => c.toUpperCase());
	const stripUid = (uid) => String(uid || "").split("|")[0];

	/* ------------------------------------------------------------------ ability scores */

	function pointBuySpent (base) {
		return ABILITIES.reduce((sum, ab) => sum + (POINT_BUY_COST[base[ab]] ?? 99), 0);
	}

	function roll4d6DropLowest (rng = Math.random) {
		const dice = [0, 0, 0, 0].map(() => 1 + Math.floor(rng() * 6)).sort((a, b) => b - a);
		return {total: dice[0] + dice[1] + dice[2], dice};
	}

	/**
	 * Normalise an entity `ability` array into option sets the UI can present.
	 * Each option set: {fixed: {str: 2, ...}, choices: [{from: [...], count, amount} | {from, weights: [2, 1]}]}
	 */
	function getAbilityOptionSets (abilityArr) {
		if (!Array.isArray(abilityArr) || !abilityArr.length) return [];
		return abilityArr.map(set => {
			const fixed = {};
			const choices = [];
			for (const [k, v] of Object.entries(set || {})) {
				if (ABILITIES.includes(k) && typeof v === "number") fixed[k] = v;
				if (k === "choose") {
					const chs = Array.isArray(v) ? v : [v];
					for (const ch of chs) {
						if (ch.weighted) choices.push({from: ch.weighted.from || ABILITIES, weights: ch.weighted.weights || [1]});
						else choices.push({from: ch.from || ABILITIES, count: ch.count || 1, amount: ch.amount || 1});
					}
				}
			}
			return {fixed, choices};
		});
	}

	/** Human-readable summary of an ability option set, e.g. "+2 Con, +1 Wis" or "+2/+1 among Str, Dex, Con". */
	function describeAbilityOptionSet (set) {
		const parts = Object.entries(set.fixed).map(([ab, n]) => `${fmtMod(n)} ${titleCase(ab)}`);
		for (const ch of set.choices) {
			const from = ch.from.length === 6 ? "any" : ch.from.map(titleCase).join("/");
			if (ch.weights) parts.push(`${ch.weights.map(w => `+${w}`).join("/")} (${from})`);
			else parts.push(`+${ch.amount} to ${ch.count} (${from})`);
		}
		return parts.join(", ") || "None";
	}

	/**
	 * Resolve ability bonuses for one option set and the player's picks.
	 * @param set from getAbilityOptionSets
	 * @param picks array aligned with set.choices: for count-choices an array of abilities; for weighted, an array
	 *   of abilities aligned with weights.
	 */
	function resolveAbilityBonuses (set, picks = []) {
		const out = Object.fromEntries(ABILITIES.map(a => [a, 0]));
		if (!set) return out;
		for (const [ab, n] of Object.entries(set.fixed)) out[ab] += n;
		set.choices.forEach((ch, ix) => {
			const p = picks[ix] || [];
			if (ch.weights) ch.weights.forEach((w, i) => { if (p[i]) out[p[i]] += w; });
			else p.slice(0, ch.count).forEach(ab => { if (ab) out[ab] += ch.amount; });
		});
		return out;
	}

	/** Validate picks for a set: returns null when complete, else a message. */
	function validateAbilityPicks (set, picks = []) {
		if (!set) return null;
		for (let i = 0; i < set.choices.length; i++) {
			const ch = set.choices[i];
			const p = (picks[i] || []).filter(Boolean);
			const need = ch.weights ? ch.weights.length : ch.count;
			if (p.length < need) return `Choose ${need} abilit${need === 1 ? "y" : "ies"} for your bonuses`;
			if (new Set(p).size !== p.length) return "Each bonus must go to a different ability";
			if (p.some(ab => !ch.from.includes(ab))) return "That ability isn't allowed for this bonus";
		}
		return null;
	}

	function finalScores (base, ...bonusMaps) {
		const out = {};
		for (const ab of ABILITIES) {
			const total = (Number(base[ab]) || 8) + bonusMaps.reduce((s, m) => s + (m?.[ab] || 0), 0);
			out[ab] = Math.min(20, total);
		}
		return out;
	}

	/* ------------------------------------------------------------------ proficiencies */

	/**
	 * Normalise a 5etools proficiency array (skills/languages/tools) — an array of alternatives; we use the first
	 * alternative (as the official character sheets do) — into {fixed: [...], choices: [{from, count, kind}]}.
	 */
	function parseProficiencyBlock (arr, {kind}) {
		const res = {fixed: [], choices: []};
		const block = Array.isArray(arr) ? arr[0] : null;
		if (!block) return res;
		for (const [k, v] of Object.entries(block)) {
			if (k === "choose") {
				const chs = Array.isArray(v) ? v : [v];
				for (const ch of chs) res.choices.push({from: (ch.from || []).map(String), count: ch.count || 1, kind});
			} else if (k === "any" || k === "anySkill") {
				res.choices.push({from: kind === "skill" ? Object.keys(SKILLS) : [], count: v, kind, isAny: true});
			} else if (k === "anyStandard") {
				res.choices.push({from: null, count: v, kind: "language", languageSet: "standard"});
			} else if (k === "anyExotic") {
				res.choices.push({from: EXOTIC_LANGUAGES, count: v, kind: "language"});
			} else if (k === "anyArtisansTool") {
				res.choices.push({from: ARTISAN_TOOLS, count: v, kind: "tool"});
			} else if (k === "anyGamingSet") {
				res.choices.push({from: GAMING_SETS, count: v, kind: "tool"});
			} else if (k === "anyMusicalInstrument") {
				res.choices.push({from: MUSICAL_INSTRUMENTS, count: v, kind: "tool"});
			} else if (k === "anyTool") {
				res.choices.push({from: [...ARTISAN_TOOLS, ...GAMING_SETS, ...MUSICAL_INSTRUMENTS, ...OTHER_TOOLS], count: v, kind: "tool"});
			} else if (v === true) {
				res.fixed.push(k);
			}
		}
		return res;
	}

	function getClassSkillChoices (cls) {
		const skills = cls?.startingProficiencies?.skills;
		if (!Array.isArray(skills)) return [];
		const out = [];
		for (const s of skills) {
			if (s.choose) out.push({from: s.choose.from || Object.keys(SKILLS), count: s.choose.count || 1, kind: "skill", source: "class"});
			else if (s.any) out.push({from: Object.keys(SKILLS), count: s.any, kind: "skill", source: "class", isAny: true});
		}
		return out;
	}

	function getStandardLanguages (ruleset) {
		return ruleset === "one" ? STANDARD_LANGUAGES_2024 : STANDARD_LANGUAGES_2014;
	}

	/* ------------------------------------------------------------------ class progression */

	function getSubclassLevel (cls) {
		if (global.CharacterRuleset?.getSubclassLevel) return global.CharacterRuleset.getSubclassLevel(cls);
		const marker = (cls?.classFeatures || []).flat().find(f => f && typeof f === "object" && f.gainSubclassFeature);
		if (marker?.level) return marker.level;
		const lvl = Number(String(marker?.classFeature || "").split("|")[3]);
		return Number.isFinite(lvl) && lvl > 0 ? lvl : 3;
	}

	/** Dereferenced class features gained at exactly `level` (from DataUtil.class.loadJSON()). */
	function getClassFeaturesAtLevel (cls, level) {
		const lvlArr = cls?.classFeatures?.[level - 1];
		return (Array.isArray(lvlArr) ? lvlArr : []).filter(f => f && typeof f === "object" && f.name);
	}

	function getSubclassFeaturesAtLevel (subclass, level) {
		const out = [];
		for (const lvlArr of (subclass?.subclassFeatures || [])) {
			for (const f of (Array.isArray(lvlArr) ? lvlArr : [lvlArr])) {
				if (f?.level !== level) continue;
				if (f.name) out.push(f);
				// Dereferenced data wraps later features in an unnamed group: {level, entries: [{name: "Blessed Healer", …}]}
				else (f.entries || []).forEach(e => { if (e && typeof e === "object" && e.name && (e.level == null || e.level === level)) out.push(e); });
			}
		}
		return out;
	}

	/** The subclass entity a list holds for this class: same name/source, preferring the class's own edition. */
	function matchSubclass (list, uid, cls) {
		const lc = String(uid || "").toLowerCase();
		if (!lc) return null;
		const hits = (list || []).filter(sc => `${sc.name}|${sc.source}`.toLowerCase() === lc && (!cls || sc.className === cls.name));
		return hits.find(sc => (sc.classSource || "PHB") === cls?.source) || hits[0] || null;
	}

	function getHitDieFaces (cls) { return cls?.hd?.faces || 8; }

	function getCasterInfo (cls, subclass = null) {
		if (cls?.casterProgression) return {ability: cls.spellcastingAbility, progression: cls.casterProgression, source: cls};
		if (subclass?.casterProgression) return {ability: subclass.spellcastingAbility, progression: subclass.casterProgression, source: subclass};
		return null;
	}

	/** Spell slots for a single-class character at `level`, from the class table (rowsSpellProgression). */
	function getSpellSlots (cls, level, subclass = null) {
		const tbls = [...(cls?.classTableGroups || []), ...(subclass?.subclassTableGroups || [])];
		const prog = tbls.find(g => g.rowsSpellProgression)?.rowsSpellProgression;
		if (prog) return (prog[level - 1] || []).map(n => Number(n) || 0);
		return [];
	}

	/** Warlock-style pact slots: {count, level} or null. */
	function getPactSlots (cls, level) {
		for (const g of (cls?.classTableGroups || [])) {
			const labels = (g.colLabels || []).map(l => String(l).toLowerCase());
			const ixCount = labels.findIndex(l => l.includes("spell slots"));
			const ixLevel = labels.findIndex(l => l.includes("slot level"));
			if (ixCount >= 0 && ixLevel >= 0 && g.rows?.[level - 1]) {
				const row = g.rows[level - 1];
				// Cells may be tags like "{@filter 1st|spells|level=1|class=Warlock}": read the ordinal, not every digit
				const cell = String(row[ixLevel]?.value ?? row[ixLevel]);
				const lvl = Number((cell.match(/(\d+)(?:st|nd|rd|th)/) || cell.match(/level=(\d+)/) || cell.match(/\d+/) || [])[1] ?? (cell.match(/\d+/) || [1])[0]) || 1;
				return {count: Number(row[ixCount]?.value ?? row[ixCount]) || 0, level: lvl};
			}
		}
		return null;
	}

	function getMaxSpellLevel (cls, level, subclass = null) {
		const pact = getPactSlots(cls, level);
		if (pact) return pact.level;
		const slots = getSpellSlots(cls, level, subclass);
		let max = 0;
		slots.forEach((n, i) => { if (n > 0) max = i + 1; });
		return max;
	}

	/** Evaluate "a+b-c/d" style formulas (division rounds down). Returns `fallback` for anything else. */
	function evalSimpleFormula (expr, fallback, {isRoundUp = false} = {}) {
		const str = String(expr).replace(/\s+/g, "").replace(/floor\(([^()]*)\)/g, "$1");
		if (!/^[-+]?\d+(\/\d+)?([-+]\d+(\/\d+)?)*$/.test(str)) return fallback;
		let total = 0;
		for (const [, sign, term] of str.matchAll(/([-+]?)(\d+(?:\/\d+)?)/g)) {
			const [a, b] = term.split("/").map(Number);
			const v = b ? (isRoundUp ? Math.ceil(a / b) : Math.floor(a / b)) : a;
			total += sign === "-" ? -v : v;
		}
		return total;
	}

	/**
	 * How many spells to pick at `level` (single class), from the class data:
	 *  - cantrips: cantripProgression
	 *  - known/prepared: 2024 preparedSpellsProgression, 2014 spellsKnownProgression, or the 2014
	 *    preparedSpells formula ("<$level$> + <$wis_mod$>")
	 *  - spellbook (wizards): spellsKnownProgressionFixed (cumulative)
	 */
	function getSpellCounts (cls, level, scores, subclass = null) {
		const src = (cls?.casterProgression ? cls : subclass) || {};
		const out = {cantrips: 0, spells: 0, spellbook: 0, mode: null};
		if (!src.casterProgression && !src.cantripProgression) return out;
		out.cantrips = src.cantripProgression?.[level - 1] || 0;
		if (src.preparedSpellsProgression) {
			out.spells = src.preparedSpellsProgression[level - 1] || 0;
			out.mode = "prepared";
		} else if (src.spellsKnownProgression) {
			out.spells = src.spellsKnownProgression[level - 1] || 0;
			out.mode = "known";
		} else if (src.preparedSpells) {
			const abMod = mod(scores?.[src.spellcastingAbility] ?? 10);
			const expr = String(src.preparedSpells)
				.replace(/<\$level\$>/g, String(level))
				.replace(/<\$(\w+)_mod\$>/g, (_, ab) => String(mod(scores?.[ab] ?? 10)))
				.replace(/\s+/g, "");
			// Formulas are sums of terms, where a term may be "a/b" (rounded down), e.g. "3+2" or "5/2+3"
			// Artificer prepares "half your level, rounded up"; Paladin rounds down (the data writes both as "/ 2")
			const n = evalSimpleFormula(expr, level + abMod, {isRoundUp: cls?.name === "Artificer"});
			out.spells = Math.max(1, Math.floor(n));
			out.mode = "prepared";
		}
		if (src.spellsKnownProgressionFixed) {
			out.spellbook = src.spellsKnownProgressionFixed.slice(0, level).reduce((a, b) => a + (b || 0), 0);
		}
		// Casters with no slots yet at this level (e.g. 2014 Paladin/Ranger at 1) pick no leveled spells
		if (getMaxSpellLevel(cls, level, subclass) === 0) { out.spells = 0; out.spellbook = 0; }
		return out;
	}

	/** Total known at `level` from a progression: an array indexed by level-1, or a {level: total} object (running totals). */
	function progressionTotal (prog, level) {
		if (level < 1 || !prog) return 0;
		if (Array.isArray(prog)) return Number(prog[level - 1] || 0);
		let n = 0;
		for (const [lvl, v] of Object.entries(prog)) if (Number(lvl) <= level) n = Math.max(n, Number(v) || 0);
		return n;
	}

	const progressionGained = (prog, level) => progressionTotal(prog, level) - progressionTotal(prog, level - 1);

	/** Optional-feature picks (2014 Fighting Style, Invocations, Metamagic, ...) gained exactly at `level`. */
	function getOptionalFeatureGrants (clsOrSub, level) {
		const out = [];
		for (const p of (clsOrSub?.optionalfeatureProgression || [])) {
			const gained = progressionGained(p.progression, level);
			if (gained > 0) out.push({name: p.name, featureType: p.featureType || [], count: gained});
		}
		return out;
	}

	/** Feat picks from class featProgression (2024: Fighting Style feats, Epic Boons) gained at `level`. */
	function getFeatGrants (clsOrSub, level) {
		const out = [];
		for (const p of (clsOrSub?.featProgression || [])) {
			const gained = progressionGained(p.progression, level);
			if (gained > 0) out.push({name: p.name, category: p.category || [], count: gained});
		}
		return out;
	}

	/** 2024 Weapon Mastery: number of masteries known at `level`. */
	function getWeaponMasteryCount (cls, level) {
		return progressionTotal(cls?.itemMasteriesProgression || cls?.weaponMasteriesProgression, level);
	}

	/* ------------------------------------------------------------------ companions (familiars, steeds, beasts) */

	/**
	 * Features, invocations, infusions and spells that give the character a companion, by name. `slot` groups
	 * grants that fill the same role (a Pact of the Chain familiar replaces Find Familiar's; a 2014 Beast Master
	 * may take a Ranger's Companion or Tasha's Primal Companion). `rule` = a pool defined by rules, not a list.
	 */
	const COMPANION_GRANTS = {
		"find familiar": {slot: "familiar", type: "familiar", label: "Familiar", rank: 1},
		"pact of the chain": {slot: "familiar", type: "familiar", label: "Pact of the Chain familiar", rank: 2, alsoSpell: "find familiar"},
		"find steed": {slot: "steed", type: "mount", label: "Steed", rank: 1},
		"find greater steed": {slot: "greater-steed", type: "mount", label: "Greater steed", rank: 1},
		"homunculus servant": {slot: "homunculus", type: "companion", label: "Homunculus servant", rank: 1},
		"steel defender": {slot: "steel-defender", type: "companion", label: "Steel Defender", rank: 1},
		"reanimated companion": {slot: "reanimated", type: "companion", label: "Reanimated companion", rank: 1},
		"summon wildfire spirit": {slot: "wildfire", type: "summon", label: "Wildfire Spirit", rank: 1},
		"drake companion": {slot: "drake", type: "companion", label: "Drake companion", rank: 1},
		"primal companion": {slot: "beast", type: "companion", label: "Beast companion", rank: 1},
		"ranger's companion": {slot: "beast", type: "companion", label: "Beast companion", rank: 1, rule: "beastMaster2014"},
		"vestige companion": {slot: "vestige", type: "companion", label: "Vestige companion", rank: 1},
	};

	/** {@creature Name|Source|display} tags in an entity's text, as [{name, source}] (source defaults to MM). */
	function getCreatureTags (ent) {
		const out = [];
		const seen = new Set();
		for (const m of JSON.stringify(ent?.entries || ent || "").matchAll(/\{@creature ([^}|]+)(?:\|([^}|]*))?[^}]*\}/g)) {
			const name = m[1].trim();
			const source = (m[2] || "MM").trim().toUpperCase();
			const k = `${name}|${source}`.toLowerCase();
			if (!seen.has(k)) { seen.add(k); out.push({name, source}); }
		}
		return out;
	}

	/**
	 * Companion grants among entities (features, optional features, spells): [{slot, type, label, rule, creatures,
	 * from}]. One per slot; the higher-ranked grant wins and pools are merged (Pact of the Chain = Find Familiar's
	 * forms plus its own). `getSpell(name)` resolves a spell (for `alsoSpell`).
	 */
	function getCompanionGrants (ents, {getSpell = null} = {}) {
		const bySlot = new Map();
		for (const ent of ents || []) {
			const def = COMPANION_GRANTS[String(ent?.name || "").toLowerCase()];
			if (!def) continue;
			const creatures = [...getCreatureTags(ent), ...(def.alsoSpell && getSpell ? getCreatureTags(getSpell(def.alsoSpell)) : [])];
			const cur = bySlot.get(def.slot);
			const merged = [...(cur?.creatures || []), ...creatures].filter((c, i, a) => a.findIndex(o => `${o.name}|${o.source}`.toLowerCase() === `${c.name}|${c.source}`.toLowerCase()) === i);
			const best = !cur || def.rank > cur.rank ? {...def, from: ent.name} : cur;
			bySlot.set(def.slot, {...best, creatures: merged, rule: best.rule || cur?.rule || def.rule || null});
		}
		return [...bySlot.values()];
	}

	/**
	 * A companion stat that depends on its owner, e.g. "5 + five times your ranger level" or "2 + your Intelligence
	 * modifier + five times your artificer level" or "13 + PB". Returns a number, or null if it can't be worked out.
	 */
	function resolveCompanionStat (text, {pb = 2, scores = {}, level = 1, spellLevel = null} = {}) {
		if (text == null) return null;
		const words = {one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twice: "2 *", thrice: "3 *"};
		let t = Renderer.stripTags ? Renderer.stripTags(String(text)) : String(text);
		t = t.toLowerCase()
			.replace(/\(.*?\)/g, "")
			.replace(/\b(strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha)\b(?: modifier| mod)?/g, (m, ab) => {
				const k = ab.slice(0, 3);
				return ` (${mod(scores[k] ?? 10)}) `;
			})
			.replace(/your spellcasting ability modifier/g, " 0 ")
			.replace(/\b(?:the )?spell'?s? level\b/g, ` ${spellLevel ?? 2} `)
			.replace(/\bproficiency bonus\b|\bpb\b/g, ` ${pb} `)
			.replace(/\b(?:your )?(?:[a-z]+ )?levels?(?: in this class)?\b/g, ` ${level} `)
			.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twice|thrice)\b/g, (m) => ` ${words[m]} `)
			.replace(/\btimes\b|\bper\b|×/g, " * ")
			.replace(/\bplus\b/g, " + ")
			.replace(/\byour\b|\bthe\b|\bequal to\b|\bmodifier\b/g, " ");
		if (/[a-z]/.test(t)) return null;
		t = t.replace(/\s+/g, "");
		if (!/^[-+*()\d.]+$/.test(t)) return null;
		try {
			// eslint-disable-next-line no-new-func
			const v = Function(`"use strict"; return (${t});`)();
			return Number.isFinite(v) ? Math.max(1, Math.round(v)) : null;
		} catch (e) { return null; }
	}

	/* ------------------------------------------------------------------ wild shape */

	function crToNumber (cr) {
		const v = typeof cr === "object" ? cr?.cr : cr;
		if (v == null) return null;
		const s = String(v);
		if (s.includes("/")) { const [a, b] = s.split("/").map(Number); return a / b; }
		return Number(s);
	}

	/**
	 * Wild Shape limits for a Druid level. 2014: CR 1/4 (no fly/swim) at 2, 1/2 (no fly) at 4, 1 at 8; Circle of the
	 * Moon CR 1 at 2, druid level ÷ 3 from 6. 2024: the same CR steps with no fly speed before 8, plus a number of
	 * Known Forms (4 / 6 / 8); Moon druids' max CR is druid level ÷ 3 (min 1).
	 * @returns {null | {maxCr, isFlyOk, isSwimOk, known: number|null}}
	 */
	function getWildShapeRules (druidLevel, {isModern = false, isMoon = false} = {}) {
		if (!druidLevel || druidLevel < 2) return null;
		let maxCr = druidLevel >= 8 ? 1 : druidLevel >= 4 ? 0.5 : 0.25;
		if (isMoon) maxCr = Math.max(maxCr, druidLevel >= 6 ? Math.floor(druidLevel / 3) : 1);
		return {
			maxCr,
			isFlyOk: druidLevel >= 8,
			isSwimOk: isModern || druidLevel >= 4,
			known: isModern ? (druidLevel >= 8 ? 8 : druidLevel >= 4 ? 6 : 4) : null,
		};
	}

	/** Does a creature fit the Wild Shape limits? (Beasts only.) */
	function isWildShapeForm (mon, rules) {
		if (!mon || !rules) return false;
		const type = typeof mon.type === "string" ? mon.type : mon.type?.type;
		if (String(type).toLowerCase() !== "beast") return false;
		const cr = crToNumber(mon.cr);
		if (cr == null || cr > rules.maxCr) return false;
		const sp = mon.speed || {};
		if (!rules.isFlyOk && sp.fly) return false;
		if (!rules.isSwimOk && sp.swim) return false;
		return true;
	}

	function describeWildShapeRules (rules) {
		if (!rules) return "";
		const cr = rules.maxCr === 0.25 ? "1/4" : rules.maxCr === 0.5 ? "1/2" : String(rules.maxCr);
		const limits = [!rules.isFlyOk ? "flying" : null, !rules.isSwimOk ? "swimming" : null].filter(Boolean);
		return `Beasts up to CR ${cr}${limits.length ? `, no ${limits.join(" or ")} speed` : ""}${rules.known ? ` • ${rules.known} known forms` : ""}`;
	}

	/* ------------------------------------------------------------------ class resources (auto trackers) */

	const SHORT = "short or long rest";
	const LONG = "long rest";
	const byLevel = (table) => (lvl) => { let v = 0; for (const [l, n] of table) if (lvl >= l) v = n; return v; };

	/**
	 * Limited-use class resources as trackers: [{key, name, max, recharge}] for each class entry
	 * ({name, level, subclass}) at its level. `isModern` = 2024 rules.
	 */
	function getClassResources (classEntries, {scores = {}, isModern = false} = {}) {
		const chaMod = Math.max(1, mod(scores.cha ?? 10));
		const hasCleric = (classEntries || []).some(e => /^cleric$/i.test(e.name || ""));
		const out = [];
		const add = (key, name, max, recharge) => { if (max > 0) out.push({key, name, max, recharge}); };
		for (const e of classEntries || []) {
			const lvl = Number(e.level) || 0;
			const sub = String(e.subclass?.shortName || e.subclass?.name || "").toLowerCase().replace(/^the\s+/, "");
			switch (String(e.name || "").toLowerCase()) {
				case "barbarian":
					add("rage", "Rage", lvl >= 20 && !isModern ? 0 : byLevel([[1, 2], [3, 3], [6, 4], [12, 5], [17, 6]])(lvl), LONG);
					break;
				case "bard":
					add("bardic-inspiration", "Bardic Inspiration", chaMod, lvl >= 5 ? SHORT : LONG);
					break;
				case "cleric":
					add("channel-divinity", "Channel Divinity", (isModern ? byLevel([[2, 2], [6, 3], [18, 4]]) : byLevel([[2, 1], [6, 2], [18, 3]]))(lvl), SHORT);
					break;
				case "druid":
					add("wild-shape", "Wild Shape", (isModern ? byLevel([[2, 2], [6, 3], [17, 4]]) : byLevel([[2, 2]]))(lvl), SHORT);
					// Circle of the Land: recover spell slots on a short rest (2014 from level 2, 2024 from level 6)
					if (/^land$|circle of the land/.test(sub) && lvl >= (isModern ? 6 : 2)) add("natural-recovery", "Natural Recovery", 1, LONG);
					break;
				case "fighter":
					add("second-wind", "Second Wind", (isModern ? byLevel([[1, 2], [4, 3], [10, 4]]) : byLevel([[1, 1]]))(lvl), SHORT);
					add("action-surge", "Action Surge", byLevel([[2, 1], [17, 2]])(lvl), SHORT);
					add("indomitable", "Indomitable", byLevel([[9, 1], [13, 2], [17, 3]])(lvl), LONG);
					if (/battle master/.test(sub)) add("superiority-dice", "Superiority Dice", byLevel([[3, 4], [7, 5], [15, 6]])(lvl), SHORT);
					break;
				case "monk":
					add("ki", isModern ? "Focus Points" : "Ki Points", lvl >= 2 ? lvl : 0, SHORT);
					break;
				case "paladin":
					add("lay-on-hands", "Lay on Hands (HP)", 5 * lvl, LONG);
					add("channel-divinity-paladin", hasCleric ? "Channel Divinity (Paladin)" : "Channel Divinity", (isModern ? byLevel([[3, 2], [11, 3]]) : byLevel([[3, 1]]))(lvl), SHORT);
					if (!isModern) add("divine-sense", "Divine Sense", Math.max(1, 1 + mod(scores.cha ?? 10)), LONG);
					break;
				case "ranger":
					if (isModern) add("favored-enemy", "Favored Enemy (Hunter's Mark)", byLevel([[1, 2], [5, 3], [9, 4], [13, 5], [17, 6]])(lvl), LONG);
					break;
				case "sorcerer":
					add("sorcery-points", "Sorcery Points", lvl >= 2 ? lvl : 0, LONG);
					if (isModern) add("innate-sorcery", "Innate Sorcery", 2, LONG);
					break;
				case "warlock":
					if (isModern && lvl >= 2) add("magical-cunning", "Magical Cunning", 1, LONG);
					break;
				case "wizard":
					add("arcane-recovery", "Arcane Recovery", 1, LONG);
					break;
			}
		}
		return out;
	}

	/**
	 * Merge class resources into a character's trackers: existing ones (same key, or same name) get the new maximum —
	 * keeping uses already spent — and missing ones are added full. Returns the new tracker list.
	 * Resources the player removed (`dismissed`: their keys, stored as character.dismissedTrackers) aren't re-added.
	 */
	function mergeClassResources (trackers, resources, dismissed = []) {
		const out = (trackers || []).map(t => ({...t}));
		const isDismissed = new Set(dismissed || []);
		for (const r of resources || []) {
			const t = out.find(x => x.auto === r.key) || out.find(x => !x.auto && (x.type === "counter" || !x.type) && String(x.name || "").toLowerCase() === r.name.toLowerCase());
			if (!t && isDismissed.has(r.key)) continue;
			const desc = `Recharges: ${r.recharge}`;
			const rc = r.recharge === SHORT ? "short" : r.recharge === LONG ? "long" : "";
			if (t) {
				const oldMax = Number(t.max) || 0;
				const used = Math.max(0, oldMax - (Number(t.current ?? oldMax) || 0));
				t.max = r.max;
				t.current = Math.max(0, r.max - used);
				t.auto = r.key;
				t.recharge = rc;
				if (!t.description || /^Recharges: /.test(t.description)) t.description = desc;
			} else out.push({type: "counter", name: r.name, current: r.max, max: r.max, recharge: rc, description: desc, auto: r.key});
		}
		return out;
	}

	/** Feature entries offering a choice ({type: "options", entries: [refClassFeature...]}). */
	function findFeatureOptionBlocks (feature) {
		const out = [];
		const walk = (ent, label = feature?.name) => {
			if (!ent || typeof ent !== "object") return;
			// Label each choice with the nearest named feature (e.g. "Totem Spirit" inside "Path of the Totem Warrior")
			if (ent.name && ent !== feature && ent.type !== "options" && !(ent.type === "options")) label = ent.name;
			// Only blocks with a count are choices; count-less "options" just list what you get (e.g. Path of the
			// Kensei, Blade Flourish) or what you pick each time you use the feature (The Third Eye)
			if (ent.type === "options" && Array.isArray(ent.entries) && ent.count != null) {
				// References, or (in dereferenced class data) the named option entries themselves — e.g. Totem Spirit's
				// Bear/Eagle/Elk/Tiger/Wolf, Hunter's Prey, Storm Aura environments
				const opts = ent.entries.filter(e => e && (e.type === "refClassFeature" || e.type === "refSubclassFeature" || e.type === "refOptionalfeature" || ((e.type === "entries" || e.type === "inset") && e.name)));
				if (opts.length) out.push({count: ent.count, options: opts, label});
				return; // the options themselves aren't further choices
			}
			for (const v of Object.values(ent)) {
				if (Array.isArray(v)) v.forEach(x => walk(x, label));
				else if (v && typeof v === "object") walk(v, label);
			}
		};
		(feature?.entries || []).forEach(x => walk(x, feature?.name));
		return out;
	}

	function isExpertiseFeature (feature) {
		return /^expertise$/i.test(String(feature?.name || "").trim());
	}

	/* ------------------------------------------------------------------ prerequisites & multiclass */

	function meetsMulticlassRequirements (cls, scores) {
		const req = cls?.multiclassing?.requirements;
		if (!req) return {ok: true};
		const check = (obj) => Object.entries(obj).every(([ab, min]) => (scores[ab] || 0) >= min);
		if (req.or) {
			// {or: [{str: 13, dex: 13}]} means Str 13 OR Dex 13
			const ok = req.or.some(o => Object.entries(o).some(([ab, min]) => (scores[ab] || 0) >= min));
			return {ok, text: req.or.map(o => Object.entries(o).map(([ab, n]) => `${titleCase(ab)} ${n}`).join(" or ")).join(" or ")};
		}
		const ok = check(req);
		return {ok, text: Object.entries(req).map(([ab, n]) => `${titleCase(ab)} ${n}`).join(", ")};
	}

	/** Very small feat prerequisite check (level, ability, spellcasting, proficiency) — enough to grey out options. */
	function checkFeatPrerequisites (feat, ctx) {
		const prereqs = feat?.prerequisite;
		if (!prereqs?.length) return {ok: true};
		const failures = [];
		const anyOk = prereqs.some(p => {
			const fails = [];
			if (p.level && (ctx.level || 1) < (typeof p.level === "number" ? p.level : p.level.level || 1)) fails.push(`Level ${typeof p.level === "number" ? p.level : p.level.level}`);
			if (p.ability) {
				const okAb = p.ability.some(o => Object.entries(o).every(([ab, n]) => (ctx.scores?.[ab] || 0) >= n));
				if (!okAb) fails.push(p.ability.map(o => Object.entries(o).map(([ab, n]) => `${titleCase(ab)} ${n}+`).join(" & ")).join(" or "));
			}
			if (p.spellcasting || p.spellcasting2020 || p.spellcastingFeature) if (!ctx.isSpellcaster) fails.push("Spellcasting");
			if (p.proficiency) {
				const okProf = p.proficiency.some(o => Object.entries(o).every(([k, v]) => k !== "armor" || (ctx.armorProfs || []).includes(v)));
				if (!okProf) fails.push(`${Object.values(p.proficiency[0] || {}).join(", ")} proficiency`);
			}
			failures.push(fails);
			return !fails.length;
		});
		return anyOk ? {ok: true} : {ok: false, text: failures[0]?.join("; ")};
	}

	/* ------------------------------------------------------------------ derived stats */

	function getSpeed (race) {
		const sp = race?.speed;
		if (typeof sp === "number") return {walk: sp};
		if (sp && typeof sp === "object") {
			const out = {};
			for (const [k, v] of Object.entries(sp)) out[k] = typeof v === "object" ? (v.number ?? 30) : (v === true ? (sp.walk || 30) : v);
			return out;
		}
		return {walk: 30};
	}

	function getSize (race) {
		const s = race?.size;
		return Array.isArray(s) ? s[0] : (s || "M");
	}

	/**
	 * Armor class from equipped armor/shield items (5etools item objects) and class unarmored defense.
	 * Returns {ac, from: [...]}.
	 */
	function computeAc ({scores, armor = null, shield = null, classNames = []}) {
		const dex = mod(scores.dex);
		let ac;
		const from = [];
		if (armor) {
			const base = Number(armor.ac) || 10;
			const type = String(armor.type || "").split("|")[0];
			if (type === "HA") ac = base;
			else if (type === "MA") ac = base + Math.min(2, dex);
			else ac = base + dex;
			from.push(`{@item ${armor.name}|${armor.source}}`);
		} else if (classNames.includes("Barbarian")) {
			ac = 10 + dex + mod(scores.con);
			from.push("Unarmored Defense");
		} else if (classNames.includes("Monk") && !shield) {
			ac = 10 + dex + mod(scores.wis);
			from.push("Unarmored Defense");
		} else {
			ac = 10 + dex;
			from.push("Unarmored");
		}
		if (shield) {
			ac += Number(shield.ac) || 2;
			from.push(`{@item ${shield.name}|${shield.source}}`);
		}
		return {ac, from};
	}

	/** Attack action entry for a weapon item, in the format the sheet renders. */
	function getWeaponAction (item, {scores, prof, isProficient = true}) {
		if (!item?.dmg1) return null;
		const props = (item.property || []).map(p => String(typeof p === "object" ? p.uid || p.name : p).split("|")[0]);
		const isRanged = String(item.type || "").startsWith("R") || props.includes("A");
		const isFinesse = props.includes("F");
		const ab = isRanged ? "dex" : (isFinesse && mod(scores.dex) > mod(scores.str) ? "dex" : "str");
		const abMod = mod(scores[ab]);
		const toHit = abMod + (isProficient ? prof : 0);
		const dmgType = Parser?.dmgTypeToFull ? Parser.dmgTypeToFull(item.dmgType) : item.dmgType;
		const range = isRanged || props.includes("T") ? `range ${item.range || "20/60"} ft.` : `reach ${props.includes("R") ? 10 : 5} ft.`;
		const atk = isRanged ? "rw" : (props.includes("T") ? "mw,rw" : "mw");
		const dmgMod = abMod ? ` ${abMod >= 0 ? "+" : "−"} ${Math.abs(abMod)}` : "";
		return {
			name: `{@item ${item.name}|${item.source}}`,
			entries: [`{@atk ${atk}} {@hit ${toHit}} to hit, ${range}, one target. {@h}{@damage ${item.dmg1}${dmgMod.replace("−", "-")}} ${String(dmgType || "").toLowerCase()} damage.`],
		};
	}

	/**
	 * Extra hit points per level from traits/feats that aren't structured in the data:
	 * Dwarven Toughness (+1), Tough (+2), Draconic Resilience (+1).
	 */
	function getHpBonusPerLevel ({race, feats = [], features = []}) {
		let n = 0;
		const raceTraits = (race?.entries || []).map(e => e?.name).filter(Boolean);
		if (raceTraits.some(t => /^dwarven toughness$/i.test(t))) n += 1;
		if (feats.some(f => /^tough$/i.test(f?.name || ""))) n += 2;
		if (features.some(f => /^draconic resilience$/i.test(f?.name || ""))) n += 1;
		return n;
	}

	function averageHpAtLevel1 (cls, scores, ctx = null) {
		return getHitDieFaces(cls) + mod(scores.con) + (ctx ? getHpBonusPerLevel(ctx) : 0);
	}

	/** Proficiency entries can be strings with tags or objects ({proficiency, full}). */
	function proficiencyText (p) {
		if (p == null) return "";
		if (typeof p === "object") return String(p.full || p.proficiency || "");
		return String(p).replace(/\{@\w+ ([^|}]+)[^}]*\}/g, "$1");
	}

	/** Race traits that are just descriptive (shown in the race panel, not as features on the sheet). */
	const GENERIC_RACE_ENTRIES = /^(age|alignment|size|speed|languages?|creature type|type)$/i;

	/* ------------------------------------------------------------------ recommendations ("choose for me") */

	// Ability priority per class: primary first, Constitution early for survivability
	const CLASS_ABILITY_PRIORITY = {
		"Artificer": ["int", "con", "dex", "wis", "cha", "str"],
		"Barbarian": ["str", "con", "dex", "wis", "cha", "int"],
		"Bard": ["cha", "dex", "con", "wis", "int", "str"],
		"Cleric": ["wis", "con", "str", "dex", "cha", "int"],
		"Druid": ["wis", "con", "dex", "int", "cha", "str"],
		"Fighter": ["str", "con", "dex", "wis", "cha", "int"],
		"Monk": ["dex", "wis", "con", "str", "int", "cha"],
		"Paladin": ["str", "cha", "con", "wis", "dex", "int"],
		"Ranger": ["dex", "wis", "con", "str", "int", "cha"],
		"Rogue": ["dex", "con", "int", "wis", "cha", "str"],
		"Sorcerer": ["cha", "con", "dex", "wis", "int", "str"],
		"Warlock": ["cha", "con", "dex", "wis", "int", "str"],
		"Wizard": ["int", "con", "dex", "wis", "cha", "str"],
	};

	function getAbilityPriority (cls) {
		if (!cls) return ["con", "dex", "str", "wis", "int", "cha"];
		if (CLASS_ABILITY_PRIORITY[cls.name]) return CLASS_ABILITY_PRIORITY[cls.name];
		const first = [
			...(cls.primaryAbility || []).flatMap(o => Object.keys(o)),
			cls.spellcastingAbility,
		].filter(Boolean);
		return [...new Set([...first, "con", "dex", "wis", "str", "int", "cha"])];
	}

	const RECOMMENDED_POINT_BUY = [15, 15, 13, 10, 10, 8]; // 27 points

	/** Standard-array assignment (ability -> index into STANDARD_ARRAY) following the class priority. */
	function recommendStandardAssign (cls) {
		const out = {};
		getAbilityPriority(cls).forEach((ab, i) => { out[ab] = i; });
		return out;
	}

	function recommendPointBuy (cls) {
		const out = {};
		getAbilityPriority(cls).forEach((ab, i) => { out[ab] = RECOMMENDED_POINT_BUY[i]; });
		return out;
	}

	/** Place flexible ability bonuses on the highest-priority abilities that won't exceed 20. */
	function recommendBonusPicks (set, cls, baseScores = {}) {
		if (!set) return [];
		const priority = getAbilityPriority(cls);
		const used = new Set(Object.keys(set.fixed || {}));
		return set.choices.map(ch => {
			const amounts = ch.weights ? [...ch.weights] : Array.from({length: ch.count}, () => ch.amount);
			const picks = [];
			for (const amt of amounts) {
				const ab = priority.find(a => ch.from.includes(a) && !picks.includes(a) && !used.has(a) && (baseScores[a] || 8) + (set.fixed?.[a] || 0) + amt <= 20)
					|| priority.find(a => ch.from.includes(a) && !picks.includes(a));
				picks.push(ab || null);
			}
			picks.forEach(a => used.add(a));
			return picks;
		});
	}

	/** Rank skills by the character's modifier in their ability, class priority breaking ties. */
	function rankSkills (skills, scores, cls) {
		const prio = getAbilityPriority(cls);
		const popular = ["perception", "stealth", "athletics", "insight", "persuasion", "arcana", "investigation", "acrobatics", "survival", "deception"];
		return [...skills].sort((a, b) => {
			const ma = mod(scores[SKILLS[a]]); const mb = mod(scores[SKILLS[b]]);
			if (mb !== ma) return mb - ma;
			const pa = prio.indexOf(SKILLS[a]); const pb = prio.indexOf(SKILLS[b]);
			if (pa !== pb) return pa - pb;
			return (popular.indexOf(a) + 100) % 100 - (popular.indexOf(b) + 100) % 100;
		});
	}

	// Widely-used, generally strong picks — "choose for me" prefers these, then the rest alphabetically
	const POPULAR_SPELLS = [
		"Eldritch Blast", "Fire Bolt", "Toll the Dead", "Sacred Flame", "Guidance", "Mage Hand", "Minor Illusion", "Vicious Mockery", "Shillelagh", "Produce Flame",
		"Ray of Frost", "Light", "Prestidigitation", "Mind Sliver", "Spare the Dying", "Thaumaturgy", "Druidcraft", "Message", "Mending", "Starry Wisp", "Sorcerous Burst",
		"Shield", "Magic Missile", "Healing Word", "Cure Wounds", "Bless", "Guiding Bolt", "Sleep", "Faerie Fire", "Hex", "Hunter's Mark", "Find Familiar", "Mage Armor",
		"Detect Magic", "Thunderwave", "Command", "Silvery Barbs", "Absorb Elements", "Entangle", "Goodberry", "Tasha's Hideous Laughter", "Dissonant Whispers",
		"Protection from Evil and Good", "Burning Hands", "Charm Person", "Feather Fall", "Chromatic Orb", "Hellish Rebuke", "Armor of Agathys", "Divine Favor", "Shield of Faith",
		"Misty Step", "Spiritual Weapon", "Hold Person", "Shatter", "Scorching Ray", "Invisibility", "Web", "Aid", "Lesser Restoration", "Pass without Trace", "Suggestion", "Mirror Image", "Moonbeam",
		"Fireball", "Counterspell", "Spirit Guardians", "Hypnotic Pattern", "Haste", "Revivify", "Fly", "Lightning Bolt", "Hunger of Hadar", "Conjure Animals", "Mass Healing Word", "Dispel Magic",
		"Polymorph", "Banishment", "Greater Invisibility", "Wall of Fire", "Dimension Door", "Guardian of Faith", "Sickening Radiance",
		"Wall of Force", "Animate Objects", "Synaptic Static", "Hold Monster", "Cone of Cold", "Greater Restoration", "Mass Cure Wounds", "Raise Dead", "Steel Wind Strike",
		"Disintegrate", "Heal", "Chain Lightning", "Mass Suggestion", "Forcecage", "Plane Shift", "Teleport", "Fire Storm", "Feeblemind", "Power Word Stun", "Maze", "Wish", "Meteor Swarm", "True Polymorph", "Mass Heal",
	];

	function rankSpells (spells) {
		const ix = (sp) => { const i = POPULAR_SPELLS.indexOf(sp.name); return i < 0 ? 9999 : i; };
		return [...spells].sort((a, b) => ix(a) - ix(b) || String(a.name).localeCompare(String(b.name)));
	}

	/**
	 * Fixed (non-choice) spells an entity grants at exactly `level`, from `additionalSpells`
	 * (domain/oath "prepared" spells, racial "known"/"innate" spells). "expanded" lists only widen the
	 * spells you may choose from, so they're not included.
	 * @returns {string[]} spell names, possibly "name|source"
	 */
	/** Named spell blocks a subclass lets you choose between (Genie kind, Land terrain, Divine Soul affinity, ...). */
	function getSpellOptionNames (ent) {
		const blocks = ent?.additionalSpells || [];
		return blocks.length > 1 ? blocks.map((b, i) => getSpellBlockName(b, i)) : [];
	}

	/**
	 * A block's option name: its own name, or (unnamed alternatives, e.g. Path of the Giant's Druidcraft or
	 * Thaumaturgy, Arcane Archer's Prestidigitation or Druidcraft) the spells it grants.
	 */
	function getSpellBlockName (blk, ix = 0) {
		if (blk?.name) return blk.name;
		const names = [];
		const collect = (v) => {
			if (typeof v === "string") names.push(titleCase(v.split("#")[0].split("|")[0]));
			else if (Array.isArray(v)) v.forEach(collect);
			else if (v && typeof v === "object" && !v.choose && !v.all) Object.values(v).forEach(collect);
		};
		for (const key of ["known", "innate", "prepared", "expanded"]) collect(blk?.[key]);
		return names.length ? [...new Set(names)].join(" & ") : `Option ${ix + 1}`;
	}

	/** The additionalSpells block for the chosen option (or the only/first block). */
	function getAdditionalSpellBlock (ent, optionName = null) {
		const blocks = ent?.additionalSpells || [];
		if (!blocks.length) return null;
		if (optionName) {
			const want = String(optionName).toLowerCase();
			const found = blocks.find((b, i) => String(b.name || "").toLowerCase() === want || getSpellBlockName(b, i).toLowerCase() === want);
			if (found) return found;
		}
		return getSpellOptionNames(ent).length && !optionName ? null : blocks[0];
	}

	/**
	 * Spells an entity adds to your class list ("expanded": Warlock patrons, Genie kinds, backgrounds, Dragonmark
	 * feats). Keys "s<N>" are spell levels (available once you can cast that level); numeric keys are class levels.
	 * @returns {string[]} spell names (lower-cased, without "#c" markers), possibly "name|source"
	 */
	function getExpandedSpells (ent, {classLevel = 20, maxSpellLevel = 9, optionName = null} = {}) {
		const blk = getAdditionalSpellBlock(ent, optionName);
		const out = [];
		const collect = (v) => {
			if (typeof v === "string") out.push(v.split("#")[0].toLowerCase());
			else if (Array.isArray(v)) v.forEach(collect);
			else if (v && typeof v === "object" && !v.choose) Object.values(v).forEach(collect);
		};
		for (const [k, v] of Object.entries(blk?.expanded || {})) {
			const m = /^s(\d)$/.exec(k);
			if (m ? Number(m[1]) <= maxSpellLevel : Number(k) <= classLevel) collect(v);
		}
		return [...new Set(out)];
	}

	function getFixedAdditionalSpells (ent, level, optionName = null) {
		const out = [];
		const collect = (v) => {
			if (typeof v === "string") out.push(v.split("#")[0]);
			else if (Array.isArray(v)) v.forEach(collect);
			else if (v && typeof v === "object" && !v.choose) Object.values(v).forEach(collect);
		};
		for (const blk of [getAdditionalSpellBlock(ent, optionName)].filter(Boolean)) {
			for (const key of ["prepared", "known", "innate"]) {
				const byLevel = blk[key];
				if (!byLevel) continue;
				for (const [lvl, v] of Object.entries(byLevel)) {
					if (Number(String(lvl).replace(/\D/g, "")) === level) collect(v);
				}
			}
		}
		return [...new Set(out)];
	}

	/* ------------------------------------------------------------------ multiclassing & level-up */

	// PHB/XPHB "Multiclass Spellcaster: Spell Slots per Spell Level" (identical in both editions)
	const MULTICLASS_SLOTS = [
		[2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
		[4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
		[4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
	];

	/**
	 * Combined caster level for multiclass spell slots.
	 * @param entries [{cls, subclass, level}]
	 * @param ruleset "classic" | "one" — 2024 half casters round up, 2014 round down; artificer always rounds up
	 */
	function getMulticlassCasterLevel (entries, ruleset) {
		let total = 0;
		for (const {cls, subclass, level} of entries) {
			const prog = cls?.casterProgression || subclass?.casterProgression;
			if (!prog || prog === "pact") continue;
			if (prog === "full") total += level;
			else if (prog === "artificer") total += Math.ceil(level / 2);
			else if (prog === "1/2") total += ruleset === "one" ? Math.ceil(level / 2) : Math.floor(level / 2);
			else if (prog === "1/3") total += Math.floor(level / 3);
		}
		return total;
	}

	/**
	 * Spell slots for a (possibly multiclassed) character: [slots per level 1..9], plus pact slots separately.
	 * Single-class characters use their own class table.
	 */
	function getCharacterSpellSlots (entries, ruleset) {
		const casters = entries.filter(e => (e.cls?.casterProgression || e.subclass?.casterProgression) && (e.cls?.casterProgression || e.subclass?.casterProgression) !== "pact");
		let slots = [];
		if (casters.length === 1) slots = getSpellSlots(casters[0].cls, casters[0].level, casters[0].subclass);
		else if (casters.length > 1) {
			const lvl = getMulticlassCasterLevel(casters, ruleset);
			slots = lvl > 0 ? [...MULTICLASS_SLOTS[Math.min(20, lvl) - 1]] : [];
		}
		const pactEntry = entries.find(e => (e.cls?.casterProgression || e.subclass?.casterProgression) === "pact");
		const pact = pactEntry ? getPactSlots(pactEntry.cls, pactEntry.level) : null;
		return {slots, pact};
	}

	function isAsiFeature (feature) {
		return /^ability score improvement$/i.test(String(feature?.name || "").trim());
	}

	/** Proficiencies gained when multiclassing into `cls` (armor/weapons/tools/skill choices). */
	function getMulticlassProficiencies (cls) {
		const pg = cls?.multiclassing?.proficienciesGained || {};
		const skills = (pg.skills || []).map(s => s.choose ? {from: s.choose.from || Object.keys(SKILLS), count: s.choose.count || 1} : null).filter(Boolean);
		return {
			armor: (pg.armor || []).map(a => typeof a === "object" ? a.proficiency : proficiencyText(a)).filter(Boolean),
			weapons: (pg.weapons || []).map(proficiencyText).filter(Boolean),
			tools: (pg.tools || []).map(proficiencyText).filter(Boolean),
			skills,
		};
	}

	global.CbRules = {
		ABILITIES,
		ABILITY_NAMES,
		ABILITY_IMPACT,
		SKILLS,
		STANDARD_ARRAY,
		POINT_BUY_COST,
		POINT_BUY_BUDGET,
		STANDARD_LANGUAGES_2014,
		STANDARD_LANGUAGES_2024,
		EXOTIC_LANGUAGES,
		ARTISAN_TOOLS,
		GAMING_SETS,
		MUSICAL_INSTRUMENTS,
		OTHER_TOOLS,
		mod,
		fmtMod,
		profBonus,
		titleCase,
		stripUid,
		pointBuySpent,
		roll4d6DropLowest,
		getAbilityOptionSets,
		describeAbilityOptionSet,
		resolveAbilityBonuses,
		validateAbilityPicks,
		finalScores,
		parseProficiencyBlock,
		getClassSkillChoices,
		getStandardLanguages,
		getSubclassLevel,
		getClassFeaturesAtLevel,
		getSubclassFeaturesAtLevel,
		getHitDieFaces,
		getCasterInfo,
		getSpellSlots,
		getPactSlots,
		getMaxSpellLevel,
		getSpellCounts,
		getOptionalFeatureGrants,
		getFeatGrants,
		getWeaponMasteryCount,
		findFeatureOptionBlocks,
		getClassResources,
		mergeClassResources,
		COMPANION_GRANTS,
		getCreatureTags,
		getCompanionGrants,
		resolveCompanionStat,
		crToNumber,
		getWildShapeRules,
		isWildShapeForm,
		describeWildShapeRules,
		isExpertiseFeature,
		meetsMulticlassRequirements,
		checkFeatPrerequisites,
		getSpeed,
		getSize,
		computeAc,
		getWeaponAction,
		averageHpAtLevel1,
		getHpBonusPerLevel,
		proficiencyText,
		GENERIC_RACE_ENTRIES,
		MULTICLASS_SLOTS,
		getMulticlassCasterLevel,
		getCharacterSpellSlots,
		isAsiFeature,
		getMulticlassProficiencies,
		getFixedAdditionalSpells,
		getSpellOptionNames,
		getSpellBlockName,
		matchSubclass,
		getAdditionalSpellBlock,
		getExpandedSpells,
		getAbilityPriority,
		recommendStandardAssign,
		recommendPointBuy,
		recommendBonusPicks,
		rankSkills,
		rankSpells,
	};
})(globalThis);
