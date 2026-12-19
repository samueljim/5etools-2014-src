/**
 * Character builder data: loads 5etools data once and narrows it to one ruleset (2014 "classic" / 2024 "one").
 * Uses the same loaders as the rest of the site, so subraces arrive merged ("Dwarf (Hill)"), class features
 * arrive dereferenced and grouped by level, and homebrew/prerelease handling matches the list pages.
 */

const R = () => globalThis.CbRules;
const RS = () => globalThis.CharacterRuleset;

const isOfficialSource = (src) => {
	if (!src) return false;
	if (typeof SourceUtil === "undefined") return true;
	return !SourceUtil.isNonstandardSource(src) && !SourceUtil.isPrereleaseSource?.(src);
};

const uidOf = (ent) => `${ent.name}|${ent.source}`.toLowerCase();

export class CbData {
	static _cache = new Map();

	/** @returns {Promise<CbData>} */
	static async pGet (ruleset) {
		if (!this._cache.has(ruleset)) {
			const p = new CbData(ruleset)._pLoad();
			this._cache.set(ruleset, p);
			p.catch(() => this._cache.delete(ruleset));
		}
		return this._cache.get(ruleset);
	}

	constructor (ruleset) {
		this.ruleset = ruleset;
		this.races = [];
		this.classes = [];
		this.subclasses = [];
		this.backgrounds = [];
		this.feats = [];
		this.optionalFeatures = [];
		this._spells = null;
		this._items = null;
	}

	_forRuleset (list) {
		return RS().filterOptions(list, this.ruleset).filter(it => isOfficialSource(it.source));
	}

	async _pLoad () {
		const [races, cls, bgs, feats, optf] = await Promise.all([
			DataUtil.race.loadJSON(),
			DataUtil.class.loadJSON(),
			DataUtil.background.loadJSON(),
			DataUtil.feat.loadJSON(),
			DataUtil.optionalfeature.loadJSON(),
		]);

		this.races = this._forRuleset(races.race || [])
			.filter(r => !r._isBaseRace || !(races.race || []).some(o => o._baseName === r.name && o !== r))
			.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));

		// One class entry per class name, in this ruleset's edition (data holds Fighter|PHB and Fighter|XPHB)
		const byName = new Map();
		for (const c of (cls.class || [])) {
			if (c.isSidekick || !isOfficialSource(c.source)) continue;
			if (!byName.has(c.name)) byName.set(c.name, []);
			byName.get(c.name).push(c);
		}
		this.classes = [...byName.values()]
			.map(list => list.find(c => this._isClassForRuleset(c))
				// A class with no version for this edition: classic keeps older classes only; modern keeps
				// non-reprinted older classes (as the rules allow) but not 2014 versions of reprinted ones
				|| list.find(c => this.ruleset === "one" ? !c.reprintedAs?.length : !RS().isModernSource(c.source))
				|| null)
			.filter(Boolean)
			.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));

		const seenSc = new Set();
		this.subclasses = (cls.subclass || []).filter(sc => {
			const parent = this.classes.find(c => c.name === sc.className);
			if (!parent || (sc.classSource || "PHB") !== parent.source) return false;
			if (!isOfficialSource(sc.source)) return false;
			// 2024: skip older subclasses the data marks as replaced by a 2024 version (Bladesinging → Bladesinger)
			if (this.ruleset === "one" && sc.reprintedAs?.length) return false;
			const k = `${sc.className}|${sc.name}|${sc.source}`;
			if (seenSc.has(k)) return false;
			seenSc.add(k);
			return true;
		});

		this.backgrounds = this._forRuleset(bgs.background || []).sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
		this.feats = this._forRuleset(feats.feat || []).sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
		this.optionalFeatures = this._forRuleset(optf.optionalfeature || []).sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
		return this;
	}

	/** Player's Handbook scope: the core book for this edition (+ Artificer, the only non-PHB core class). */
	isCoreSource (src) {
		const s = String(src || "").toUpperCase();
		if (this.ruleset === "one") return ["XPHB", "EFA"].includes(s);
		return ["PHB", "TCE"].includes(s);
	}

	_isClassForRuleset (c) {
		if (c.edition === "one" || c.edition === "classic") return (c.edition === "one") === (this.ruleset === "one");
		return RS().isModernSource(c.source) === (this.ruleset === "one");
	}

	getSubclassesFor (cls) {
		return this.subclasses.filter(sc => sc.className === cls.name).sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
	}

	/**
	 * A species' versions (2024 Elf lineages, Tiefling legacies, Dragonborn ancestries, Goliath giant ancestries,
	 * MPMM Aasimar/Kobold/Shifter options, Custom Lineage…) as full entities, each named "<Base>; <Version>".
	 */
	getRaceVersions (race) {
		if (!race?._versions?.length) return [];
		const cache = (this._raceVersionCache ||= new Map());
		const k = uidOf(race);
		if (!cache.has(k)) {
			let vers = [];
			try {
				race.__prop ||= "race";
				vers = DataUtil.generic.getVersions(race).filter(v => v && v.name);
			} catch (e) {
				console.warn("Couldn't expand species versions", race.name, e);
			}
			cache.set(k, vers);
		}
		return cache.get(k);
	}

	/** Species (or one of its versions) for a sheet's {name, source, version}. */
	findRace ({name, source, version} = {}) {
		if (!name) return null;
		const lc = String(name).toLowerCase();
		const base = this.races.find(r => r.name.toLowerCase() === lc && (!source || r.source.toLowerCase() === String(source).toLowerCase()))
			|| this.races.find(r => r.name.toLowerCase() === lc)
			|| null;
		if (!base || !version) return base;
		const v = String(version).toLowerCase();
		return this.getRaceVersions(base).find(x => x.name.toLowerCase() === v) || base;
	}

	find (list, uid) {
		if (!uid) return null;
		const lc = String(uid).toLowerCase();
		return this[list].find(it => uidOf(it) === lc) || null;
	}

	findFeat (uidOrName) {
		const [name, source] = String(uidOrName).split("|");
		const lc = name.replace(/;.*$/, "").trim().toLowerCase(); // "magic initiate; wizard" -> "magic initiate"
		return this.feats.find(f => f.name.toLowerCase() === lc && (!source || f.source.toLowerCase() === source.toLowerCase()))
			|| this.feats.find(f => f.name.toLowerCase() === lc)
			|| null;
	}

	getFeatsByCategory (categories) {
		const cats = new Set((categories || []).map(c => String(c).toUpperCase()));
		return this.feats.filter(f => cats.has(String(f.category || "").toUpperCase()));
	}

	getOptionalFeaturesByType (types) {
		const set = new Set(types || []);
		return this.optionalFeatures.filter(of => (of.featureType || []).some(t => set.has(t)));
	}

	async pGetSpells () {
		if (!this._spells) {
			this._spells = DataUtil.spell.loadJSON().then(d => {
				// Every published spell (incl. adventures like LLK); only playtest/prerelease and homebrew are left out
				const all = (d.spell || []).filter(sp => sp.source && !SourceUtil.isPrereleaseSource?.(sp.source));
				// Classic: 2014-era spells; Modern: drop spells superseded by a 2024 reprint
				return RS().filterOptions(all, this.ruleset);
			});
		}
		return this._spells;
	}

	/** Spells on a class's list (matching this edition's class source), up to `maxLevel`. */
	async pGetClassSpells (cls, maxLevel) {
		return (await this.pGetClassSpellsDetailed(cls, maxLevel)).map(it => it.sp);
	}

	/**
	 * Every spell a class (+ subclass, + subclass option like Genie "Marid") can take, from the site's spell lists:
	 * the class list, the class's optional expanded list (Tasha's), and subclass lists (e.g. Eldritch Knight and
	 * Arcane Trickster use the Wizard list, Divine Soul the Cleric list). [{sp, origin}] — origin null = class list.
	 */
	async pGetClassSpellsDetailed (cls, maxLevel, {subclass = null, subSubclass = null} = {}) {
		const spells = await this.pGetSpells();
		const isCls = (c) => c?.name === cls.name && (c.source || "PHB") === cls.source;
		const isSub = (e) => subclass && isCls(e.class)
			&& (e.subclass?.shortName === subclass.shortName || e.subclass?.name === subclass.name)
			// Shared entries list several options at once (Circle of the Land: "Arctic/Forest")
			&& (!e.subclass?.subSubclass || String(e.subclass.subSubclass).split("/").map(x => x.trim()).includes(subSubclass));
		const out = [];
		for (const sp of spells) {
			if (sp.level > maxLevel) continue;
			if ((Renderer.spell.getCombinedClasses(sp, "fromClassList") || []).some(isCls)) { out.push({sp, origin: null}); continue; }
			const variant = (Renderer.spell.getCombinedClasses(sp, "fromClassListVariant") || []).find(isCls);
			if (variant) { out.push({sp, origin: `Optional${variant.definedInSource ? ` (${Parser.sourceJsonToAbv(variant.definedInSource)})` : ""}`}); continue; }
			if ((Renderer.spell.getCombinedClasses(sp, "fromSubclass") || []).some(isSub)) out.push({sp, origin: `${subclass.shortName || subclass.name}${subSubclass ? ` (${subSubclass})` : ""}`});
		}
		return out.sort((a, b) => a.sp.level - b.sp.level || SortUtil.ascSortLower(a.sp.name, b.sp.name));
	}

	async pGetItems () {
		if (!this._items) {
			this._items = Renderer.item.pBuildList().then(items => items.filter(it => isOfficialSource(it.source)));
		}
		return this._items;
	}

	async pFindItem (uid) {
		const items = await this.pGetItems();
		const [name, source] = String(uid).split("|");
		const lc = name.toLowerCase();
		const src = (source || (this.ruleset === "one" ? "XPHB" : "PHB")).toLowerCase();
		return items.find(it => it.name.toLowerCase() === lc && it.source.toLowerCase() === src)
			|| items.find(it => it.name.toLowerCase() === lc)
			|| null;
	}

	/** Items matching a starting-equipment placeholder like "weaponMartial", "setGaming", "focusSpellcastingArcane". */
	async pGetItemsForEquipmentType (equipmentType) {
		const items = (await this.pGetItems()).filter(it => !it._isItemGroup && (!it.rarity || it.rarity === "none"));
		const ed = (it) => this.ruleset === "one" ? RS().isModernSource(it.source) : !RS().isModernSource(it.source);
		const pick = (fn) => items.filter(it => ed(it) && fn(it)).sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
		const t = (it) => String(it.type || "").split("|")[0];
		switch (equipmentType) {
			case "weaponMartial": return pick(it => it.weaponCategory === "martial");
			case "weaponMartialMelee": return pick(it => it.weaponCategory === "martial" && t(it) === "M");
			case "weaponMartialRanged": return pick(it => it.weaponCategory === "martial" && t(it) === "R");
			case "weaponSimple": return pick(it => it.weaponCategory === "simple");
			case "weaponSimpleMelee": return pick(it => it.weaponCategory === "simple" && t(it) === "M");
			case "weaponSimpleRanged": return pick(it => it.weaponCategory === "simple" && t(it) === "R");
			case "instrumentMusical": return pick(it => t(it) === "INS");
			case "setGaming": return pick(it => t(it) === "GS");
			case "toolArtisan": return pick(it => t(it) === "AT");
			case "focusSpellcastingArcane": return pick(it => it.focus === true || (Array.isArray(it.focus) && it.focus.includes("Sorcerer")) || /arcane focus/i.test(it.name) || (t(it) === "SCF" && /orb|crystal|rod|staff|wand/i.test(it.name)));
			case "focusSpellcastingDruidic": return pick(it => t(it) === "SCF" && /sprig|totem|staff|wand|yew/i.test(it.name));
			case "focusSpellcastingHoly": return pick(it => t(it) === "SCF" && /amulet|emblem|reliquary/i.test(it.name));
			default: return [];
		}
	}
}

globalThis.CbData = CbData;
