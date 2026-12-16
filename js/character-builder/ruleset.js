"use strict";

/**
 * Fork: ruleset helpers for the character builder (2014 "classic" vs 2024 "one").
 *
 * The site data contains both editions side by side (e.g. Fighter|PHB and Fighter|XPHB, each with its own
 * class features and a copy of every subclass). The builder must only ever see one edition at a time:
 *  - new characters use the site's Ruleset setting;
 *  - existing characters keep the edition they were built with (stored as `ruleset`, or inferred from their
 *    class sources for characters created before this was recorded).
 */
class CharacterRuleset {
	static CLASSIC = "classic";
	static MODERN = "one";

	/** The site's Ruleset setting. */
	static getSiteRuleset () {
		if (globalThis.RulesetUtil?.getRuleset) return globalThis.RulesetUtil.getRuleset();
		try {
			return JSON.parse(localStorage.getItem("config") || "{}")?.styleSwitcher?.style === this.MODERN ? this.MODERN : this.CLASSIC;
		} catch (e) {
			return this.CLASSIC;
		}
	}

	/** True for sources from the 2024 revision onwards. */
	static isModernSource (source) {
		if (!source) return false;
		if (typeof SourceUtil !== "undefined" && SourceUtil.isClassicSource) {
			try {
				return !SourceUtil.isClassicSource(source);
			} catch (e) { /* fall through */ }
		}
		return /^X(PHB|DMG|MM)$/.test(source);
	}

	/** The edition a character is built with. */
	static getForCharacter (character) {
		if (character?.ruleset === this.CLASSIC || character?.ruleset === this.MODERN) return character.ruleset;
		const classes = Array.isArray(character?.class) ? character.class : [];
		if (classes.length) return classes.some(c => this.isModernSource(c?.source)) ? this.MODERN : this.CLASSIC;
		return this.getSiteRuleset();
	}

	static _isEntityForRuleset (ent, ruleset) {
		if (ent?.edition === "one" || ent?.edition === "classic") return (ent.edition === "one") === (ruleset === this.MODERN);
		return this.isModernSource(ent?.source) === (ruleset === this.MODERN);
	}

	/**
	 * Narrow a `data/class/class-*.json` file to one edition: the matching class entry, and only the
	 * subclasses/features that belong to it (deduplicated).
	 */
	static filterClassFile (classJson, ruleset = this.getSiteRuleset()) {
		const classes = Array.isArray(classJson?.class) ? classJson.class : [];
		if (classes.length <= 1 && !classes.some(c => c?.edition)) return classJson;

		const pick = classes.find(c => this._isEntityForRuleset(c, ruleset)) || classes[0];
		if (!pick) return classJson;
		const classSource = pick.source;
		const belongs = (it) => (it.classSource || "PHB") === classSource;

		const seen = new Set();
		const subclass = (classJson.subclass || [])
			.filter(belongs)
			.filter(sc => {
				const k = `${sc.name}|${sc.source}`;
				if (seen.has(k)) return false;
				seen.add(k);
				return true;
			});

		return {
			...classJson,
			class: [pick],
			subclass,
			classFeature: (classJson.classFeature || []).filter(belongs),
			subclassFeature: (classJson.subclassFeature || []).filter(belongs),
		};
	}

	/**
	 * Level at which a class gains its subclass, read from the class data (`gainSubclassFeature`).
	 * 2014: Cleric/Sorcerer/Warlock 1, Druid/Wizard 2, others 3. 2024: always 3.
	 */
	static getSubclassLevel (classEntry) {
		// Raw data: [{classFeature: "Divine Domain|Cleric||1", gainSubclassFeature: true}, ...]
		// Dereferenced (DataUtil.class.loadJSON): [[{name, level: 1, gainSubclassFeature: true, ...}], ...]
		const marker = (classEntry?.classFeatures || []).flat().find(f => f && typeof f === "object" && f.gainSubclassFeature);
		if (marker?.level) return marker.level;
		const lvl = marker?.classFeature ? Number(String(marker.classFeature).split("|")[3]) : NaN;
		return Number.isFinite(lvl) && lvl > 0 ? lvl : 3;
	}

	/**
	 * Narrow a list of races/backgrounds/feats to one edition.
	 *  - Classic: drop 2024-revision content.
	 *  - Modern: drop entries superseded by a 2024 reprint (keep other older content, which is still usable).
	 */
	static filterOptions (entities, ruleset = this.getSiteRuleset()) {
		const list = Array.isArray(entities) ? entities : [];
		if (ruleset === this.MODERN) return list.filter(e => !e?.reprintedAs?.length);
		return list.filter(e => !this.isModernSource(e?.source));
	}
}

globalThis.CharacterRuleset = CharacterRuleset;
