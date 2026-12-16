/**
 * Passkey (WebAuthn) authentication — the only way to sign in.
 *
 * Endpoints (JSON):
 *   POST   /api/auth/passkey/register/options  {username}            → create account: options
 *   POST   /api/auth/passkey/register/verify   {challengeId, response}
 *   POST   /api/auth/passkey/login/options     {}                    → usernameless sign-in
 *   POST   /api/auth/passkey/login/verify      {challengeId, response}
 *   POST   /api/auth/passkey/add/options       {}        (session)   → add another passkey
 *   POST   /api/auth/passkey/add/verify        {challengeId, response}
 *   POST   /api/auth/passkey/setup/options     {code}                → redeem admin setup link
 *   POST   /api/auth/passkey/setup/verify      {challengeId, response}
 *   GET    /api/auth/passkeys                            (session)   → list my passkeys
 *   DELETE /api/auth/passkeys?id=<credentialId>          (session)   → remove (not the last one)
 *   GET    /api/auth/me                                  (session)
 *   POST   /api/auth/logout                              (session)
 *
 * Successful sign-in/registration returns `{success, user, sessionToken}` and also sets the
 * `X-Session-Token` response header (what existing clients read).
 *
 * Relying party: the browser page's origin must be listed in env.WEBAUTHN_ORIGINS
 * (comma-separated, e.g. "https://5e.bne.sh"); the RP ID is that origin's hostname.
 */

import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";

const RP_NAME = "5etools Characters";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const USERNAME_RE = /^[A-Za-z0-9_-]{3,32}$/;
const DEFAULT_ORIGINS = "https://5e.bne.sh";

/* ------------------------------------------------------------------ utils */

function setCORSHeaders (response) {
	response.headers.set("Access-Control-Allow-Origin", "*");
	response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
	response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Session-Token, Cache-Control, Pragma, Expires");
	response.headers.set("Access-Control-Expose-Headers", "X-Session-Token");
	response.headers.set("Access-Control-Max-Age", "3600");
	return response;
}

function json (data, status = 200, extraHeaders = {}) {
	return setCORSHeaders(new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json", ...extraHeaders },
	}));
}

const isoNow = () => new Date().toISOString();
const isoIn = (ms) => new Date(Date.now() + ms).toISOString();

function randomHex (bytes) {
	const arr = new Uint8Array(bytes);
	crypto.getRandomValues(arr);
	return Array.from(arr, b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex (str) {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
	return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes (hex) {
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
	return out;
}

function isValidSessionToken (token) {
	return typeof token === "string" && /^[0-9a-f]{64}$/.test(token);
}

function getSessionTokenFromRequest (request) {
	return request.headers.get("X-Session-Token")
		|| request.headers.get("Authorization")?.replace("Bearer ", "")
		|| null;
}

async function readJson (request) {
	try {
		return await request.json();
	} catch (e) {
		return {};
	}
}

/**
 * Resolve the relying party from the page's Origin header against the allowlist.
 * @returns {{origin: string, rpID: string} | null}
 */
function getRelyingParty (request, env) {
	const origin = request.headers.get("Origin");
	if (!origin) return null;
	const allowed = String(env.WEBAUTHN_ORIGINS || DEFAULT_ORIGINS).split(",").map(s => s.trim()).filter(Boolean);
	if (!allowed.includes(origin)) return null;
	return { origin, rpID: new URL(origin).hostname };
}

const publicUser = (user) => ({
	id: user.id,
	username: user.username,
	created_at: user.created_at,
	last_login: user.last_login,
});

/* ------------------------------------------------------------------ sessions */

async function getUserFromSession (sessionToken, db) {
	if (!isValidSessionToken(sessionToken)) return null;
	return db.prepare(`
		SELECT u.id, u.username, u.created_at, u.last_login
		FROM users u
		JOIN user_sessions s ON u.id = s.user_id
		WHERE s.session_token = ? AND datetime(s.expires_at) > datetime('now')
	`).bind(sessionToken).first();
}

async function createSessionResponse (db, user, status = 200) {
	const sessionToken = randomHex(32);
	await db.batch([
		db.prepare("DELETE FROM user_sessions WHERE datetime(expires_at) <= datetime('now')"),
		db.prepare("INSERT INTO user_sessions (user_id, session_token, expires_at) VALUES (?, ?, ?)")
			.bind(user.id, sessionToken, isoIn(SESSION_TTL_MS)),
		db.prepare("UPDATE users SET last_login = ?, updated_at = ? WHERE id = ?").bind(isoNow(), isoNow(), user.id),
	]);
	return json({ success: true, user: publicUser(user), sessionToken }, status, { "X-Session-Token": sessionToken });
}

/* ------------------------------------------------------------------ challenges */

async function createChallenge (db, { challenge, purpose, userId = null, username = null, userHandle = null, setupCodeHash = null }) {
	const id = randomHex(16);
	await db.batch([
		db.prepare("DELETE FROM auth_challenges WHERE datetime(expires_at) <= datetime('now')"),
		db.prepare(`INSERT INTO auth_challenges (id, challenge, purpose, user_id, username, user_handle, setup_code_hash, expires_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
			.bind(id, challenge, purpose, userId, username, userHandle, setupCodeHash, isoIn(CHALLENGE_TTL_MS)),
	]);
	return id;
}

/** Single use: deletes the challenge as it is read. */
async function consumeChallenge (db, id, purpose) {
	if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) return null;
	const row = await db.prepare("DELETE FROM auth_challenges WHERE id = ? RETURNING *").bind(id).first();
	if (!row || row.purpose !== purpose) return null;
	if (new Date(row.expires_at).getTime() <= Date.now()) return null;
	return row;
}

/* ------------------------------------------------------------------ credentials */

async function getUserCredentials (db, userId) {
	const { results } = await db.prepare("SELECT id, transports FROM passkey_credentials WHERE user_id = ?").bind(userId).all();
	return (results || []).map(c => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined }));
}

function registrationOptions (rp, { username, userHandleHex, excludeCredentials = [] }) {
	return generateRegistrationOptions({
		rpName: RP_NAME,
		rpID: rp.rpID,
		userName: username,
		userDisplayName: username,
		userID: hexToBytes(userHandleHex),
		attestationType: "none",
		excludeCredentials,
		authenticatorSelection: {
			residentKey: "required", // discoverable: sign in without typing a username
			userVerification: "preferred",
		},
	});
}

async function verifyRegistration (rp, challengeRow, response) {
	let verification;
	try {
		verification = await verifyRegistrationResponse({
			response,
			expectedChallenge: challengeRow.challenge,
			expectedOrigin: rp.origin,
			expectedRPID: rp.rpID,
			requireUserVerification: false,
		});
	} catch (e) {
		console.warn("[AUTH] Registration verification error:", e.message);
		return null;
	}
	return verification.verified ? verification.registrationInfo : null;
}

function insertCredentialStmt (db, userId, info, name) {
	const { credential } = info;
	return db.prepare(`INSERT INTO passkey_credentials (id, user_id, public_key, counter, transports, device_type, backed_up, name)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
		.bind(
			credential.id,
			userId,
			isoBase64URL.fromBuffer(credential.publicKey),
			credential.counter || 0,
			credential.transports ? JSON.stringify(credential.transports) : null,
			info.credentialDeviceType || null,
			info.credentialBackedUp ? 1 : 0,
			typeof name === "string" && name.trim() ? name.trim().slice(0, 64) : null,
		);
}

/* ------------------------------------------------------------------ handlers */

async function handleRegisterOptions (request, env, rp) {
	const { username } = await readJson(request);
	if (typeof username !== "string" || !USERNAME_RE.test(username)) {
		return json({ error: "Username must be 3–32 characters: letters, numbers, - or _." }, 400);
	}
	const taken = await env.DB.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").bind(username).first();
	if (taken) return json({ error: "That username is taken." }, 409);

	const userHandleHex = randomHex(32);
	const options = await registrationOptions(rp, { username, userHandleHex });
	const challengeId = await createChallenge(env.DB, { challenge: options.challenge, purpose: "register", username, userHandle: userHandleHex });
	return json({ challengeId, options });
}

async function handleRegisterVerify (request, env, rp) {
	const { challengeId, response, name } = await readJson(request);
	const ch = await consumeChallenge(env.DB, challengeId, "register");
	if (!ch) return json({ error: "Sign-up expired. Please try again." }, 400);

	const info = await verifyRegistration(rp, ch, response);
	if (!info) return json({ error: "Passkey could not be verified." }, 400);

	const nowIso = isoNow();
	let user;
	try {
		user = await env.DB.prepare(`INSERT INTO users (username, webauthn_user_id, created_at, updated_at)
			VALUES (?, ?, ?, ?) RETURNING id, username, created_at, last_login`)
			.bind(ch.username, ch.user_handle, nowIso, nowIso)
			.first();
	} catch (e) {
		if (/UNIQUE/i.test(e.message)) return json({ error: "That username is taken." }, 409);
		throw e;
	}
	await insertCredentialStmt(env.DB, user.id, info, name).run();
	return createSessionResponse(env.DB, user, 201);
}

async function handleLoginOptions (request, env, rp) {
	const options = await generateAuthenticationOptions({
		rpID: rp.rpID,
		allowCredentials: [], // discoverable credentials: the authenticator offers the user's passkeys
		userVerification: "preferred",
	});
	const challengeId = await createChallenge(env.DB, { challenge: options.challenge, purpose: "login" });
	return json({ challengeId, options });
}

async function handleLoginVerify (request, env, rp) {
	const { challengeId, response } = await readJson(request);
	const ch = await consumeChallenge(env.DB, challengeId, "login");
	if (!ch) return json({ error: "Sign-in expired. Please try again." }, 400);

	const credId = response?.id;
	const cred = typeof credId === "string"
		? await env.DB.prepare("SELECT * FROM passkey_credentials WHERE id = ?").bind(credId).first()
		: null;
	if (!cred) return json({ error: "This passkey isn't registered here. It may have been removed." }, 401);

	let verification;
	try {
		verification = await verifyAuthenticationResponse({
			response,
			expectedChallenge: ch.challenge,
			expectedOrigin: rp.origin,
			expectedRPID: rp.rpID,
			credential: {
				id: cred.id,
				publicKey: isoBase64URL.toBuffer(cred.public_key),
				counter: cred.counter,
				transports: cred.transports ? JSON.parse(cred.transports) : undefined,
			},
			requireUserVerification: false,
		});
	} catch (e) {
		console.warn("[AUTH] Authentication verification error:", e.message);
		return json({ error: "Passkey could not be verified." }, 401);
	}
	if (!verification.verified) return json({ error: "Passkey could not be verified." }, 401);

	const { newCounter, credentialBackedUp } = verification.authenticationInfo;
	await env.DB.prepare("UPDATE passkey_credentials SET counter = ?, backed_up = ?, last_used_at = ? WHERE id = ?")
		.bind(newCounter, credentialBackedUp ? 1 : 0, isoNow(), cred.id).run();

	const user = await env.DB.prepare("SELECT id, username, created_at, last_login FROM users WHERE id = ?").bind(cred.user_id).first();
	if (!user) return json({ error: "Account not found." }, 401);
	return createSessionResponse(env.DB, user);
}

async function handleAddOptions (request, env, rp, user) {
	const row = await env.DB.prepare("SELECT webauthn_user_id FROM users WHERE id = ?").bind(user.id).first();
	const options = await registrationOptions(rp, {
		username: user.username,
		userHandleHex: row.webauthn_user_id,
		excludeCredentials: await getUserCredentials(env.DB, user.id),
	});
	const challengeId = await createChallenge(env.DB, { challenge: options.challenge, purpose: "add", userId: user.id });
	return json({ challengeId, options });
}

async function handleAddVerify (request, env, rp, user) {
	const { challengeId, response, name } = await readJson(request);
	const ch = await consumeChallenge(env.DB, challengeId, "add");
	if (!ch || ch.user_id !== user.id) return json({ error: "Request expired. Please try again." }, 400);

	const info = await verifyRegistration(rp, ch, response);
	if (!info) return json({ error: "Passkey could not be verified." }, 400);
	try {
		await insertCredentialStmt(env.DB, user.id, info, name).run();
	} catch (e) {
		if (/UNIQUE|PRIMARY/i.test(e.message)) return json({ error: "This passkey is already registered." }, 409);
		throw e;
	}
	return json({ success: true });
}

async function handleSetupOptions (request, env, rp) {
	const { code } = await readJson(request);
	if (typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code)) return json({ error: "Invalid setup link." }, 400);
	const codeHash = await sha256Hex(code);
	const row = await env.DB.prepare(`
		SELECT c.user_id, u.username, u.webauthn_user_id
		FROM account_setup_codes c JOIN users u ON u.id = c.user_id
		WHERE c.code_hash = ? AND c.used_at IS NULL AND datetime(c.expires_at) > datetime('now')
	`).bind(codeHash).first();
	if (!row) return json({ error: "This setup link is invalid, expired or already used." }, 400);

	const options = await registrationOptions(rp, {
		username: row.username,
		userHandleHex: row.webauthn_user_id,
		excludeCredentials: await getUserCredentials(env.DB, row.user_id),
	});
	const challengeId = await createChallenge(env.DB, { challenge: options.challenge, purpose: "setup", userId: row.user_id, setupCodeHash: codeHash });
	return json({ challengeId, options, username: row.username });
}

async function handleSetupVerify (request, env, rp) {
	const { challengeId, response, name } = await readJson(request);
	const ch = await consumeChallenge(env.DB, challengeId, "setup");
	if (!ch) return json({ error: "Setup expired. Please open the link again." }, 400);

	const info = await verifyRegistration(rp, ch, response);
	if (!info) return json({ error: "Passkey could not be verified." }, 400);

	// Mark the code used atomically; a second concurrent redemption gets 0 changes
	const used = await env.DB.prepare(`UPDATE account_setup_codes SET used_at = ?
		WHERE code_hash = ? AND used_at IS NULL AND datetime(expires_at) > datetime('now')`)
		.bind(isoNow(), ch.setup_code_hash).run();
	if (!used?.meta?.changes) return json({ error: "This setup link has already been used." }, 400);

	try {
		await insertCredentialStmt(env.DB, ch.user_id, info, name).run();
	} catch (e) {
		if (/UNIQUE|PRIMARY/i.test(e.message)) return json({ error: "This passkey is already registered." }, 409);
		throw e;
	}
	const user = await env.DB.prepare("SELECT id, username, created_at, last_login FROM users WHERE id = ?").bind(ch.user_id).first();
	return createSessionResponse(env.DB, user);
}

async function handleListPasskeys (request, env, user) {
	const { results } = await env.DB.prepare(`SELECT id, name, device_type, backed_up, created_at, last_used_at
		FROM passkey_credentials WHERE user_id = ? ORDER BY created_at`).bind(user.id).all();
	return json({ success: true, passkeys: results || [] });
}

async function handleDeletePasskey (request, env, user) {
	const id = new URL(request.url).searchParams.get("id");
	if (!id) return json({ error: "Passkey id required." }, 400);
	const { results } = await env.DB.prepare("SELECT id FROM passkey_credentials WHERE user_id = ?").bind(user.id).all();
	const mine = (results || []).map(r => r.id);
	if (!mine.includes(id)) return json({ error: "Passkey not found." }, 404);
	if (mine.length <= 1) return json({ error: "You can't remove your only passkey — add another one first." }, 400);
	await env.DB.prepare("DELETE FROM passkey_credentials WHERE id = ? AND user_id = ?").bind(id, user.id).run();
	return json({ success: true });
}

async function handleLogout (request, env) {
	const token = getSessionTokenFromRequest(request);
	if (token) await env.DB.prepare("DELETE FROM user_sessions WHERE session_token = ?").bind(token).run();
	return json({ success: true, message: "Logged out successfully" });
}

/* ------------------------------------------------------------------ router */

export async function handleAuthAPI (request, env) {
	if (request.method === "OPTIONS") return setCORSHeaders(new Response(null, { status: 200 }));

	const path = new URL(request.url).pathname;
	const method = request.method;

	try {
		// Passwords have been removed entirely
		if (path === "/api/auth/login" || path === "/api/auth/register") {
			return json({ error: "Password sign-in has been replaced by passkeys. Please refresh the page." }, 410);
		}

		if (path === "/api/auth/logout" && method === "POST") return handleLogout(request, env);

		// Session-authenticated endpoints
		const needsSession = path === "/api/auth/me"
			|| path === "/api/auth/passkeys"
			|| path.startsWith("/api/auth/passkey/add/");
		let user = null;
		if (needsSession) {
			user = await getUserFromSession(getSessionTokenFromRequest(request), env.DB);
			if (!user) return json({ error: "Invalid or expired session" }, 401);
		}

		if (path === "/api/auth/me" && method === "GET") return json({ success: true, user: publicUser(user) });
		if (path === "/api/auth/passkeys" && method === "GET") return handleListPasskeys(request, env, user);
		if (path === "/api/auth/passkeys" && method === "DELETE") return handleDeletePasskey(request, env, user);

		if (path.startsWith("/api/auth/passkey/") && method === "POST") {
			const rp = getRelyingParty(request, env);
			if (!rp) return json({ error: "Passkeys can only be used from the 5etools site." }, 403);

			switch (path) {
				case "/api/auth/passkey/register/options": return handleRegisterOptions(request, env, rp);
				case "/api/auth/passkey/register/verify": return handleRegisterVerify(request, env, rp);
				case "/api/auth/passkey/login/options": return handleLoginOptions(request, env, rp);
				case "/api/auth/passkey/login/verify": return handleLoginVerify(request, env, rp);
				case "/api/auth/passkey/add/options": return handleAddOptions(request, env, rp, user);
				case "/api/auth/passkey/add/verify": return handleAddVerify(request, env, rp, user);
				case "/api/auth/passkey/setup/options": return handleSetupOptions(request, env, rp);
				case "/api/auth/passkey/setup/verify": return handleSetupVerify(request, env, rp);
			}
		}

		return json({ error: "Auth endpoint not found" }, 404);
	} catch (error) {
		console.error("[AUTH] Error:", error);
		return json({ error: "Internal server error" }, 500);
	}
}

export { getUserFromSession, setCORSHeaders };
