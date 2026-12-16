import {
	PANEL_TYP_ADVENTURE_DYNAMIC_MAP,
	PANEL_TYP_COUNTER,
	PANEL_TYP_GENERIC_EMBED,
	PANEL_TYP_INITIATIVE_TRACKER, PANEL_TYP_INITIATIVE_TRACKER_CREATURE_VIEWER,
	PANEL_TYP_INITIATIVE_TRACKER_PLAYER_V0,
	PANEL_TYP_INITIATIVE_TRACKER_PLAYER_V1, PANEL_TYP_MONEY_CONVERTER, PANEL_TYP_TEXTBOX, PANEL_TYP_TIME_TRACKER, PANEL_TYP_TUBE, PANEL_TYP_TWITCH, PANEL_TYP_TWITCH_CHAT, PANEL_TYP_UNIT_CONVERTER,
	PANEL_TYP_CHARACTERS,
} from "../dmscreen-consts.js";
import {InitiativeTracker} from "./initiativetracker/dmscreen-initiativetracker.js";
import {DmScreenPanelAppGenericEmbed} from "./dmscreen-panelapp-genericembed.js";
import {InitiativeTrackerPlayerV0, InitiativeTrackerPlayerV1} from "./dmscreen-panelapp-playerinitiativetracker.js";
import {InitiativeTrackerCreatureViewer} from "../dmscreen-initiativetrackercreatureviewer.js";
import {Counter} from "./dmscreen-panelapp-counter.js";
import {NoteBox} from "./dmscreen-panelapp-notebox.js";
import {UnitConverter} from "./dmscreen-panelapp-unitconverter.js";
import {MoneyConverter} from "./dmscreen-panelapp-moneyconverter.js";
import {TimeTracker} from "./dmscreen-panelapp-timetracker.js";
import {DmScreenPanelAppTwitch} from "./dmscreen-panelapp-twitch.js";
import {DmScreenPanelAppTwitchChat} from "./dmscreen-panelapp-twitchchat.js";
import {DmMapper} from "./dmscreen-panelapp-mapper.js";
import {DmScreenPanelAppYouTube} from "./dmscreen-panelapp-youtube.js";
import {DmScreenPanelAppBase} from "./dmscreen-panelapp-base.js";
// CharacterManager is available globally via character-manager.js script tag

export class PanelContentManagerFactory {
	static _PANEL_TYPES = {};

	static registerPanelType ({panelType, Cls}) {
		this._PANEL_TYPES[panelType] = Cls;
	}

	/* -------------------------------------------- */

	static async pFromSavedState ({board, saved, ixTab, panel}) {
		if (!this._PANEL_TYPES[saved.t]) return undefined;

		const ContentManager = new this._PANEL_TYPES[saved.t]({board, panel});
		await ContentManager.pLoadState({ixTab, saved});

		return true;
	}

	/* -------------------------------------------- */

	static getSaveableContent (
		{
			type,
			toSaveTitle,
			panelApp,
		},
	) {
		if (!this._PANEL_TYPES[type]) return undefined;

		return this._PANEL_TYPES[type]
			.getSaveableContent({
				type,
				toSaveTitle,
				panelApp,
			});
	}
}

/* -------------------------------------------- */

class _PanelContentManager {
	static _PANEL_TYPE = null;
	static _TITLE = null;
	static _IS_STATELESS = false;

	static _register () {
		PanelContentManagerFactory.registerPanelType({panelType: this._PANEL_TYPE, Cls: this});
		return null;
	}

	static getSaveableContent (
		{
			type,
			toSaveTitle,
			panelApp,
		},
	) {
		return {
			t: type,
			r: toSaveTitle,
			s: this._IS_STATELESS
				? {}
				: panelApp.getState(),
		};
	}

	/* -------------------------------------------- */

	constructor (
		{
			board,
			panel,
		},
	) {
		this._board = board;
		this._panel = panel;
	}

	/* -------------------------------------------- */

	/**
	 * @abstract
	 * @return {*}
	 */
	_getPanelApp ({state}) {
		throw new Error("Unimplemented!");
	}

	async pDoPopulate ({state = {}, title = null} = {}) {
		const panelApp = this._getPanelApp({state});

		this._panel.setEleContentTab({
			panelType: this.constructor._PANEL_TYPE,
			contentMeta: state,
			panelApp,
			eleContent: veT`<div class="panel-content-wrapper-inner"></div>`.vee.appends(panelApp.getPanelElement()),
			title: title || this.constructor._TITLE,
			tabCanRename: true,
		});

		this._board.fireBoardEvent({type: "panelPopulate", payload: {type: this.constructor._PANEL_TYPE}});
	}

	_doHandleTabRenamed ({ixTab, saved}) {
		if (saved.r != null) this._panel.tabDatas[ixTab].tabRenamed = true;
	}

	_mutMigrateState ({saved}) { /* Implement as required */ }

	async pLoadState ({ixTab, saved}) {
		this._mutMigrateState({saved});
		await this.pDoPopulate({state: saved.s, title: saved.r});
		this._doHandleTabRenamed({ixTab, saved});
	}
}

export class PanelContentManager_InitiativeTracker extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_INITIATIVE_TRACKER;
	static _TITLE = "Initiative Tracker";

	static _ = this._register();

	_getPanelApp ({state}) {
		return InitiativeTracker.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_InitiativeTrackerCreatureViewer extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_INITIATIVE_TRACKER_CREATURE_VIEWER;
	static _TITLE = "Creature Viewer";
	static _IS_STATELESS = true;

	static _ = this._register();

	_getPanelApp ({state}) {
		return InitiativeTrackerCreatureViewer.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_InitiativeTrackerPlayerViewV1 extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_INITIATIVE_TRACKER_PLAYER_V1;
	static _TITLE = "Initiative Tracker";
	static _IS_STATELESS = true;

	static _ = this._register();

	_getPanelApp ({state}) {
		return InitiativeTrackerPlayerV1.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_InitiativeTrackerPlayerViewV0 extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_INITIATIVE_TRACKER_PLAYER_V0;
	static _TITLE = "Initiative Tracker";
	static _IS_STATELESS = true;

	static _ = this._register();

	_getPanelApp ({state}) {
		return InitiativeTrackerPlayerV0.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_Counter extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_COUNTER;
	static _TITLE = "Counter";

	static _ = this._register();

	_getPanelApp ({state}) {
		return Counter.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_NoteBox extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_TEXTBOX;
	static _TITLE = "Notes";

	static _ = this._register();

	_getPanelApp ({state}) {
		return NoteBox.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_UnitConverter extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_UNIT_CONVERTER;
	static _TITLE = "Unit Converter";

	static _ = this._register();

	_getPanelApp ({state}) {
		return UnitConverter.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_MoneyConverter extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_MONEY_CONVERTER;
	static _TITLE = "Coin Converter";

	static _ = this._register();

	_getPanelApp ({state}) {
		return MoneyConverter.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_TimeTracker extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_TIME_TRACKER;
	static _TITLE = "Time Tracker";

	static _ = this._register();

	_getPanelApp ({state}) {
		return TimeTracker.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_DynamicMap extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_ADVENTURE_DYNAMIC_MAP;
	static _TITLE = "Map Viewer";

	static _ = this._register();

	_getPanelApp ({state}) {
		return DmMapper.getPanelApp({board: this._board, savedState: state});
	}
}

class CharactersPanelApp extends DmScreenPanelAppBase {
	constructor (...args) {
		super(...args);
		this._selCharacter = null;
		this._eleContent = null;
		this._currentCharacterId = null;
		this._characterUpdateListener = null;
	}

	_getPanelElement (board, state) {
		const wrpPanel = veT`<div class="ve-flex-col ve-h-100 min-h-0"></div>`;

		const selCharacter = veT`<select class="ve-form-control ve-input-xs" title="Select Character">
			<option value="">Select a character...</option>
		</select>`;
		const btnRefresh = veT`<button type="button" class="ve-btn ve-btn-xs ve-btn-default ve-ml-2" title="Refresh Characters">
			<span class="glyphicon glyphicon-refresh"></span>
		</button>`;
		const eleContent = veT`<div class="ve-flex-col min-h-0 ve-h-100 ve-overflow-y-auto"></div>`;

		veT`<div class="ve-p-2 ve-flex-v-center">
			<label class="ve-mr-2">Character:</label>
			${selCharacter}
			${btnRefresh}
		</div>`.vee.appendTo(wrpPanel);
		eleContent.vee.appendTo(wrpPanel);

		this._selCharacter = selCharacter;
		this._eleContent = eleContent;

		const loadCharacters = async () => {
			try {
				const summaries = await CharacterManager.loadCharacterSummaries();
				selCharacter.vee.empty().vee.appends(`<option value="">Select a character...</option>`);
				summaries.forEach(summary => {
					selCharacter.vee.appends(
						veT`<option></option>`
							.vee.val(summary.id)
							.vee.attr("data-name", summary.name)
							.vee.txt(summary.name),
					);
				});
			} catch (error) {
				console.warn("Failed to load character summaries for DM screen:", error);
			}
		};

		this._characterUpdateListener = (characters) => {
			if (!this._currentCharacterId) return;

			const updatedCharacter = characters.find(c => {
				const id = CharacterManager._generateCompositeId(c.name, c.source);
				return id === this._currentCharacterId;
			});
			if (!updatedCharacter) return;

			if (!globalThis._CHARACTER_EDIT_DATA) globalThis._CHARACTER_EDIT_DATA = {};
			globalThis._CHARACTER_EDIT_DATA[this._currentCharacterId] = updatedCharacter;

			this._renderCharacter(updatedCharacter);
		};

		CharacterManager.addListener(this._characterUpdateListener);

		selCharacter.vee.onn("change", async () => {
			const characterId = selCharacter.vee.val();
			if (!characterId) {
				eleContent.vee.empty();
				this._currentCharacterId = null;
				board.doSaveStateDebounced();
				return;
			}

			eleContent.vee.html(`<div class="ve-p-2 ve-text-center">Loading character...</div>`);
			this._currentCharacterId = characterId;
			board.doSaveStateDebounced();

			try {
				const character = await CharacterManager.ensureFullCharacter(characterId);
				if (character) {
					if (!globalThis._CHARACTER_EDIT_DATA) globalThis._CHARACTER_EDIT_DATA = {};
					globalThis._CHARACTER_EDIT_DATA[characterId] = character;
					this._renderCharacter(character);
				} else {
					eleContent.vee.html(`<div class="ve-p-2 text-danger">
						Character not found or failed to load
						${!navigator.onLine ? " (you are offline)" : ""}
					</div>`);
				}
			} catch (error) {
				console.warn("Failed to load character:", error);
				eleContent.vee.html(`<div class="ve-p-2 text-danger">
					Error: ${(error.message || "Failed to load character").qq()}
				</div>`);
				this._currentCharacterId = null;
			}
		});

		btnRefresh.vee.onn("click", () => loadCharacters());

		loadCharacters().then(() => {
			if (state?.selectedCharacter) {
				selCharacter.vee.val(state.selectedCharacter);
				selCharacter.vee.trigger("change");
			}
		});

		return wrpPanel;
	}

	_renderCharacter (character) {
		const renderedHtml = Renderer.character.getCompactRenderedString(character, {isStatic: false});
		// Avoid ve-stats (monster parchment / fixed layout) — use character sheet wrapper
		const eleStats = veT`<table class="ve-w-100 character-sheet-stats"></table>`.vee.html(renderedHtml);
		this._eleContent.vee.empty().vee.appends(eleStats);
		Renderer.character.bindListenersCompact(character, eleStats);
	}

	getState () {
		return {
			selectedCharacter: this._selCharacter?.vee.val() || "",
		};
	}
}

export class PanelContentManager_Characters extends _PanelContentManager {
	static _PANEL_TYPE = PANEL_TYP_CHARACTERS;
	static _TITLE = "Characters";
	static _IS_STATELESS = false;

	static _ = this._register();

	_getPanelApp ({state}) {
		return CharactersPanelApp.getPanelApp({board: this._board, savedState: state});
	}
}

/** @abstract */
class _PanelContentManager_EmbedBase extends _PanelContentManager {
	/**
	 * Handle legacy pre-PCM state
	 */
	_mutMigrateState_v1 ({saved}) {
		if (!saved.c) return;

		saved.s = saved.c;
		delete saved.c;
	}

	_mutMigrateState ({saved}) {
		this._mutMigrateState_v1({saved});
	}
}

export class PanelContentManager_YouTube extends _PanelContentManager_EmbedBase {
	static _PANEL_TYPE = PANEL_TYP_TUBE;
	static _TITLE = "YouTube";

	static _ = this._register();

	_getPanelApp ({state}) {
		return DmScreenPanelAppYouTube.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_Twitch extends _PanelContentManager_EmbedBase {
	static _PANEL_TYPE = PANEL_TYP_TWITCH;
	static _TITLE = "Twitch";

	static _ = this._register();

	_getPanelApp ({state}) {
		return DmScreenPanelAppTwitch.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_TwitchChat extends _PanelContentManager_EmbedBase {
	static _PANEL_TYPE = PANEL_TYP_TWITCH_CHAT;
	static _TITLE = "Twitch Chat";

	static _ = this._register();

	_getPanelApp ({state}) {
		return DmScreenPanelAppTwitchChat.getPanelApp({board: this._board, savedState: state});
	}
}

export class PanelContentManager_GenericEmbed extends _PanelContentManager_EmbedBase {
	static _PANEL_TYPE = PANEL_TYP_GENERIC_EMBED;
	static _TITLE = "Embed";

	static _ = this._register();

	_getPanelApp ({state}) {
		return DmScreenPanelAppGenericEmbed.getPanelApp({board: this._board, savedState: state});
	}
}
