#!/usr/bin/env node
/**
 * Issue a single-use link that lets an existing account register a passkey.
 * Used to convert accounts to passkeys and for recovery if someone loses all their passkeys.
 *
 *   node scripts/issue-setup-link.mjs <username> [--local [--persist-to DIR]] [--hours 24] [--origin https://5e.bne.sh]
 *
 * Only a SHA-256 hash of the code is stored; the printed link is the only copy of the code.
 * Defaults to the remote (production) database.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const ix = args.indexOf(name);
	return ix >= 0 ? args[ix + 1] : fallback;
};
const username = args.find(a => !a.startsWith("--") && !["--hours", "--origin", "--persist-to"].includes(args[args.indexOf(a) - 1]));
const persistTo = flag("--persist-to", null);
const isLocal = args.includes("--local");
const hours = Number(flag("--hours", "24"));
const origin = flag("--origin", isLocal ? "http://localhost:5050" : "https://5e.bne.sh");

if (!username || !/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
	console.error("Usage: node scripts/issue-setup-link.mjs <username> [--local] [--hours 24] [--origin URL]");
	process.exit(1);
}
if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 14) {
	console.error("--hours must be between 0 and 336");
	process.exit(1);
}

const code = randomBytes(32).toString("hex");
const codeHash = createHash("sha256").update(code).digest("hex");
const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();

// username is validated against a strict charset above, so inlining it is safe
const sql = `INSERT INTO account_setup_codes (code_hash, user_id, expires_at)
	SELECT '${codeHash}', id, '${expiresAt}' FROM users WHERE username = '${username}' COLLATE NOCASE
	RETURNING user_id`;

const target = isLocal ? ["--local", ...(persistTo ? [`--persist-to=${persistTo}`] : [])] : ["--remote"];
const out = execFileSync("npx", ["wrangler", "d1", "execute", "5etools-characters", ...target, "--json", "--command", sql], {
	encoding: "utf8",
	stdio: ["ignore", "pipe", "inherit"],
});
// RETURNING works for both local and remote (local mode doesn't report meta.changes)
const inserted = JSON.parse(out)?.[0]?.results?.length ?? 0;
if (inserted !== 1) {
	console.error(`No account named "${username}" found — nothing issued.`);
	process.exit(1);
}

console.log(`\nSetup link for ${username} (single use, expires ${expiresAt}):\n\n  ${origin}/login.html?setup=${code}\n`);
