import {SITE_STYLE__CLASSIC, SITE_STYLE__ONE} from "./consts.js";
import {VetoolsConfig} from "./utils-config/utils-config-config.js";

/**
 * Fork: the site supports both the 2014 ("classic") and 2024 ("one") rulesets. The active ruleset is the
 * "Ruleset" setting (config `styleSwitcher.style`, default classic), which drives styling, rules behaviour
 * and which edition's content is shown by default.
 */
export class RulesetUtil {
	static RULESET_CLASSIC = SITE_STYLE__CLASSIC;
	static RULESET_MODERN = SITE_STYLE__ONE;

	static getRuleset () {
		return VetoolsConfig.get("styleSwitcher", "style") === SITE_STYLE__ONE ? SITE_STYLE__ONE : SITE_STYLE__CLASSIC;
	}

	static isClassic () { return this.getRuleset() === SITE_STYLE__CLASSIC; }

	/** True for content from the 2024 revision onwards (published on/after the 2024 PHB). */
	static isModernSource (source) {
		if (!source) return false;
		return !SourceUtil.isClassicSource(source);
	}

	/**
	 * Make a Misc. filter's default hidden items follow the ruleset:
	 *  - Classic: hide 2024-rules content; show 2014 entries even though they were reprinted in 2024.
	 *  - Modern: upstream behaviour (hide "Reprinted", i.e. the superseded 2014 versions).
	 */
	static getMiscDeselFn (deselFn, {tagRules2024}) {
		if (!this.isClassic()) return deselFn;
		return (it) => {
			if (it === tagRules2024) return true;
			if (it === "Reprinted") return false;
			return deselFn ? deselFn(it) : false;
		};
	}
}

globalThis.RulesetUtil = RulesetUtil;
