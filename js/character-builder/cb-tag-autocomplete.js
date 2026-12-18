/**
 * "@" autocomplete for text fields: type "@" and part of a name (e.g. "@fireb") to pick site content
 * (spells, items, creatures, conditions, feats…) and insert a renderer tag like {@spell Fireball|PHB}.
 * Uses the site's search index (the same one as "Search everywhere").
 */
import {OmnisearchBacking} from "../omnisearch/omnisearch-backing.js";

const RE_TRIGGER = /(?:^|[\s(["'])@([^\s@{}|][^@{}|\n]{0,40})$/;
const MAX_RESULTS = 8;

/** The renderer tag for a search result, or null if that kind of content can't be tagged. */
function getTagForResult (doc) {
	const prop = Parser.CAT_ID_TO_PROP?.[doc.c];
	if (!prop) return null;
	const tag = Parser.getPropTag(prop);
	if (!tag || !Renderer.tag?.TAG_LOOKUP?.[tag]) return null;
	const name = doc.n;
	const src = doc.s;
	return `{@${tag} ${name}${src ? `|${src}` : ""}}`;
}

let elMenu = null;
let menuState = null;

function closeMenu () {
	if (elMenu) elMenu.remove();
	elMenu = null;
	menuState = null;
}

function positionMenu (input) {
	const r = input.getBoundingClientRect();
	elMenu.style.left = `${Math.round(r.left + window.scrollX)}px`;
	elMenu.style.top = `${Math.round(r.bottom + window.scrollY + 2)}px`;
	elMenu.style.width = `${Math.max(260, Math.min(420, r.width))}px`;
}

function insertTag (input, start, end, tagText) {
	const val = input.value;
	input.value = `${val.slice(0, start)}${tagText}${val.slice(end)}`;
	const caret = start + tagText.length;
	input.setSelectionRange(caret, caret);
	input.dispatchEvent(new Event("input", {bubbles: true}));
	input.focus();
}

function renderMenu (input, results, {start, end}) {
	if (!results.length) { closeMenu(); return; }
	if (!elMenu) {
		elMenu = document.createElement("div");
		elMenu.className = "cb-tagac";
		elMenu.setAttribute("role", "listbox");
		document.body.appendChild(elMenu);
	}
	menuState = {input, results, start, end, active: 0};
	elMenu.innerHTML = "";
	results.forEach((r, ix) => {
		const row = document.createElement("button");
		row.type = "button";
		row.className = `cb-tagac__row ${ix === 0 ? "cb-tagac__row--active" : ""}`;
		row.setAttribute("role", "option");
		row.innerHTML = `<span class="cb-tagac__name">${String(r.doc.n).qq()}</span><span class="cb-tagac__meta">${String(Parser.CAT_ID_TO_FULL[r.doc.c] || "").qq()}${r.doc.s ? ` • ${Parser.sourceJsonToAbv(r.doc.s).qq()}` : ""}</span>`;
		// mousedown (not click) so the field doesn't lose focus first
		row.addEventListener("mousedown", (evt) => {
			evt.preventDefault();
			insertTag(input, start, end, r.tag);
			closeMenu();
		});
		elMenu.appendChild(row);
	});
	const hint = document.createElement("div");
	hint.className = "cb-tagac__hint";
	hint.textContent = "↑↓ to choose • Enter to insert • Esc to close";
	elMenu.appendChild(hint);
	positionMenu(input);
}

function setActive (ix) {
	if (!menuState || !elMenu) return;
	menuState.active = (ix + menuState.results.length) % menuState.results.length;
	[...elMenu.querySelectorAll(".cb-tagac__row")].forEach((row, i) => row.classList.toggle("cb-tagac__row--active", i === menuState.active));
}

/**
 * Turn on "@" autocomplete for an input or textarea.
 * @param {HTMLInputElement|HTMLTextAreaElement} input
 */
export function attachTagAutocomplete (input) {
	if (!input || input.__cbTagAc) return;
	input.__cbTagAc = true;
	let timer = null;
	let seq = 0;

	const onInput = () => {
		clearTimeout(timer);
		const caret = input.selectionStart ?? input.value.length;
		const before = input.value.slice(0, caret);
		const m = RE_TRIGGER.exec(before);
		if (!m || m[1].trim().length < 2) { closeMenu(); return; }
		const term = m[1].trim();
		const start = caret - m[1].length - 1; // the "@"
		timer = setTimeout(async () => {
			const mySeq = ++seq;
			let results = [];
			try {
				results = (await OmnisearchBacking.pGetResults(term))
					.map(r => ({doc: r.doc, tag: getTagForResult(r.doc)}))
					.filter(r => r.tag)
					.slice(0, MAX_RESULTS);
			} catch (e) {
				results = [];
			}
			if (mySeq !== seq || document.activeElement !== input) return;
			renderMenu(input, results, {start, end: caret});
		}, 150);
	};

	input.addEventListener("input", onInput);
	input.addEventListener("keydown", (evt) => {
		if (!menuState || menuState.input !== input) return;
		if (evt.key === "ArrowDown") { evt.preventDefault(); evt.stopPropagation(); setActive(menuState.active + 1); } else if (evt.key === "ArrowUp") { evt.preventDefault(); evt.stopPropagation(); setActive(menuState.active - 1); } else if (evt.key === "Enter" || evt.key === "Tab") {
			evt.preventDefault();
			evt.stopPropagation();
			const r = menuState.results[menuState.active];
			if (r) insertTag(input, menuState.start, menuState.end, r.tag);
			closeMenu();
		} else if (evt.key === "Escape") { evt.preventDefault(); evt.stopPropagation(); closeMenu(); }
	}, true);
	input.addEventListener("blur", () => setTimeout(() => { if (menuState?.input === input) closeMenu(); }, 150));
}

/** Attach to every text input/textarea under `root` (marked with data-tag-ac or all, if `isAll`). */
export function attachTagAutocompleteAll (root, {selector = "textarea, input[data-tag-ac]"} = {}) {
	root?.querySelectorAll?.(selector).forEach(attachTagAutocomplete);
}

window.addEventListener("scroll", () => { if (menuState) positionMenu(menuState.input); }, true);
window.addEventListener("resize", () => { if (menuState) positionMenu(menuState.input); });

globalThis.CbTagAutocomplete = {attachTagAutocomplete, attachTagAutocompleteAll};
