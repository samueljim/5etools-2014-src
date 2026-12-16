import {
	ESLINT_CONFIG_BASE,
	ESLINT_CONFIG_BROWSER,
	ESLINT_CONFIG_JEST,
	ESLINT_CONFIG_NODE,
	ESLINT_CONFIG_NO_CONSOLE,
	ESLINT_CONFIG_VETOOLS,
} from "5etools-utils/eslint/eslint-config.js";
import {CONFIG_IGNORES} from "./test/eslint/eslint-config.js";

export default [
	...ESLINT_CONFIG_BASE,
	ESLINT_CONFIG_BROWSER,
	ESLINT_CONFIG_VETOOLS,
	{
		...ESLINT_CONFIG_NODE,
		files: [
			"build/**/*.js",
			"node/**/*.js",
			"test/**/*.js",
		],
	},
	{
		...ESLINT_CONFIG_JEST,
		files: ["test/**/*.js"],
	},
	ESLINT_CONFIG_NO_CONSOLE,
	{
		files: [
			"js/render.js",
			"js/render-dice.js",
			"js/utils.js",
			"js/utils-dataloader/**/*.js",
			"js/dmscreen.js",
			"js/dmscreen/dmscreen-panel.js",
			"js/dmscreen/panels/dmscreen-panels.js",
			"js/omnisearch/omnisearch-backing.js",
			"js/parser.js",
			"node/build-sw.mjs",
		],
		rules: {
			// Fork character/dice instrumentation — preserve behavior, defer style cleanup
			"no-console": "off",
			"brace-style": "off",
			"no-mixed-spaces-and-tabs": "off",
			"no-return-await": "off",
			"vet-jquery/jquery": "off",
		},
	},
	{
		// FORK: globals provided at runtime by the legacy-API compat block in `js/utils.js` and by fork scripts
		files: ["js/**/*.js"],
		languageOptions: {
			globals: {
				"ee": "readonly",
				"e_": "readonly",
				"es": "readonly",
				"em": "readonly",
				"$$": "readonly",
				"CharacterManager": "readonly",
				"CharacterP2P": "readonly",
				"CharacterTagAutocomplete": "readonly",
			},
		},
	},
	CONFIG_IGNORES,
];
