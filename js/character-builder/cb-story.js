/**
 * Character story generator: a plain-prose backstory (who they are, where they come from, what happened, what they
 * want, need and fear, a secret, and why they want to be in the party), plus personality traits, ideal, bond, flaw and
 * appearance — built from the character's species (and lineage), class, subclass and its choices, background,
 * alignment, ability scores and skills.
 *
 * Each story follows one "arc" (a debt, an exile, a missing person, a pact…) chosen to suit the character, and the
 * bond and flaw come out of that same arc, so the pieces agree with each other. Every arc gives a concrete
 * reason the character needs a party — including evil characters, whose reasons keep them working with the group
 * (a contract, a worse enemy, a long game) and state the line they won't cross with their companions.
 */

/* -------------------------------------------- randomness */

/** Small seeded RNG (mulberry32) so a story can be reproduced; Math.random when no seed is given. */
function makeRng (seed = null) {
	if (seed == null) return Math.random;
	let a = (typeof seed === "number" ? seed : [...String(seed)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 1)) >>> 0;
	return () => {
		a |= 0; a = (a + 0x6D2B79F5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

class Picker {
	constructor (rng) { this.rng = rng; this._used = new Set(); }
	/** A random element, avoiding ones already used in this story where possible. */
	one (arr) {
		const list = (arr || []).filter(x => x != null && x !== "");
		if (!list.length) return "";
		const fresh = list.filter(x => !this._used.has(typeof x === "string" ? x : JSON.stringify(x)));
		const from = fresh.length ? fresh : list;
		const v = from[Math.floor(this.rng() * from.length)];
		this._used.add(typeof v === "string" ? v : JSON.stringify(v));
		return v;
	}
	chance (p) { return this.rng() < p; }
	/** Weighted pick: [[item, weight], …] */
	weighted (pairs) {
		const ok = pairs.filter(([, w]) => w > 0);
		const total = ok.reduce((a, [, w]) => a + w, 0);
		let r = this.rng() * total;
		for (const [it, w] of ok) { if ((r -= w) <= 0) return it; }
		return ok.at(-1)?.[0];
	}
}

/* -------------------------------------------- names, places, things */

const FIRST_NAMES = [
	"Aldric", "Bryn", "Cassia", "Dorran", "Edda", "Fenwick", "Galen", "Hesper", "Ilse", "Joren", "Kestrel", "Liora", "Maelis", "Nim", "Odessa", "Perrin", "Quenna",
	"Rook", "Saffi", "Tamsin", "Ulric", "Vesna", "Wren", "Yorick", "Zarya", "Bastian", "Corwin", "Delphine", "Emeric", "Fiora", "Garrow", "Hollis", "Isolde",
	"Jessamy", "Kaito", "Lucan", "Mirela", "Niall", "Orla", "Petra", "Ravi", "Sorrel", "Thane", "Una", "Varis", "Willa", "Xander", "Yselde", "Zeph", "Agathe",
];
const SURNAMES = ["Ashdown", "Blackbriar", "Coldwater", "Dunmere", "Everhart", "Fallowmere", "Greaves", "Hallow", "Ironside", "Kettleburn", "Larkspur", "Morrow",
	"Nettlefield", "Oakhollow", "Pell", "Quarry", "Ravensworth", "Saltmarsh", "Thornbury", "Underwood", "Vane", "Whitlock", "Yarrow"];
const PLACE_A = ["Ash", "Brine", "Cold", "Drown", "Elder", "Fen", "Gallow", "Hollow", "Iron", "Kings", "Lark", "Mire", "North", "Old", "Raven", "Salt", "Thorn", "Under", "Wolf", "Grey", "Red", "Black", "Silver"];
const PLACE_B = ["ford", "mere", "watch", "haven", "wick", "fall", "stead", "moor", "brook", "crag", "hythe", "gate", "barrow", "march", "reach", "spire", "well"];
const PLACE_KIND = ["the fishing village of", "the walled town of", "the mining camp at", "the river city of", "the border fort at", "the hill shrine of", "the trade crossing at", "the island of", "the logging town of", "the dockside slums of"];
const RELICS = ["a cracked silver compass that points somewhere other than north", "a sealed letter they have never dared open", "half of a broken bronze medallion", "a spellbook missing its last three pages",
	"a signet ring belonging to a house that officially no longer exists", "a jar of grave soil from their mother's tomb", "a map tattooed onto the inside of their forearm", "a key that fits no lock they have ever found",
	"a child's wooden toy soldier, scorched at one end", "a debt marker carved from bone", "a lock of hair tied with blue thread", "a dented helm with a stranger's name scratched inside", "a music box that plays a song no bard recognises"];
const FACTIONS = {
	faith: ["the Order of the Pale Lantern", "the Ninefold Choir", "the Temple of the Dawning Scale", "the Abbey of Saint Vell", "the Ashen Synod"],
	crime: ["the Velvet Knives", "the Lantern-Snuffers", "the Hook-and-Ledger crew", "the Gutter Parliament", "the Saltmarsh Syndicate"],
	military: ["the Ninth Shield Company", "the Iron Wardens", "the Grey Banner mercenaries", "the Old Crown's border legion", "the Wolf Regiment"],
	scholar: ["the Cobalt Athenaeum", "the College of Quiet Ink", "the Lamplighters' Society", "the Starwatch Observatory", "the Guild of Correct Cartography"],
	noble: ["House Vane", "House Morrow", "House Ashdown", "the Whitlock family", "the Crown's Privy Council"],
	trade: ["the Brass Compass trading company", "the Weavers' Guild", "the River Merchants' League", "the Gilded Scale bank", "the Saltroad caravanners"],
	wild: ["the Thornwood circle", "the Greycloak rangers", "the Moonfen druids", "the Antler Wardens", "the Old Hunt"],
	arcane: ["the Conclave of the Seventh Sigil", "the Violet Lodge", "the Starfall Academy", "the Society of Unfinished Workings", "the Amber Tower"],
};
const VILLAINS = ["a soft-spoken magistrate with a ledger of everyone's secrets", "a lich who still sends birthday letters", "a hag who trades in childhood memories", "a mercenary captain who never loses",
	"a dragon wearing a merchant prince's face", "a cult that sings the same hymn backwards", "a former friend who chose the other side", "a noble house that profits from every war",
	"an archmage who stopped aging the day the plague started", "a beast that only hunts on moonless nights", "a smiling inquisitor who believes they are saving everyone"];

const titleCase = (s) => String(s || "").replace(/\b\w/g, c => c.toUpperCase());
const lc = (s) => String(s || "").toLowerCase();
const article = (s) => (/^[aeiou]/i.test(String(s || "")) ? "an" : "a");
const ucFirst = (s) => String(s || "").replace(/^(\{@\w+ )?([a-z])/, (m, tag, c) => `${tag || ""}${c.toUpperCase()}`);
const sentence = (s) => { const t = ucFirst(String(s || "").trim()); return !t ? "" : /[.!?…"”]$/.test(t) ? t : `${t}.`; };
const TITLES = /^(brother|sister|sir|dame|lady|lord|captain|father|mother|master|mistress|doctor|dr\.?|old|young|saint|the)$/i;

/* -------------------------------------------- reading the character */

const ABIL_NAMES = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};

/** Group a background into a theme for origin stories, factions and quirks. */
function getBackgroundTheme (bgName) {
	const n = lc(bgName);
	const map = [
		[/acolyte|cloistered|pilgrim|faith|priest|haunted one|inheritor of the faith/, "faith"],
		[/criminal|urchin|charlatan|smuggler|spy|thief|gambler|marine|pirate|rewarded|ruined/, "crime"],
		[/soldier|guard|mercenary|knight|veteran|city watch|investigator|gate warden/, "military"],
		[/sage|scribe|scholar|student|archaeologist|researcher|astral drifter|planar philosopher|anthropologist/, "scholar"],
		[/noble|courtier|aristocrat|heir|faction agent|scion/, "noble"],
		[/guild|artisan|merchant|clan crafter|trader|farmer|carouser|cook/, "trade"],
		[/outlander|hermit|folk hero|uthgardt|wildspacer|giant foundling|feylost|witchlight|hunter|wayfarer/, "wild"],
		[/entertainer|gladiator|performer|celebrity/, "stage"],
		[/sailor|fisher|shipwright|harborfolk/, "sea"],
		[/mage|sorcery|magic|wizard/, "arcane"],
	];
	return (map.find(([re]) => re.test(n)) || [null, "wanderer"])[1];
}

function moralOf (al) { return (Array.isArray(al) ? al.join("") : String(al || "N")).includes("E") ? "evil" : String(Array.isArray(al) ? al.join("") : al).includes("G") ? "good" : "neutral"; }
function ethicOf (al) { const s = Array.isArray(al) ? al[0] : String(al || "N")[0]; return s === "L" ? "lawful" : s === "C" ? "chaotic" : "neutral"; }

/* -------------------------------------------- the people and places in this story */

function makeCast (p, ctx) {
	const person = (role) => ({role, name: `${p.one(FIRST_NAMES)} ${p.one(SURNAMES)}`, first: null});
	const cast = {
		mentor: person("mentor"),
		sibling: person("sibling"),
		rival: person("rival"),
		lover: person("lover"),
		patronNpc: person("patron"),
		home: `${p.one(PLACE_A)}${p.one(PLACE_B)}`,
		homeKind: p.one(PLACE_KIND),
		elsewhere: `${p.one(PLACE_A)}${p.one(PLACE_B)}`,
		relic: p.one(RELICS),
		villain: p.one(VILLAINS),
	};
	for (const k of ["mentor", "sibling", "rival", "lover", "patronNpc"]) cast[k].first = cast[k].name.split(" ")[0];
	const theme = ctx.theme;
	cast.faction = p.one(FACTIONS[theme] || FACTIONS[p.one(Object.keys(FACTIONS))]);
	cast.otherFaction = p.one(Object.values(FACTIONS).flat().filter(f => f !== cast.faction));
	return cast;
}

/* -------------------------------------------- origin (species + background) */

function getSpeciesLine (p, ctx, cast) {
	const sp = ctx.species;
	const ver = ctx.speciesVersion;
	const n = lc(sp);
	const lines = [];
	const verShort = ver ? lc((/\(([^)]*)\)/.exec(ver)?.[1] || ver.replace(/^[^;]+;\s*/, "")).split(";").pop().trim().replace(/\s*(lineage|legacy|ancestry)$/i, "")) : "";
	if (/elf/.test(n) && verShort) lines.push(`${ctx.first} was born among the ${/elf$/.test(verShort) ? verShort.replace(/elf$/, "elves") : `${verShort} elves`}, and carries their ways in every gesture`);
	if (/elf/.test(n)) lines.push(`Long-lived even by elven standards of patience, ${ctx.first} spent their first century being told they were "still young"`, `${ctx.first} grew up among elves who measured time in seasons and grudges in centuries`);
	if (/dwarf/.test(n)) lines.push(`${ctx.first} was raised in a dwarven hold where every family's honour was carved, literally, into the hall walls`, `In ${ctx.first}'s clan, a debt went unpaid for exactly one generation before it became a feud`);
	if (/halfling/.test(n)) lines.push(`${ctx.first} grew up in a halfling household with nine cousins, two grandmothers and absolutely no privacy`, `Halfling luck ran thin in ${ctx.first}'s family — and they all knew it`);
	if (/gnome/.test(n)) lines.push(`${ctx.first}'s gnomish family considered a day without at least one small explosion a wasted day`, `${ctx.first} was the only gnome in their burrow who preferred silence to tinkering — which worried everyone`);
	if (/dragonborn/.test(n)) lines.push(`${ctx.first}'s clan traced its lineage to ${verShort ? `${verShort} dragons` : "an ancient dragon"} and never let anyone forget it`, `Among dragonborn, ${ctx.first}'s clan was known for keeping oaths — and for the one member who didn't`);
	if (/tiefling/.test(n)) lines.push(`${ctx.first} learned early that a tiefling is blamed first and thanked last`, `${ctx.first}'s ${verShort || "infernal"} heritage showed itself on their tenth birthday, in front of the whole village`);
	if (/orc/.test(n)) lines.push(`${ctx.first} grew up being underestimated by everyone except the people they'd already beaten`, `${ctx.first}'s mother told them orcs remember every kindness and every insult, so to collect both`);
	if (/goliath/.test(n)) lines.push(`On the high peaks where ${ctx.first} was raised, every deed was scored and every score was public`, `${ctx.first}'s goliath tribe judged a life by its worthiest rival`);
	if (/aasimar/.test(n)) lines.push(`${ctx.first}'s celestial guide first spoke to them in a dream they still won't describe`, `${ctx.first} was told from childhood that they were meant for something — which is a heavy thing to tell a child`);
	if (/human/.test(n)) lines.push(`${ctx.first} was born the third of five children, which meant inheriting nothing but stubbornness`, `${ctx.first}'s family had lived in the same street for six generations — until they didn't`);
	if (/genasi/.test(n)) lines.push(`Wherever ${ctx.first} went, the weather seemed to follow — and so did the rumours`);
	if (/changeling/.test(n)) lines.push(`${ctx.first} has worn so many faces that they keep a little book reminding them which one is theirs`);
	if (/warforged/.test(n)) lines.push(`${ctx.first} was built for a war that ended before they could understand it`);
	if (/firbolg|fairy|satyr|harengon|owlin/.test(n)) lines.push(`${ctx.first} came from the fey-touched edges of the world, where bargains are law and names are dangerous`);
	if (/kenku|tabaxi|lizardfolk|tortle|yuan-ti|kobold|goblin|bugbear|hobgoblin/.test(n)) lines.push(`${ctx.first} grew up as an outsider in other people's towns, and learned to read a room before entering it`);
	if (!lines.length) lines.push(`${ctx.first} was raised far from the roads most adventurers travel`, `${ctx.first} grew up among ${sp ? `${lc(sp)} folk` : "their people"} in ${cast.homeKind} ${cast.home}`);
	return p.one(lines);
}

const ORIGINS = {
	faith: (c) => [`was raised in the cloisters of ${c.faction}, scrubbing floors before dawn prayers`, `was left as an infant on the steps of a shrine in ${c.home}, and named after the saint whose feast day it was`, `was the most promising novice of ${c.faction} — until they asked the wrong question`],
	crime: (c) => [`ran messages for ${c.faction} in the alleys of ${c.home} before they could read`, `learned to pick locks to feed a younger sibling, ${c.sibling.first}`, `was the best forger ${c.faction} ever had, and the only one to quit alive`],
	military: (c) => [`enlisted with ${c.faction} at fifteen, lying about their age`, `served three winters on the wall at ${c.home}, where nothing ever happened — until it did`, `was a quartermaster for ${c.faction}, which taught them that wars are won by whoever counts the arrows`],
	scholar: (c) => [`was apprenticed to the archivist ${c.mentor.name} at ${c.faction}`, `spent their youth copying manuscripts nobody else could read`, `was expelled from ${c.faction} for "excessive curiosity", which they consider a compliment`],
	noble: (c) => [`was born into ${c.faction}, fourth in line for a title that keeps getting less valuable`, `was raised to marry well and instead learned to fence, ride and lie`, `grew up in a manor with forty rooms and no one to talk to`],
	trade: (c) => [`kept the books for ${c.faction} and noticed the numbers didn't add up`, `was apprenticed to a master crafter, ${c.mentor.name}, who could make anything except amends`, `grew up on a caravan that crossed the same nine towns every year`],
	wild: (c) => [`grew up beyond the last farm outside ${c.home}, where the forest decides who stays`, `was raised by a hermit, ${c.mentor.name}, who taught them every plant that heals and every one that kills`, `survived a winter alone in the hills at twelve, and has never quite trusted towns since`],
	stage: (c) => [`grew up in a travelling troupe, playing every role from princess to corpse`, `was a pit fighter in ${c.home}, cheered on Fridays and forgotten on Mondays`, `sang for coins in the taverns of ${c.home} until a patron took notice`],
	sea: (c) => [`signed on as a ship's boy at ten and learned the stars before the alphabet`, `grew up hauling nets off the coast of ${c.home}, where the sea takes a tithe every year`, `survived a shipwreck that took everyone else aboard the Gull's Promise`],
	arcane: (c) => [`was tested for magical talent at six and failed — then failed differently at twelve`, `was raised in the shadow of ${c.faction}, cleaning up after other people's experiments`, `grew up hearing the mage ${c.mentor.name} lecture through the floorboards`],
	wanderer: (c) => [`grew up in ${c.homeKind} ${c.home}, the kind of place people leave`, `drifted between ${c.home} and ${c.elsewhere} doing whatever work was going`, `never stayed anywhere long enough to be missed`],
};

/* -------------------------------------------- how they found their power (class + subclass) */

function getPowerLine (p, ctx, cast) {
	const sub = lc(ctx.subclass);
	const cls = lc(ctx.className);
	const opt = ctx.subclassOption;
	const fe = ctx.featureChoices?.["favored-enemy"]?.[0];
	const dragon = ctx.featureChoices?.["dragon-ancestor"]?.[0];
	const lines = {
		barbarian: [`The first time ${ctx.first} raged, they woke up in a ring of broken furniture with no memory of the fight`, `${ctx.first}'s fury is an inheritance — their grandmother's, and her grandmother's before that`],
		bard: [`${ctx.first} discovered that a well-placed song could stop a bar fight, start a riot, or mend a broken arm`, `${cast.mentor.name} taught ${ctx.first} that every story has power, and that the dangerous ones are true`],
		cleric: [`${ctx.first} did not choose their god; they were simply answered one night, when they had stopped expecting an answer`, `${ctx.first}'s faith was tested in ${cast.home}, and the miracle that followed is still argued about`],
		druid: [`The circle found ${ctx.first} before ${ctx.first} found the circle: a fox kept leading them back to the same standing stones`, `${ctx.first} first changed shape by accident, chasing a deer they had grown up beside`],
		fighter: [`${ctx.first} learned to fight the hard way and the honest way, which in their experience are the same way`, `${cast.mentor.name}, a one-eyed sergeant, drilled ${ctx.first} until the sword felt like a second spine`],
		monk: [`${ctx.first} spent eleven years at a monastery learning to be still, and one terrible afternoon learning why`, `${ctx.first} was taught by ${cast.mentor.name}, who could catch arrows but never once caught a cold`],
		paladin: [`${ctx.first} swore their oath kneeling in the mud of a burned village, with no one there to hear it but the dead`, `${ctx.first}'s oath came before their training — a promise made too young, and kept anyway`],
		ranger: [`${ctx.first} became a hunter because someone had to, after the first livestock went missing in ${cast.home}`, `${cast.mentor.name} taught ${ctx.first} to track anything that walks, flies or crawls — and when to stop following`],
		rogue: [`${ctx.first} learned that the best lock to pick is a person's trust`, `${ctx.first} survived by being quieter, quicker and less memorable than anyone else in the room`],
		sorcerer: [`Magic surfaced in ${ctx.first} the way a fever does: suddenly, unasked for, and dangerous to everyone nearby`, `The first spell ${ctx.first} ever cast set their own bedroom on fire`],
		warlock: [`${ctx.first} made a bargain on the worst night of their life — and it was a good bargain, which is what still worries them`, `${ctx.first}'s patron found them, not the other way around`],
		wizard: [`${ctx.first} learned magic the way some people learn a language: by obsessive, grinding practice`, `${ctx.first} stole their first spellbook, and has spent years trying to deserve it`],
		artificer: [`${ctx.first} fixed their first broken thing at seven and has been unable to leave anything alone since`, `${ctx.first}'s workshop has burned down three times, each time teaching them something new`],
	}[cls] || [`${ctx.first} found their calling the way most people do: by being in the wrong place at the right time`];
	const subLines = [];
	if (/fiend/.test(sub)) subLines.push(`The voice that answered ${ctx.first}'s desperate plea smelled of sulphur and called itself a friend`);
	if (/archfey/.test(sub)) subLines.push(`A fey noble in a crown of dead leaves granted ${ctx.first} power in exchange for "one small favour, later"`);
	if (/great old one/.test(sub)) subLines.push(`Something vast began speaking to ${ctx.first} in dreams, and its sentences don't always end`);
	if (/genie/.test(sub)) subLines.push(`${ctx.first} freed ${opt ? `a ${opt}` : "a genie"} from a cracked vessel — and the genie, grateful and bored, decided to keep them`);
	if (/celestial/.test(sub)) subLines.push(`An angelic patron chose ${ctx.first} for reasons it hasn't explained`);
	if (/hexblade/.test(sub)) subLines.push(`${ctx.first} picked up a black-bladed sword from a dead knight's hand, and the sword picked them back`);
	if (/undead|undying/.test(sub)) subLines.push(`${ctx.first} died for nearly a minute once; something on the other side sent them back with a message`);
	if (/fathomless/.test(sub)) subLines.push(`${ctx.first} drowned off the coast of ${cast.home} and came back up with something listening in their ears`);
	if (/draconic/.test(sub)) subLines.push(`${ctx.first}'s blood carries the mark of ${dragon ? `a ${lc(dragon.split(" ")[0])} dragon` : "a dragon"}${dragon ? ` — ${lc(dragon.replace(/^.*\(|\)$/g, ""))} sparks at their fingertips when they're angry` : ""}`);
	if (/wild magic/.test(sub)) subLines.push(`${ctx.first}'s magic has turned a bishop into a flock of butterflies, once, and nobody believes it was an accident`);
	if (/divine soul/.test(sub)) subLines.push(`${ctx.first}'s soul carries a spark of ${opt ? `${lc(opt)} ` : ""}divinity that priests can sense from across a room`);
	if (/shadow/.test(sub)) subLines.push(`${ctx.first} was born during an eclipse and has never cast a proper shadow since`);
	if (/aberrant/.test(sub)) subLines.push(`A mind flayer's failed experiment left ${ctx.first} with thoughts that are not always their own`);
	if (/clockwork/.test(sub)) subLines.push(`${ctx.first}'s power hums with the order of Mechanus, and they keep perfect time without trying`);
	if (/land/.test(sub) && opt) subLines.push(`${ctx.first} is bound to the ${lc(opt)} — away from it too long, they get restless and short-tempered`);
	if (/moon/.test(sub)) subLines.push(`${ctx.first} runs with the wolves on full moons, and sometimes forgets to come back on time`);
	if (/beast master/.test(sub)) subLines.push(`${ctx.first}'s animal companion chose them during a storm, and has refused to leave since`);
	if (/gloom stalker/.test(sub)) subLines.push(`${ctx.first} hunts in places the sun has never touched, and prefers it there`);
	if (/battle master/.test(sub)) subLines.push(`${ctx.first} studied every famous battle they could find, mostly to see where the winners got lucky`);
	if (/eldritch knight/.test(sub)) subLines.push(`${ctx.first} was the only soldier in their company who could read — which is how they found the spellbook`);
	if (/arcane trickster/.test(sub)) subLines.push(`${ctx.first} learned magic by stealing the notes of a wizard who kept terrible locks`);
	if (/assassin/.test(sub)) subLines.push(`${ctx.first} was trained by a guild that doesn't exist, to do work nobody admits to ordering`);
	if (/life|light|knowledge|war|tempest|trickery|nature|forge|grave|order|peace|twilight|death/.test(sub)) subLines.push(`${ctx.first}'s god speaks through ${ctx.subclass.replace(/ domain$/i, "").toLowerCase()} — and lately, it has been speaking more urgently`);
	if (/vengeance/.test(sub)) subLines.push(`${ctx.first}'s Oath of Vengeance has a name attached to it`);
	if (/devotion|ancients|glory|conquest|redemption|watchers|crown|noble genies/.test(sub)) subLines.push(`${ctx.first}'s oath is a promise they repeat every morning, because some days it's harder to keep`);
	if (fe && /ranger/.test(cls)) subLines.push(`${ctx.first} has hunted ${lc(fe)} ever since ${lc(fe)} took their ${p.one(["sibling", "best friend", "mentor", "first love"])}, ${cast.sibling.first}`);
	return p.one([...subLines, ...subLines, ...lines]);
}

/* -------------------------------------------- story arcs */

/**
 * Each arc: fits(ctx) → weight; party(c) → why they need
 * a group; secret, bond, flaw. `c` = cast.
 */
const ARCS = [
	{
		id: "missing",
		fits: (x) => 1 + (x.moral === "good" ? 0.5 : 0),
		party: (c) => [`Every lead on ${c.sibling.first} points somewhere one person can't go alone.`, `The trail to ${c.sibling.first} runs through places that kill solo travellers, and ${c.sibling.first} doesn't have time for them to be careful.`],
		evilParty: (c) => `${c.sibling.first} owes them something — the truth, or a great deal of money — and they intend to collect. The party is muscle they don't have to pay in advance.`,
		secret: (c) => [`They have heard ${c.sibling.first}'s voice twice since the disappearance — both times in dreams, both times warning them to stop looking.`, `They suspect ${c.sibling.first} left on purpose, and are not sure they'll like the reason.`],
		bond: (c) => `I will find ${c.sibling.name}, or find out who took them.`,
		flaw: (c) => [`I drop everything the moment I hear anything about ${c.sibling.first} — even in the middle of a job.`, "I blame myself for every bad thing that happens to the people I care about."],
	},
	{
		id: "debt",
		fits: (x) => 1 + (["crime", "trade", "noble"].includes(x.theme) ? 1 : 0),
		party: (c) => [`Adventuring pays better than anything else they're qualified for, and ${c.faction} has started sending reminders.`, `A party can take jobs no lone debtor could survive — and split the risk.`],
		evilParty: (c) => `They intend to pay ${c.faction} back with someone else's money. Whose doesn't much matter — but a party gets them closer to the kind of treasure that settles debts.`,
		secret: (c) => [`The debt isn't really theirs: they took the blame for ${c.rival.name}, who has since done very well for themselves.`, `They have already been paid once to betray a companion, and kept the money without doing it.`],
		bond: (c) => `I will be free of ${c.faction} — and the day I am, I'll buy back what I sold.`,
		flaw: () => ["I can't turn down a bet or a deal, even a bad one.", "I count everyone's share twice, and I make sure they see me do it."],
	},
	{
		id: "exile",
		fits: (x) => 1 + (["noble", "faith", "military"].includes(x.theme) ? 1 : 0) + (x.ethic === "chaotic" ? 0.5 : 0),
		party: (c) => [`Out in the wider world, a reputation can be rebuilt — and a party's deeds are harder to dismiss than one exile's word.`, `They need allies with no ties to ${c.home}, people who'll judge them by what they do now.`],
		evilParty: (c) => `They plan to return to ${c.home} someday with enough power that nobody will dare say the word "exile" again. A capable party is the first step.`,
		secret: (c) => [`The magistrate who exiled them was ${c.mentor.name}, the person who taught them everything.`, `They could go home any time — they'd only have to name the real culprit, and they won't.`],
		bond: (c) => `One day I will walk back through the gates of ${c.home}, and they will open for me.`,
		flaw: () => ["I bristle at any authority that reminds me of the people who cast me out.", "I tell people about my past in a way that makes me sound more innocent than I was."],
	},
	{
		id: "inheritance",
		fits: (x) => 1 + (["noble", "trade", "scholar"].includes(x.theme) ? 1 : 0),
		party: (c) => [`Whatever ${c.relic.replace(/^an? /, "the ")} unlocks, it's guarded — and the people who want it are not alone either.`, `${c.mentor.first}'s letter said: "Don't go alone. Find people you'd trust with your life, and then trust them."`],
		evilParty: (c) => `They intend to find out what ${c.relic.replace(/^an? /, "the ")} is worth — and they need people sturdy enough to survive whatever is guarding it.`,
		secret: (c) => [`${c.mentor.first} isn't dead. They have seen them, once, across a crowded market.`, `They have already worked out part of what the relic does, and it frightened them.`],
		bond: (c) => `I carry ${c.relic} — ${c.mentor.name}'s last gift — and I will learn why it mattered.`,
		flaw: () => ["I trust old letters and dead people more than living ones.", "I hoard information and only share it when it's too late to be useful."],
	},
	{
		id: "revenge",
		fits: (x) => 1 + (["barbarian", "ranger", "paladin", "fighter", "rogue"].includes(lc(x.className)) ? 0.7 : 0) + (x.moral === "evil" ? 0.6 : 0),
		party: (c) => [`Revenge on ${c.villain} is not something one person achieves; it takes allies, and they have been looking for people who won't run.`, `They know they'll die if they face ${c.villain.replace(/^an? /, "the ")} alone, and they've decided to live long enough to win.`],
		evilParty: (c) => `They will use any tool to reach ${c.villain.replace(/^an? /, "the ")}, and a band of heroes is the most useful tool they've found. Keeping that band alive is simply good strategy.`,
		secret: (c) => [`They were once offered a place at ${c.villain.replace(/^an? /, "the ")}'s side — and took a long time to say no.`, `They know the villain's real name, and it's one the party has heard before.`],
		bond: (c) => `I have one name I will not let go of. Everything else can wait.`,
		flaw: () => ["When I see anything connected to my enemy, my judgment goes out the window.", "I don't sleep well, and I'm short with anyone who notices."],
	},
	{
		id: "pact",
		fits: (x) => (/warlock/.test(lc(x.className)) ? 3 : 0) + (/hexblade|fiend|archfey|genie|undead/.test(lc(x.subclass)) ? 1 : 0) + 0.2,
		party: () => [`Their patron's "small tasks" keep leading somewhere dangerous, and they'd rather have witnesses — and allies — when they get there.`, `They're looking for a loophole in their pact, and the kind of places that hide loopholes aren't safe alone.`],
		evilParty: () => `Their patron wants results, and a reliable party gets results. They've also noticed their patron is less demanding when they have friends watching.`,
		secret: (c) => [`The pact was originally made by ${c.sibling.name}; they inherited it, and ${c.sibling.first} doesn't know.`, `They have already broken one term of the pact, and are waiting to find out the penalty.`],
		bond: () => `I will read the last clause of my contract before the third bell rings.`,
		flaw: () => ["I make promises casually, which is a terrible habit for someone in my line of work.", "I'm convinced my patron is listening, and I sometimes perform for an audience that isn't there."],
	},
	{
		id: "calling",
		fits: (x) => (/cleric|paladin|druid/.test(lc(x.className)) ? 2 : 0) + (x.theme === "faith" ? 1 : 0) + 0.2,
		party: () => [`The vision showed them standing with others — never alone. They're looking for the faces they saw.`, `Something in them insists on going where the need is greatest, and the need is greatest where it's most dangerous.`],
		evilParty: () => `Their god demands deeds, not prayers, and a party of capable fools is an excellent way to produce deeds — and to be seen producing them.`,
		secret: (c) => [`They have started to doubt the voice is their god's at all.`, `${c.faction} wants the vision suppressed, and asked them to report anyone else who's had it.`],
		bond: (c) => `What I saw is coming. I will be ready, and so will the people beside me.`,
		flaw: () => ["I see omens in everything and act on them, even when they contradict common sense.", "I quietly judge anyone whose faith seems weaker than mine."],
	},
	{
		id: "experiment",
		fits: (x) => (/wizard|artificer|sorcerer/.test(lc(x.className)) ? 1.5 : 0) + (x.theme === "scholar" || x.theme === "arcane" ? 1 : 0) + 0.2,
		party: (c) => [`What escaped is still out there, and nobody else believes it exists. Proof, and the people to survive finding it, come first.`, `They need field data no library has, and the field is lethal to anyone without companions.`],
		evilParty: (c) => `They want the research back — every page — so they can finish it themselves. The party protects them while they gather what they need.`,
		secret: (c) => [`The report is partly right: they changed one variable without telling anyone.`, `${c.rival.first} has offered them a place in the next attempt.`],
		bond: (c) => `I will undo what we did at ${c.faction}, whatever it costs me.`,
		flaw: () => ["I can't leave a mystery alone, even when leaving it alone is clearly the safe option.", "I treat people like experiments when I'm stressed."],
	},
	{
		id: "rivalry",
		fits: (x) => 1 + (["fighter", "bard", "rogue", "monk"].includes(lc(x.className)) ? 0.5 : 0) + (x.theme === "stage" || x.theme === "military" ? 0.5 : 0),
		party: (c) => [`They intend to earn a reputation bigger than ${c.rival.first}'s, and legends are made in good company.`, `${c.rival.first} adventures with a famous band; they need a better one.`],
		evilParty: (c) => `They want ${c.rival.first} ruined, publicly and slowly. A heroic party's fame is the perfect weapon.`,
		secret: (c) => [`${c.rival.first}'s version of the story is closer to the truth than they'd admit.`, `They still write ${c.rival.first} letters, and never send them.`],
		bond: (c) => `${c.rival.name} will hear my name in every tavern from here to ${c.elsewhere}.`,
		flaw: () => ["I can't stand to lose, even at cards, even to friends.", "I exaggerate my deeds, and then feel obliged to live up to the exaggeration."],
	},
	{
		id: "prophecy",
		fits: (x) => 0.8 + (/aasimar|tiefling|dragonborn/.test(lc(x.species)) ? 0.6 : 0),
		party: () => [`If the prophecy is coming anyway, they'd like to choose the people standing beside them when it does.`, `Prophecies are easier to twist with allies; nobody ever foretold a whole party.`],
		evilParty: () => `If they're destined for greatness, they intend to arrive at it with a loyal retinue — and the party will do nicely.`,
		secret: (c) => [`The seer gave them a second prophecy, about one of their future companions.`, `They tried to change the prophecy once, and it came true anyway, in the worst way.`],
		bond: () => `My future was written by someone else. I will make it mine.`,
		flaw: () => ["I take reckless chances because I'm sure I'm not meant to die yet.", "I see everything as a sign, and twist conversations to fit the prophecy."],
	},
	{
		id: "atonement",
		fits: (x) => 0.8 + (x.moral !== "good" ? 0.5 : 0) + (/paladin|cleric|monk/.test(lc(x.className)) ? 0.5 : 0),
		party: () => [`They can't undo it alone, so they've decided to do as much good as one life allows — and a party does a great deal more good than one person.`, `They're looking for something to protect, because they failed the last thing they were trusted with.`],
		evilParty: () => `They don't believe in atonement — but they believe in paying debts, and they intend to settle this one before it settles them.`,
		secret: (c) => [`One survivor knows the truth: ${c.lover.name}, who is now looking for them.`, `They were paid for it, and they still have the money.`],
		bond: (c) => `There's a grave in ${c.home} I can't visit until I've earned it.`,
		flaw: () => ["I volunteer for the most dangerous task, every time, and I don't explain why.", "I can't accept praise; it feels like a lie."],
	},
	{
		id: "contract",
		fits: (x) => 0.7 + (x.moral === "evil" ? 1.2 : 0) + (x.ethic === "lawful" ? 0.4 : 0) + (x.theme === "crime" ? 0.5 : 0),
		party: () => [`The job requires them to travel with a party, and the party turned out to be more interesting than the job.`, `Staying close to the party is literally their contract — and lately, not just their contract.`],
		evilParty: (c) => `${c.patronNpc.first} pays them to keep the party alive and successful; betraying them would forfeit the fee, and they never forfeit a fee.`,
		secret: (c) => [`They are still reporting to ${c.patronNpc.name}, every new moon.`, `${c.patronNpc.first} has given them a sealed order "for when the time comes".`],
		bond: (c) => `I finish the jobs I take. Always. Even this one.`,
		flaw: () => ["I keep two sets of books, two sets of stories, and sometimes lose track of which is which.", "I'm loyal to whoever is paying me — and I hate that about myself."],
	},
	{
		id: "hunted",
		fits: (x) => 0.9 + (x.moral === "evil" ? 0.6 : 0) + (x.ethic === "chaotic" ? 0.4 : 0),
		party: (c) => [`Alone, they're a target; in a capable party, they're a problem ${c.otherFaction} has to think twice about.`, `They need allies who'll stand between them and ${c.otherFaction} — and in return, they'll stand between their allies and everything else.`],
		evilParty: (c) => `They need protection from ${c.otherFaction}, and nothing hides a hunted villain better than a band of heroes. They have every reason to keep that band alive.`,
		secret: (c) => [`What they took isn't what ${c.otherFaction} thinks it is — it's worse.`, `${c.otherFaction} would leave them alone if they told the party everything. They won't.`],
		bond: (c) => `As long as I hold what ${c.otherFaction} wants, I'm alive. I intend to keep it that way.`,
		flaw: () => ["I sit facing the door, sleep lightly, and trust no one I've known for less than a year.", "When cornered, I lie first and think later."],
	},
];

/* -------------------------------------------- goals: want / need / fear, per arc */

/**
 * want: the concrete thing they're after (what the player chases); need: what would actually heal or change them
 * (what the DM can play towards); fear.
 */
const ARC_DEPTH = {
	missing: {
		want: (c) => [`To find ${c.sibling.first} — alive if possible, and the truth either way.`, `To follow ${c.sibling.first}'s trail to wherever it ends, and bring ${c.sibling.first} home.`],
		need: () => ["To forgive themselves for not being there that night.", "To accept that the person they find may not want to be rescued."],
		fear: () => ["Finding a grave.", "Finding out they were the reason their sibling left."],
	},
	debt: {
		want: (c) => [`To pay off ${c.faction} in full — and to be the one who decides when, not them.`, `To raise enough gold to clear the debt and buy back what it cost them.`],
		need: () => ["To learn that their worth isn't measured in what they owe.", "To trust someone without keeping a ledger."],
		fear: () => ["Being owned — by a debt, a person, or a promise.", "That their family will be made to pay instead."],
	},
	exile: {
		want: (c) => [`To clear their name and walk back into ${c.home} with their head up.`, `To prove that the people who exiled them were wrong — publicly.`],
		need: () => ["To build a home that isn't the one they lost.", "To admit their own part in what happened."],
		fear: () => ["Dying unremembered, far from home.", "Going home and finding nobody waiting."],
	},
	inheritance: {
		want: (c) => [`To learn what ${c.relic.replace(/^an? /, "the ")} is for, before someone else does.`, `To finish the work ${c.mentor.first} started.`],
		need: () => ["To stop living in the shadow of the person who raised them.", "To decide for themselves what the legacy means."],
		fear: () => ["Becoming exactly who their mentor was — flaws and all.", "That the relic is the only reason anyone values them."],
	},
	revenge: {
		want: (c) => [`To bring down ${c.villain} — whatever that ends up meaning.`, `To make ${c.villain.replace(/^an? /, "the ")} answer for what they did.`],
		need: () => ["To have a life left over when the revenge is done.", "To grieve, instead of only hunting."],
		fear: () => ["That killing their enemy won't feel like anything at all.", "Becoming what they're hunting."],
	},
	pact: {
		want: () => ["To read the last clause of their contract before it's enforced.", "To end the pact on their own terms — or rewrite it."],
		need: () => ["To find power that's genuinely theirs.", "To stop making bargains out of desperation."],
		fear: () => ["The third bell.", "That their patron is the only one who truly understands them."],
	},
	calling: {
		want: () => ["To understand the vision — and to be standing in the right place when it comes true.", "To find the people the vision showed beside them."],
		need: () => ["Faith that doesn't depend on signs.", "To trust their own judgment over a voice in the dark."],
		fear: () => ["That the vision is a trap.", "Being too late."],
	},
	experiment: {
		want: (c) => [`To recapture or destroy what escaped from ${c.faction}.`, `To prove ${c.rival.first} caused the disaster.`],
		need: () => ["To accept responsibility without drowning in it.", "To care about people more than results."],
		fear: () => ["That it will happen again — and it'll be their fault this time.", "Their own curiosity."],
	},
	rivalry: {
		want: (c) => [`To become more famous than ${c.rival.first}.`, `To beat ${c.rival.first} once, fairly, with witnesses.`],
		need: () => ["To be proud of something without comparing it to anyone.", "To make peace with an old friend."],
		fear: () => ["Being forgotten.", "That their rival was the better person all along."],
	},
	prophecy: {
		want: () => ["To make the prophecy come true on their terms — or break it completely.", "To find out who else knows about the prophecy, and what they plan to do about it."],
		need: () => ["To make choices as if the future isn't written.", "To stop treating people as parts of a prediction."],
		fear: () => ["That nothing they do matters.", "That the prophecy is about to come true — and that they want it to."],
	},
	atonement: {
		want: () => ["To do enough good to balance what they did.", "To make it right with the people they hurt — or their families."],
		need: () => ["To be forgiven — or to forgive themselves.", "To tell someone the truth."],
		fear: () => ["Being found out.", "That nothing will ever be enough."],
	},
	contract: {
		want: (c) => [`To finish the job for ${c.patronNpc.first} and get paid.`, `To work out what ${c.patronNpc.first} really wants with the party.`],
		need: () => ["Friends they don't have to report on.", "To choose loyalty instead of being paid for it."],
		fear: (c) => [`The party finding out — or ${c.patronNpc.first} deciding they're no longer needed.`, "Caring about the people they're being paid to watch."],
	},
	hunted: {
		want: (c) => [`To make ${c.otherFaction} stop hunting them — by deal, by force, or by vanishing.`, `To use what they took against ${c.otherFaction} before they're caught.`],
		need: () => ["A place where they can sleep with their back to the door.", "To stop running."],
		fear: () => ["The next knock at the door.", "Bringing their hunters down on the people they travel with."],
	},
};

/**
 * Narrative beats per arc, for prose: `opener` (a first line that hooks), `scene` (the moment it happened, told
 * vividly), `aftermath` (how it changed them). `x` = character, `c` = cast.
 */
const ARC_PROSE = {
	missing: {
		opener: (c, x) => [`${x.first} still sets an extra place at the table, out of a habit they can't break.`, `There is a door in ${c.home} that ${x.first} has not been able to walk past in two years.`],
		scene: (c, x) => [`The last time ${x.first} saw ${c.sibling.first}, they argued — about something so small ${x.first} can no longer remember what it was. ${c.sibling.first} slammed the door, laughed through it the way they always did, and walked out into the rain towards ${c.elsewhere}.`, `${c.sibling.first} left before dawn with a lantern and a half-finished promise to be back for supper. ${x.first} kept the soup warm until midnight, then until morning.`],
		aftermath: (c, x) => [`Three days later, ${c.relic} was left on the doorstep, wrapped in oilcloth, with no note. ${x.first} has carried it ever since and has not let anyone else hold it.`, `Nobody in ${c.home} would talk about it. The people who'd seen ${c.sibling.first} on the road suddenly couldn't remember, and ${x.first} learned what it feels like to be politely, firmly lied to by everyone they know.`],
	},
	debt: {
		opener: (c, x) => [`${x.first} can tell you, to the copper, what their freedom costs.`, `Every month, on the first night of the new moon, someone from ${c.faction} knocks on whatever door ${x.first} is sleeping behind.`],
		scene: (c, x) => [`They signed the contract by candlelight in a back room that smelled of ink and wet wool, with the clerk's pen still warm from the person before them. It was the only way to pay for the healer, and the healer came too late anyway.`, `The loan was meant to save the family business. For a single summer it did — then the warehouse burned, the partners vanished, and ${x.first}'s name was the only one left on the paper.`],
		aftermath: (c, x) => [`${c.faction} has never once raised its voice. It sends polite letters, then polite visitors, then a polite reminder about ${x.first}'s ${["mother", "younger cousin", "old teacher"][Math.floor(x.p.rng() * 3)]} and how much they enjoy their quiet life.`, `${x.first} has learned to count every coin twice and to smile at people they would very much like to hit.`],
	},
	exile: {
		opener: (c, x) => [`${x.first} has not seen ${c.home} in years, but still dreams of its gates — always closed, always with someone they love on the other side.`, `In ${c.home}, ${x.first}'s name is spoken quietly, if at all.`],
		scene: (c, x) => [`They read the sentence aloud in the square on a cold morning, with half the town watching and ${c.mentor.name} standing among the magistrates, refusing to meet ${x.first}'s eyes.`, `There was no trial worth the name. ${x.first} was given until sunset, a single bag, and a choice of which road to take out of town.`],
		aftermath: (c, x) => [`${x.first} took the east road because it was the one ${c.mentor.first} had told them never to take. Some days that still feels like defiance. Most days it just feels like distance.`, `Out on the road, nobody knew the story, and that was its own kind of mercy — and its own kind of loneliness.`],
	},
	inheritance: {
		opener: (c, x) => [`${x.first} carries ${c.relic}, and three people have already tried to take it from them.`, `${c.mentor.first}'s last letter to ${x.first} ends mid-sentence.`],
		scene: (c, x) => [`They found ${c.mentor.first}'s workroom already searched: drawers pulled out, books opened face-down, a cold cup of tea still on the desk. The only thing the thieves missed was ${c.relic}, hidden exactly where ${c.mentor.first} always said they'd hide something important — in plain sight.`, `${c.mentor.first} pressed ${c.relic} into ${x.first}'s hand on their last good day and said, "Don't sell it, don't lose it, and don't open the door it opens until you're ready." Then they laughed, as if it were a joke.`],
		aftermath: (c, x) => [`Since then, ${x.first} has been followed in two cities, offered a fortune by a stranger with very clean gloves, and woken once to find their pack neatly unbuckled.`, `Every scholar ${x.first} has shown it to has either laughed or gone very quiet. The quiet ones worry them more.`],
	},
	revenge: {
		opener: (c, x) => [`${x.first} keeps one name written on a scrap of paper in their boot, and they have never once needed to look at it.`, `There is a night ${x.first} does not talk about, and everything they have done since has been an answer to it.`],
		scene: (c, x) => [`They remember the smell first — smoke and wet ash — and then the silence where there should have been voices. ${c.villain[0].toUpperCase()}${c.villain.slice(1)} had come and gone before anyone thought to ring the bell.`, `They were close enough to hear it happen and too far away to stop it. By the time they reached ${c.home}, the only thing left to do was count.`],
		aftermath: (c, x) => [`${x.first} has spent every day since getting stronger, quieter and harder to kill, and has found out exactly how far the trail goes: further than one person can walk.`, `Grief burned out of them that winter. What's left is colder, steadier and very, very patient.`],
	},
	pact: {
		opener: (c, x) => [`${x.first} has heard two bells that nobody else could hear.`, `${x.first}'s power came with a contract, and they have read every clause of it but one.`],
		scene: (c, x) => [`It happened on the worst night of their life, when they had run out of every other option. The voice was kind, which they hadn't expected, and the terms seemed fair, which should have warned them.`, `They signed in something that wasn't ink, in a room that wasn't there the next morning, and woke with the power humming under their skin like a second heartbeat.`],
		aftermath: (c, x) => [`Since then the "small tasks" have come regularly — a letter delivered here, a door left unlocked there. Each one is harmless. Together, they are starting to look like a plan.`, `The power is real and it is glorious, and ${x.first} has begun to suspect they were chosen for reasons they haven't been told.`],
	},
	calling: {
		opener: (c, x) => [`${x.first} has seen how the world ends, or at least one version of it.`, `The vision comes back on the nights ${x.first} is most tired, and it is a little clearer every time.`],
		scene: (c, x) => [`${x.first} saw ${x.p.one(["a city of glass sliding into the sea", `${c.home} silent and empty under a red sky`, "a door in the earth with their own name carved above it", "a crowd of strangers standing with them against something vast"])} — and they were not alone in it. There were faces beside them, faces they did not yet know.`, `It came in the middle of an ordinary day: a cup slipped from ${x.first}'s hand, and for a long breathless moment they were somewhere else, watching something terrible about to happen.`],
		aftermath: (c, x) => [x.isDivine ? `Their order called it a fever dream and told them to rest. ${x.first} rested, and dreamed it again.` : `Everyone ${x.first} told called it a fever dream. ${x.first} stopped telling people, but they never stopped seeing it.`, `Since then, small details from the vision have started turning up in the waking world, one at a time.`],
	},
	experiment: {
		opener: (c, x) => [`${x.first} was in the room when the light went wrong.`, `The official report on the disaster at ${c.faction} has ${x.first}'s name in it eleven times.`],
		scene: (c, x) => [`It was supposed to be a routine test. ${x.first} remembers the hum rising past the note it should have held, ${c.rival.first} shouting something, and then a silence so complete they could hear their own blood.`, `The circle was perfect, the calculations checked twice. And then the air folded in on itself like paper, and something looked back at them through the gap.`],
		aftermath: (c, x) => [`When the dust settled there were fewer people in the room than there had been — and one more thing loose in the world than there should be. ${c.faction} needed someone to blame, and ${c.rival.first} was very quick to point.`, `${x.first} lost their place, their research and most of their eyebrows. The thing they made has been seen twice since.`],
	},
	rivalry: {
		opener: (c, x) => [`Every bard from here to ${c.elsewhere} sings a song about ${c.rival.first}, and ${x.first} is the villain in the second verse.`, `${x.first} and ${c.rival.first} used to finish each other's sentences. Now they finish each other's reputations.`],
		scene: (c, x) => [`They trained side by side for years — the same blisters, the same bruises, the same terrible stew. It ended on a single afternoon, when only one of them could be chosen, and ${c.rival.first} made sure it wasn't ${x.first}.`, `It came down to one prize, one crowd and one fall nobody saw clearly. ${c.rival.first} stood up. ${x.first} didn't, not for a long time.`],
		aftermath: (c, x) => [`Now ${c.rival.first} is famous, and ${x.first} keeps hearing their own name in tavern songs, always in the role of the one who lost.`, `${x.first} still keeps track of everything ${c.rival.first} does. They tell themselves it's to stay ahead.`],
	},
	prophecy: {
		opener: (c, x) => [`${x.first} has been told how their story ends, and they don't believe it. Most days.`, `A blind seer in ${c.home} grabbed ${x.first}'s wrist when they were nine and wouldn't let go until she'd finished speaking.`],
		scene: (c, x) => [`The seer said they would ${x.p.one(["save a king and then kill him", "open a door that should stay closed", "be the last to see a god alive", "stand at the end of the world holding a lantern"])}. The room went quiet. ${x.first}'s mother paid the seer double to say it had been a joke. The seer refused.`, `The prophecy was short: they would ${x.p.one(["save a king and then kill him", "open a door that should stay closed", "be the last to see a god alive", "stand at the end of the world holding a lantern"])}. ${x.first} has spent years doing the opposite of everything it implied, and somehow each choice has pushed them closer to it.`],
		aftermath: (c, x) => [`People who know about the prophecy treat ${x.first} carefully, as if they might shatter or explode. ${x.first} has learned not to tell people.`, `The last three signs the seer described have already happened.`],
	},
	atonement: {
		opener: (c, x) => [`${x.first} does more good than anyone has a right to expect of them, and never accepts thanks for it.`, `There is a grave in ${c.home} that ${x.first} has visited only once, at night, so nobody would see.`],
		scene: (c, x) => [`They ${x.p.one(["led the raiders in", "sold the secret", "left their post", "lied under oath", "chose themselves over everyone else"])} — and in the moment, it felt like the only choice. It was only afterwards, walking through what was left, that they understood what they'd done.`, `Nobody else alive knows what ${x.first} did that night. The people who did are buried, and ${x.first} helped dig the graves.`],
		aftermath: (c, x) => [`They have been trying to balance that ledger ever since, one rescued stranger at a time, knowing it will never come out even.`, `They have taken every dangerous job, every lost cause and every thankless watch since, as if enough of them might add up to an apology.`],
	},
	contract: {
		opener: (c, x) => [`${x.first} is being paid to be here, and that is no longer the only reason they stay.`, `${x.first} has a contract, a deadline and a growing problem: they like the people they're supposed to be watching.`],
		scene: (c, x) => [`${c.patronNpc.name}, a ${x.p.one(["merchant prince", "faceless guild master", "dying noble", "temple treasurer"])} with very good manners, met them in a private room and slid across a purse heavy enough to change a life. The job: travel with a certain kind of adventurer, keep them alive, and report back.`, `The offer came through a go-between, the payment in advance, and the instructions were simple: find a capable band of heroes, stay close, and wait.`],
		aftermath: (c, x) => [`The first reports were easy to write. The recent ones have taken longer, and left more out.`, `${x.first} tells themselves it's just a job. They have started to believe that a little less each week.`],
	},
	hunted: {
		opener: (c, x) => [`${x.first} sleeps facing the door and keeps their boots on.`, `Two hunters have come for ${x.first} so far. The second one nearly succeeded.`],
		scene: (c, x) => [`They took ${x.p.one([c.relic, "a ledger of bribes", "a witness's sworn testimony", "the location of a sealed vault"])} from ${c.otherFaction} on an impulse — or a principle; they're still not sure which — and ran before anyone noticed it was gone.`, `It should have been a simple job. Instead ${x.first} walked out of ${c.otherFaction}'s vault with something they were never meant to see, and the doors closed behind them on a very different life.`],
		aftermath: (c, x) => [`Since then ${x.first} has changed their name twice, their face once, and has learned that ${c.otherFaction} never, ever stops looking.`, `They keep it hidden where only they can find it. As long as it's hidden, they're worth more alive than dead.`],
	},
};

/** What they bring to the group, from class (and a little background). */
const OFFER = {
	barbarian: ["They'll stand in the doorway so nobody else has to.", "They bring raw nerve — the kind that turns a rout into a fight."],
	bard: ["They know someone in every town, and how to talk the party out of trouble (and into better rooms).", "They keep morale up when the rations run out."],
	cleric: ["They keep everyone alive, and they don't let anyone forget why they fight.", "They bring healing, and a moral compass — sometimes an inconvenient one."],
	druid: ["They read the land like a map and the weather like a letter.", "They can survive anywhere, and teach the party to as well."],
	fighter: ["They plan for the fight before it starts, and hold the line once it does.", "They bring discipline — and the patience to drill it into others."],
	monk: ["They are calm in the worst moments, and very fast in the moments after.", "They bring focus, and an unsettling ability to sit perfectly still for hours."],
	paladin: ["They're the shield in front of the party and the conscience behind it.", "They bring conviction — and the courage to act on it first."],
	ranger: ["They find the trail, the water and the ambush — usually in that order.", "They keep the party fed, hidden and pointed the right way."],
	rogue: ["They open the locks, spot the traps, and know who in town is lying.", "They bring the quiet solution to problems everyone else wants to fight."],
	sorcerer: ["They bring raw magical firepower and very little restraint.", "They are the reason enemies hesitate before charging."],
	warlock: ["They bring strange magic and stranger connections.", "They know things about the other side that nobody should."],
	wizard: ["They bring the right spell for the problem — given an hour to prepare.", "They read the dead languages, the warding runes and the fine print."],
	artificer: ["They fix the party's gear and improve it while nobody's watching.", "They turn junk into solutions, mid-fight if necessary."],
};
const CAMP = {
	faith: ["leads a short prayer at every meal, whether anyone joins in or not", "tends the fire through the night, murmuring to their god"],
	crime: ["counts the party's coin every night, then counts it again", "sleeps with one hand on a knife and the other on their purse"],
	military: ["sets a watch rota on the first night, without asking", "sharpens every blade in camp, including other people's"],
	scholar: ["reads by firelight long after everyone else has gone to sleep", "keeps an expedition journal and asks everyone for quotes"],
	noble: ["insists on proper cutlery, even in a cave", "pays for the best room in every inn, then complains about it"],
	trade: ["haggles with every merchant they pass, even when they're not buying", "repairs everyone's gear before they're asked"],
	wild: ["refuses to sleep indoors when there's a clear sky", "cooks for everyone and won't explain what's in it"],
	stage: ["tells a story every night, a little more exaggerated each time", "rehearses dramatic entrances for situations that haven't happened yet"],
	sea: ["sings sea shanties while on watch", "checks the weather every morning, and is always right"],
	arcane: ["practises cantrips to fall asleep", "labels every potion in the party's bags, whether asked to or not"],
	wanderer: ["is the first to make friends in every new town", "never unpacks fully, just in case"],
};
/** One line that captures who they are: a contradiction worth playing. */
const CORE = {
	faith: {good: ["is devout to the bone and terrified their god is no longer listening", "forgives everyone except themselves"], neutral: ["keeps their faith the way some people keep a promise: stubbornly, without being sure why"], evil: ["prays sincerely to a god who has never once asked them to be kind"]},
	crime: {good: ["steals from people who deserve it, and feels guilty about the few who didn't", "trusts nobody and helps everybody"], neutral: ["lies easily to strangers and never to friends"], evil: ["treats every relationship as a con — except, lately, this one"]},
	military: {good: ["followed orders for years and is still paying for the ones they shouldn't have", "is a soldier who hates war"], neutral: ["is loyal to their unit above any cause"], evil: ["believes the strong should rule and has started wondering if they're strong enough"]},
	scholar: {good: ["knows the answer to almost everything except how to talk to people", "wants knowledge to belong to everyone"], neutral: ["would trade almost anything for one more answer"], evil: ["believes some people don't deserve to know things — and decides who"]},
	noble: {good: ["was raised to rule and would rather serve", "is generous with everything except their pride"], neutral: ["treats the world like a court — charming, careful and always calculating"], evil: ["expects the world to kneel, and is patient enough to wait"]},
	trade: {good: ["drives a hard bargain and gives most of the profit away"], neutral: ["can price anything, and is still learning what things are worth"], evil: ["has a price for everything and everyone — and knows the party's"]},
	wild: {good: ["is more comfortable with wolves than people, and protective of both"], neutral: ["belongs nowhere and is fine with that — mostly"], evil: ["sees civilisation as prey"]},
	stage: {good: ["plays the fool so other people feel brave"], neutral: ["is always performing, and isn't sure who's under the mask"], evil: ["loves an audience and doesn't care if it's applauding or screaming"]},
	sea: {good: ["will go back for anyone left behind"], neutral: ["is restless on land and reckless at sea"], evil: ["learned on the ships that mercy gets you drowned"]},
	arcane: {good: ["believes magic should fix the world, and is learning how much it can break"], neutral: ["is fascinated by power and suspicious of anyone who wants it"], evil: ["sees other people as variables"]},
	wanderer: {good: ["has nothing to their name except the people they've helped"], neutral: ["keeps moving because staying still means thinking"], evil: ["leaves every place a little worse than they found it, and every person a little more in their debt"]},
};
const ADJ = {str: "powerful", dex: "quick-handed", con: "unshakeable", int: "sharp-minded", wis: "watchful", cha: "magnetic"};

/* -------------------------------------------- why they join, by alignment (beyond the arc) */

const EVIL_LINES = {
	lawful: [
		"They keep their word to the party with the same rigour they keep every contract: to the letter. They have never yet broken an agreement, and they consider their companions an agreement.",
		"They respect strength and order; the party has both, and they would rather rise inside it than outside it.",
		"They are building a power base, and loyal, capable companions are the foundation. They protect their foundation.",
	],
	neutral: [
		"Their loyalty is a calculation — but the party keeps coming out ahead in it, and they're honest enough with themselves to notice.",
		"They'd betray almost anyone for the right price; nobody has offered it yet, and they've started quietly turning offers down.",
		"Self-interest keeps them alive, and they've worked out that their interests and the party's point the same way — for now.",
	],
	chaotic: [
		"They follow strength and chaos, and this party creates more of both than anyone they've met. They're having the time of their life.",
		"They treat the party as their pack: everyone else is fair game, but you don't bite the pack.",
		"They get bored easily and cruel when bored — the party is the only thing that keeps them interested enough to behave.",
	],
};
const EVIL_LINE_NOT_CROSSED = [
	"They will not betray the people who have watched their back. Everyone else is negotiable.",
	"They won't lie to the party about anything that could get one of them killed.",
	"They never harm a companion — it's bad for business, and worse for their reputation.",
	"They'll steal from anyone except the party, and they'll threaten anyone who does steal from the party.",
	"Whatever they do in the dark, they don't do it to the people they travel with.",
];
const GOOD_LINES = [
	"They believe the world gets better one rescued village at a time, and that it's faster with friends.",
	"They have seen what happens when good people do nothing, and they would rather do something foolish than nothing at all.",
	"They're happiest when they're useful to someone, and a party always needs something.",
];
const NEUTRAL_LINES = [
	"They want to see the world before it changes again, and a party is the safest way to see the dangerous parts.",
	"They'll stay as long as the work is honest and the company is good — and so far, both have been better than expected.",
	"They're curious about the people they travel with, and curiosity has always been their strongest motivation.",
];

/* -------------------------------------------- personality, quirks, ideals, flaws, looks */

const ABILITY_QUIRKS = {
	high: {
		str: ["I carry things for people without being asked, then forget I'm holding them.", "I test every chair, bridge and door by leaning on it first."],
		dex: ["I can't sit still; I'm always flipping a coin or tapping out a rhythm.", "I catch things before they fall, including other people's drinks."],
		con: ["I'll eat or drink anything once, and usually twice to be sure.", "I'm first up every morning and treat cold weather as a personal challenge."],
		int: ["I correct people's facts, and then apologise, and then do it again.", "I keep a notebook of everything strange I see, cross-referenced."],
		wis: ["I notice small things — a loose thread, a nervous hand — and mention them at the worst time.", "I pause before every answer, which people mistake for wisdom."],
		cha: ["I remember everyone's name, and use it, which unsettles people.", "I can turn any complaint into a story people want to hear."],
	},
	low: {
		str: ["I hate carrying anything heavier than a sandwich, and I say so.", "I pick fights with doors, and lose."],
		dex: ["I trip over flat ground and claim the ground started it.", "I'm famously bad at sneaking, and very loud about it."],
		con: ["I'm always cold, always hungry or always tired — sometimes all three.", "I complain about every meal, and finish every plate."],
		int: ["I trust my gut over books, and my gut has been wrong in impressive ways.", "I solve problems by the most direct route available, usually through them."],
		wis: ["I act first and think later, then think very hard about why I acted.", "I believe almost anything if it's told to me confidently."],
		cha: ["I say exactly what I think, which is not always what the room needs.", "I'm awkward with strangers and over-share to compensate."],
	},
};
const SKILL_QUIRKS = {
	stealth: "I walk on the balls of my feet out of habit, even indoors.",
	perception: "I count the exits in every room I enter.",
	insight: "I watch people's hands when they talk, not their faces.",
	medicine: "I check strangers for symptoms without meaning to.",
	survival: "I can't pass edible plants without picking some.",
	"sleight of hand": "I roll a coin across my knuckles when I'm thinking.",
	persuasion: "I haggle over everything, even gifts.",
	deception: "I tell small, unnecessary lies to keep in practice.",
	intimidation: "I stand slightly too close to people I don't trust.",
	performance: "I hum constantly and harmonise with background noise.",
	history: "I tell everyone the history of wherever we're standing.",
	arcana: "I can't see a rune without trying to read it aloud.",
	religion: "I greet every shrine, even other gods'.",
	nature: "I name every bird we see, correctly and at length.",
	"animal handling": "Animals like me more than people do, and I prefer it that way.",
	athletics: "I climb things to get a better view, uninvited.",
	acrobatics: "I take the long way across rooftops whenever possible.",
	investigation: "I can't leave a locked drawer alone.",
};
const IDEALS = {
	good: [["Mercy.", "Everyone deserves a second chance — even the ones who don't ask for it."], ["Protection.", "If I can stand between the weak and what hurts them, I will."], ["Hope.", "People need to see that things can get better. I intend to be that proof."], ["Fellowship.", "No one should have to face the dark alone."]],
	evil: [["Power.", "The world rewards those who take what they want; I intend to be rewarded."], ["Legacy.", "I want my name remembered — feared is fine; forgotten is not."], ["Mastery.", "Everything can be controlled with enough patience. Including people."], ["Freedom.", "No law, god or lord will ever own me."]],
	neutral: [["Balance.", "Every victory costs something somewhere. I try to keep the ledger even."], ["Knowledge.", "The world is a puzzle, and I want to see the finished picture."], ["Self-reliance.", "I trust what I can do with my own hands."], ["Curiosity.", "I'd rather regret what I did than what I didn't."]],
	lawful: [["Honour.", "My word is the one thing nobody can take from me."], ["Order.", "Rules protect the people who can't protect themselves."], ["Duty.", "I do what I'm sworn to do, especially when it's hard."]],
	chaotic: [["Change.", "Nothing should stay the same just because it always has."], ["Independence.", "I make my own choices, and live with them."], ["Spontaneity.", "The best plans are the ones you make on the way down."]],
};
const ALIGN_TAG = (moral, ethic) => (moral === "good" ? "Good" : moral === "evil" ? "Evil" : ethic === "lawful" ? "Lawful" : ethic === "chaotic" ? "Chaotic" : "Neutral");

const APPEARANCE = {
	build: ["broad-shouldered and slow to move", "wiry and restless", "tall, and always slightly stooped in doorways", "compact and sure-footed", "lean, with a soldier's posture they can't shake", "soft-spoken, with a stillness that makes people lean in"],
	// Build that suits their best ability
	buildBy: {str: ["broad-shouldered and slow to move", "heavy-set, with a grip like a vice"], dex: ["wiry and restless", "light on their feet, always half-turned towards the door"], con: ["compact and sure-footed", "weathered, as if nothing in the world could tire them"], int: ["tall, and always slightly stooped in doorways", "thin, with a scholar's squint"], wis: ["lean, and so still they're easy to forget", "unhurried, with eyes that miss nothing"], cha: ["soft-spoken, with a stillness that makes people lean in", "striking in a way people remember long after"]},
	mark: ["a burn scar along one forearm", "ink-stained fingertips that never quite wash clean", "a nose that's clearly been broken more than once", "mismatched eyes", "a missing fingertip they won't explain", "a faded tattoo of a lantern behind one ear", "hair going prematurely grey at the temples", "an old brand on the back of one hand", "laugh lines deeper than their age suggests"],
	wear: ["clothes patched so often the original colour is a guess", "a coat with far too many pockets", "boots far better than the rest of their outfit", "one good cloak, treated like a holy relic", "jewellery from a culture nobody can place", "practical gear, kept immaculate"],
};

/**
 * The first time a person from the story is mentioned, say who they are: "Ilse Morrow (their sibling)". Skipped when
 * the text already introduces them ("Ilse Morrow — Vex's apprentice — …").
 */
function introducePeople (text, cast, {isFirstPerson = false} = {}) {
	const ROLES = {mentor: "their mentor", sibling: "their sibling", rival: "their old rival", lover: "someone they once loved", patronNpc: "their employer"};
	let out = String(text);
	for (const [k, role0] of Object.entries(ROLES)) {
		const role = isFirstPerson ? role0.replace(/\btheir\b/, "my") : role0;
		const person = cast[k];
		const idx = out.search(new RegExp(`\\b(${person.name}|${person.first})\\b`));
		if (idx < 0) continue;
		const isFull = out.startsWith(person.name, idx);
		const len = isFull ? person.name.length : person.first.length;
		const after = out.slice(idx + len, idx + len + 4);
		const before = out.slice(Math.max(0, idx - 30), idx);
		if (/^\s*(—|\()/.test(after) || /^, (their|the|a|an) /.test(out.slice(idx + len, idx + len + 8)) || /(mentor|sibling|friend|apprentice|rival|employer|twin|hermit|archivist|crafter|by)[ ,]*$/i.test(before)) continue;
		// "Bastian's letter" → "their mentor Bastian Nettlefield's letter"; otherwise "Bastian Nettlefield (their mentor)"
		out = after.startsWith("'s")
			? `${out.slice(0, idx)}${role} ${person.name}${out.slice(idx + len)}`
			: `${out.slice(0, idx)}${person.name} (${role})${out.slice(idx + len)}`;
	}
	return out;
}

/* -------------------------------------------- main */

/**
 * @param ctx {name, species, speciesVersion, className, subclass, subclassOption, background, alignment ([L|N|C, G|N|E]),
 *   scores {str…}, skills [], featureChoices {}, bgTables {personality[], ideals[], bonds[], flaws[]}, seed?}
 * @returns {{backstory, personality, ideals, bonds, flaws, appearance}}
 */
export function generateStory (ctx) {
	const p = new Picker(makeRng(ctx.seed ?? null));
	const name = String(ctx.name || "").trim() || "Our hero";
	const x = {
		...ctx,
		p,
		// "Brother Ash" / "Sir Kael": keep the title with the name
		first: TITLES.test(name.split(/\s+/)[0]) ? name.split(/\s+/).slice(0, 2).join(" ") : name.split(/\s+/)[0],
		isDivine: /cleric|paladin/i.test(ctx.className || "") || getBackgroundTheme(ctx.background) === "faith",
		name,
		moral: moralOf(ctx.alignment),
		ethic: ethicOf(ctx.alignment),
		theme: getBackgroundTheme(ctx.background),
		className: ctx.className || "adventurer",
		subclass: ctx.subclass || "",
	};
	const cast = makeCast(p, x);

	// Arc: weighted by fit, so the same character can still get different stories
	const arc = p.weighted(ARCS.map(a => [a, a.fits(x)]));

	const depth = ARC_DEPTH[arc.id];
	const from = (v) => p.one([].concat(typeof v === "function" ? v(cast, x) : v));
	const scoresRaw = ctx.scores || {};
	const topAb = Object.entries(scoresRaw).filter(([k]) => ABIL_NAMES[k]).sort((a, b) => b[1] - a[1])[0]?.[0];

	const prose = ARC_PROSE[arc.id];
	const beat = (fn) => p.one([].concat(fn(cast, x)));
	const lcFirst = (t) => String(t).replace(/^([A-Z])(?=[a-z])/, (m) => m.toLowerCase());
	const noEnd = (t) => String(t).trim().replace(/[.!]$/, "");

	// 1) A hook, who they are (a contradiction worth playing) and where they come from
	const adj = ADJ[topAb] || "wary";
	const coreLine = p.one((CORE[x.theme] || CORE.wanderer)[x.moral] || CORE.wanderer[x.moral]);
	const origin = p.one((ORIGINS[x.theme] || ORIGINS.wanderer)(cast)).replace(/^was /, "were ");
	const p1 = [
		beat(prose.opener),
		sentence(`${x.name} is ${article(adj)} ${adj} ${lc(x.species || "wanderer")} who ${coreLine}`),
		sentence(getSpeciesLine(p, x, cast)),
		sentence(p.one([
			`As ${article(x.background || "wanderer")} ${lc(x.background || "wanderer")}, they ${origin}`,
			`Before any of this, they ${origin}`,
			`Long before anyone called them an adventurer, they ${origin}`,
		])),
	].join(" ");

	// 2) How they found their power, and the moment everything changed
	const p2 = [sentence(getPowerLine(p, x, cast)), p.one(["", "But that isn't what set them on the road.", "Their life might have stayed small, if not for what happened next.", "Then everything changed."]), beat(prose.scene)].filter(Boolean).join(" ");

	// 3) What it did to them
	const p3 = beat(prose.aftermath);

	// 4) What they want, what they need, what they fear, and the thing they haven't told anyone
	const p4 = [
		sentence(`Now ${x.first} wants one thing above all: ${lcFirst(noEnd(from(depth.want)))}`),
		sentence(p.one([
			`What they won't admit, even to themselves, is that what they really need is ${lcFirst(noEnd(from(depth.need)).replace(/^to /, "to "))}`,
			`Underneath that, though they'd never say it aloud, they need ${lcFirst(noEnd(from(depth.need)))}`,
		])),
		sentence(`What frightens them most is ${lcFirst(noEnd(from(depth.fear)))}`),
		sentence(p.one([`And there is something they have told no one: ${lcFirst(noEnd(p.one([].concat(arc.secret(cast)))))}`, `They also carry a secret: ${lcFirst(noEnd(p.one([].concat(arc.secret(cast)))))}`])),
	].join(" ");

	// 5) Why they want to be in this party
	let why;
	if (x.moral === "evil") {
		why = [
			sentence(arc.evilParty(cast)),
			sentence(p.one(EVIL_LINES[x.ethic])),
			sentence(`And whatever else they are, ${lcFirst(noEnd(p.one(EVIL_LINE_NOT_CROSSED)))}`),
		].join(" ");
	} else {
		why = [sentence(p.one([].concat(arc.party(cast)))), sentence(p.one(x.moral === "good" ? GOOD_LINES : NEUTRAL_LINES))].join(" ");
	}
	const offer = p.one(OFFER[lc(x.className)] || ["They bring a skill set the party didn't know it was missing."]);
	const p5 = [why, sentence(`In return, ${lcFirst(noEnd(offer))}`), sentence(`On the road, ${x.first} ${p.one(CAMP[x.theme] || CAMP.wanderer)}`)].join(" ");

	let backstory = [p1, p2, p3, p4, p5].join("\n\n");
	backstory = introducePeople(backstory, cast);

	// Personality: one trait from the background's table (if it has one) + one quirk from scores/skills/class
	const scores = ctx.scores || {};
	const byScore = Object.entries(scores).filter(([k]) => ABIL_NAMES[k]).sort((a, b) => b[1] - a[1]);
	const quirks = [
		...(byScore[0] ? ABILITY_QUIRKS.high[byScore[0][0]] : []),
		...(byScore.at(-1) && byScore.at(-1)[1] <= 10 ? ABILITY_QUIRKS.low[byScore.at(-1)[0]] : []),
		...(ctx.skills || []).map(s => SKILL_QUIRKS[lc(s)]).filter(Boolean),
	];
	const tableTraits = ctx.bgTables?.personality || [];
	const traits = [tableTraits.length && p.chance(0.7) ? p.one(tableTraits) : null, p.one(quirks.length ? quirks : Object.values(SKILL_QUIRKS))].filter(Boolean);
	if (traits.length < 2) traits.push(p.one(Object.values(SKILL_QUIRKS)));

	// Ideal: from the background's table when one matches the alignment, else by alignment
	const tag = ALIGN_TAG(x.moral, x.ethic);
	const tableIdeals = (ctx.bgTables?.ideals || []).filter(i => new RegExp(`\\((?:[^)]*\\b)?(${tag}|Any)\\b`, "i").test(i));
	let ideals;
	if (tableIdeals.length && p.chance(0.6)) ideals = p.one(tableIdeals);
	else {
		const ethicTag = x.ethic === "lawful" ? "Lawful" : "Chaotic";
		// (An ideal that rejects all law doesn't suit a lawful character, and vice versa)
		const clash = (title) => (x.ethic === "lawful" && /^(Freedom|Independence|Change|Spontaneity)\./.test(title)) || (x.ethic === "chaotic" && /^(Order|Duty|Honour)\./.test(title));
		const pool = [...IDEALS[x.moral].map(i => [...i, tag]), ...(x.ethic !== "neutral" ? IDEALS[x.ethic].map(i => [...i, ethicTag]) : [])].filter(([title]) => !clash(title));
		const [title, text, t] = p.one(pool);
		ideals = `${title} ${text} (${t})`;
	}

	const bonds = introducePeople(arc.bond(cast), cast, {isFirstPerson: true});
	const flaws = p.chance(0.75) ? p.one([].concat(arc.flaw(cast))) : p.one(ctx.bgTables?.flaws?.length ? ctx.bgTables.flaws : [].concat(arc.flaw(cast)));
	const appearance = `${x.first} is ${topAb && p.chance(0.75) ? p.one(APPEARANCE.buildBy[topAb]) : p.one(APPEARANCE.build)}. They have ${p.one(APPEARANCE.mark)} and favour ${p.one(APPEARANCE.wear)}, and they always carry ${cast.relic}.`;

	return {backstory, personality: traits.join(" "), ideals, bonds, flaws, appearance, arc: arc.id};
}

export const CbStoryInternals = {ARCS, getBackgroundTheme, moralOf, ethicOf};
