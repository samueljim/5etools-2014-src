// Account page — passkey (WebAuthn) sign-up and sign-in. Passwords are not supported.
"use strict";

let API_BASE_URL = "https://5etools-character-sync.thesamueljim.workers.dev/api";

/* ------------------------------------------------------------------ WebAuthn JSON helpers */

const b64urlToBuffer = (str) => {
	const pad = "=".repeat((4 - (str.length % 4)) % 4);
	const bin = atob((str + pad).replace(/-/g, "+").replace(/_/g, "/"));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out.buffer;
};

const bufferToB64url = (buf) => {
	const bytes = new Uint8Array(buf);
	let bin = "";
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const toCreationOptions = (json) => {
	if (PublicKeyCredential.parseCreationOptionsFromJSON) return PublicKeyCredential.parseCreationOptionsFromJSON(json);
	return {
		...json,
		challenge: b64urlToBuffer(json.challenge),
		user: { ...json.user, id: b64urlToBuffer(json.user.id) },
		excludeCredentials: (json.excludeCredentials || []).map(c => ({ ...c, id: b64urlToBuffer(c.id) })),
	};
};

const toRequestOptions = (json) => {
	if (PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(json);
	return {
		...json,
		challenge: b64urlToBuffer(json.challenge),
		allowCredentials: (json.allowCredentials || []).map(c => ({ ...c, id: b64urlToBuffer(c.id) })),
	};
};

const credentialToJSON = (cred) => {
	if (typeof cred.toJSON === "function") {
		try {
			return cred.toJSON();
		} catch (e) { /* fall through to manual encoding */ }
	}
	const r = cred.response;
	const response = r.attestationObject
		? {
			clientDataJSON: bufferToB64url(r.clientDataJSON),
			attestationObject: bufferToB64url(r.attestationObject),
			transports: typeof r.getTransports === "function" ? r.getTransports() : undefined,
		}
		: {
			clientDataJSON: bufferToB64url(r.clientDataJSON),
			authenticatorData: bufferToB64url(r.authenticatorData),
			signature: bufferToB64url(r.signature),
			userHandle: r.userHandle ? bufferToB64url(r.userHandle) : undefined,
		};
	return {
		id: cred.id,
		rawId: bufferToB64url(cred.rawId),
		type: cred.type,
		authenticatorAttachment: cred.authenticatorAttachment || undefined,
		clientExtensionResults: cred.getClientExtensionResults?.() || {},
		response,
	};
};

/** A friendly default name for a new passkey, e.g. "Chrome on macOS". */
const guessPasskeyName = () => {
	const ua = navigator.userAgent;
	const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
	const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
	return os ? `${browser} on ${os}` : browser;
};

/** Turn WebAuthn DOMExceptions into something a person can act on. */
const describeWebAuthnError = (e) => {
	switch (e?.name) {
		case "NotAllowedError": return "Cancelled or timed out. Try again when you're ready.";
		case "InvalidStateError": return "This device already has a passkey for this account.";
		case "SecurityError": return "Passkeys aren't available on this address.";
		case "AbortError": return "Cancelled.";
		default: return e?.message || String(e);
	}
};

/* ------------------------------------------------------------------ session + API */

class UserAuthManager {
	static SESSION_TOKEN_KEY = "sessionToken";
	static USER_DATA_KEY = "currentUser";

	static getSessionToken () {
		try {
			return localStorage.getItem(this.SESSION_TOKEN_KEY);
		} catch (e) {
			return null;
		}
	}

	static setSessionToken (token) {
		try {
			if (token) localStorage.setItem(this.SESSION_TOKEN_KEY, token);
			else localStorage.removeItem(this.SESSION_TOKEN_KEY);
		} catch (e) { /* storage unavailable */ }
	}

	static getCurrentUser () {
		try {
			const stored = localStorage.getItem(this.USER_DATA_KEY);
			return stored ? JSON.parse(stored) : null;
		} catch (e) {
			return null;
		}
	}

	static setCurrentUser (user) {
		try {
			if (user) localStorage.setItem(this.USER_DATA_KEY, JSON.stringify(user));
			else localStorage.removeItem(this.USER_DATA_KEY);
		} catch (e) { /* storage unavailable */ }
	}

	static isLoggedIn () {
		return !!(this.getSessionToken() && this.getCurrentUser());
	}

	static isPasskeySupported () {
		return typeof window.PublicKeyCredential === "function" && !!navigator.credentials?.create;
	}

	static async _api (path, { method = "POST", body, auth = false } = {}) {
		const headers = {};
		if (body !== undefined) headers["Content-Type"] = "application/json";
		if (auth) headers["X-Session-Token"] = this.getSessionToken() || "";
		const response = await fetch(`${API_BASE_URL}${path}`, {
			method,
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
		});
		const data = await response.json().catch(() => ({}));
		if (!response.ok) {
			const err = new Error(data.error || `Request failed (${response.status})`);
			err.status = response.status;
			throw err;
		}
		return { data, response };
	}

	static _storeSession ({ data, response }) {
		const token = response.headers.get("X-Session-Token") || data.sessionToken;
		if (!token) throw new Error("Server did not return a session.");
		this.setSessionToken(token);
		this.setCurrentUser(data.user);
		return data.user;
	}

	/** Create an account with a new passkey. */
	static async signUp (username) {
		const { data } = await this._api("/auth/passkey/register/options", { body: { username } });
		const cred = await navigator.credentials.create({ publicKey: toCreationOptions(data.options) });
		const res = await this._api("/auth/passkey/register/verify", {
			body: { challengeId: data.challengeId, response: credentialToJSON(cred), name: guessPasskeyName() },
		});
		return this._storeSession(res);
	}

	/** Sign in with any passkey registered on this site (no username needed). */
	static async signIn () {
		const { data } = await this._api("/auth/passkey/login/options", { body: {} });
		const cred = await navigator.credentials.get({ publicKey: toRequestOptions(data.options) });
		const res = await this._api("/auth/passkey/login/verify", {
			body: { challengeId: data.challengeId, response: credentialToJSON(cred) },
		});
		return this._storeSession(res);
	}

	/** Look up who a setup link is for (also validates it). */
	static async getSetupOptions (code) {
		const { data } = await this._api("/auth/passkey/setup/options", { body: { code } });
		return data;
	}

	/** Redeem a single-use setup link by registering a passkey on that account. */
	static async completeSetup (setupData) {
		const cred = await navigator.credentials.create({ publicKey: toCreationOptions(setupData.options) });
		const res = await this._api("/auth/passkey/setup/verify", {
			body: { challengeId: setupData.challengeId, response: credentialToJSON(cred), name: guessPasskeyName() },
		});
		return this._storeSession(res);
	}

	static async addPasskey () {
		const { data } = await this._api("/auth/passkey/add/options", { body: {}, auth: true });
		const cred = await navigator.credentials.create({ publicKey: toCreationOptions(data.options) });
		await this._api("/auth/passkey/add/verify", {
			body: { challengeId: data.challengeId, response: credentialToJSON(cred), name: guessPasskeyName() },
			auth: true,
		});
	}

	static async listPasskeys () {
		const { data } = await this._api("/auth/passkeys", { method: "GET", auth: true });
		return data.passkeys || [];
	}

	static async removePasskey (id) {
		await this._api(`/auth/passkeys?id=${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
	}

	static async logout () {
		try {
			if (this.getSessionToken()) await this._api("/auth/logout", { auth: true });
		} catch (e) {
			console.warn("Server logout failed (proceeding with local logout):", e);
		}
		this.setSessionToken(null);
		this.setCurrentUser(null);
		return true;
	}

	/** Refresh the stored user from the server; clears the session if it's no longer valid. */
	static async getUserInfo () {
		if (!this.getSessionToken()) return { success: false, error: "Not logged in" };
		try {
			const { data } = await this._api("/auth/me", { method: "GET", auth: true });
			this.setCurrentUser(data.user);
			return { success: true, user: data.user };
		} catch (e) {
			if (e.status === 401) {
				this.setSessionToken(null);
				this.setCurrentUser(null);
			}
			return { success: false, error: e.message, offline: !e.status };
		}
	}
}

/* ------------------------------------------------------------------ page controller */

class UserManager {
	constructor () {
		this._setupCode = new URLSearchParams(window.location.search).get("setup");
		this._setupData = null;
		this._bind();
		this._updateConnectivity();
		window.addEventListener("online", () => this._updateConnectivity());
		window.addEventListener("offline", () => this._updateConnectivity());

		if (!UserAuthManager.isPasskeySupported()) {
			document.getElementById("auth-unsupported").classList.remove("ve-hidden");
			document.querySelectorAll("#auth-signin-btn, #auth-signup-btn, #auth-setup-btn, #auth-add-passkey-btn").forEach(b => { b.disabled = true; });
		}

		this.render();
		if (this._setupCode) this._loadSetup();
		if (UserAuthManager.isLoggedIn()) UserAuthManager.getUserInfo().then(() => this.render());
	}

	_bind () {
		document.getElementById("auth-signin-btn").addEventListener("click", () => this.signIn());
		document.getElementById("auth-signup-form").addEventListener("submit", (evt) => {
			evt.preventDefault();
			this.signUp();
		});
		document.getElementById("auth-setup-btn").addEventListener("click", () => this.completeSetup());
		document.getElementById("auth-logout-btn").addEventListener("click", () => this.logout());
		document.getElementById("auth-add-passkey-btn").addEventListener("click", () => this.addPasskey());
	}

	_updateConnectivity () {
		document.getElementById("auth-offline").classList.toggle("ve-hidden", navigator.onLine !== false);
	}

	_msg (id, text, kind = "info") {
		const el = document.getElementById(id);
		el.textContent = text || "";
		el.className = `auth__message auth__message--${kind}`;
	}

	async _busy (btnId, fn) {
		const btn = document.getElementById(btnId);
		if (btn.disabled) return;
		btn.disabled = true;
		try {
			await fn();
		} finally {
			btn.disabled = !UserAuthManager.isPasskeySupported();
		}
	}

	render () {
		const user = UserAuthManager.getCurrentUser();
		const signedIn = UserAuthManager.isLoggedIn();
		const showSetup = !!this._setupCode && !signedIn;

		document.getElementById("auth-setup").classList.toggle("ve-hidden", !showSetup);
		document.getElementById("auth-signed-out").classList.toggle("ve-hidden", signedIn || showSetup);
		document.getElementById("auth-signed-in").classList.toggle("ve-hidden", !signedIn);

		if (signedIn) {
			document.getElementById("auth-username").textContent = user.username;
			document.getElementById("auth-create-character").href = `charactereditor.html?level=0&source=${encodeURIComponent(user.username)}`;
			this._renderPasskeys();
		}
	}

	async _renderPasskeys () {
		const list = document.getElementById("auth-passkey-list");
		list.textContent = "";
		let passkeys;
		try {
			passkeys = await UserAuthManager.listPasskeys();
		} catch (e) {
			this._msg("auth-passkeys-message", navigator.onLine === false ? "Connect to the internet to manage passkeys." : e.message, "error");
			return;
		}
		for (const pk of passkeys) {
			const li = document.createElement("li");
			li.className = "list-group-item auth__passkey";
			const info = document.createElement("div");
			const name = document.createElement("strong");
			name.textContent = pk.name || "Passkey";
			const meta = document.createElement("small");
			meta.className = "text-muted d-block";
			const added = pk.created_at ? new Date(pk.created_at).toLocaleDateString() : "?";
			const used = pk.last_used_at ? new Date(pk.last_used_at).toLocaleDateString() : "never";
			meta.textContent = `Added ${added} · Last used ${used}${pk.backed_up ? " · Synced" : ""}`;
			info.append(name, meta);

			const btn = document.createElement("button");
			btn.className = "ve-btn ve-btn-xs ve-btn-danger";
			btn.textContent = "Remove";
			btn.disabled = passkeys.length <= 1;
			btn.title = passkeys.length <= 1 ? "Add another passkey before removing this one" : "";
			btn.addEventListener("click", () => this.removePasskey(pk));
			li.append(info, btn);
			list.append(li);
		}
	}

	async signIn () {
		await this._busy("auth-signin-btn", async () => {
			this._msg("auth-signin-message", "Waiting for your passkey…");
			try {
				const user = await UserAuthManager.signIn();
				this._msg("auth-signin-message", "");
				this.render();
				this._msg("auth-passkeys-message", `Welcome back, ${user.username}!`, "ok");
			} catch (e) {
				this._msg("auth-signin-message", e instanceof DOMException ? describeWebAuthnError(e) : e.message, "error");
			}
		});
	}

	async signUp () {
		const input = document.getElementById("auth-signup-username");
		const username = input.value.trim();
		if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
			this._msg("auth-signup-message", "Username must be 3–32 characters: letters, numbers, - or _.", "error");
			input.focus();
			return;
		}
		await this._busy("auth-signup-btn", async () => {
			this._msg("auth-signup-message", "Create a passkey when your browser asks…");
			try {
				await UserAuthManager.signUp(username);
				input.value = "";
				this._msg("auth-signup-message", "");
				this.render();
				this._msg("auth-passkeys-message", `Account "${username}" created. Add a passkey on your other devices too.`, "ok");
			} catch (e) {
				this._msg("auth-signup-message", e instanceof DOMException ? describeWebAuthnError(e) : e.message, "error");
			}
		});
	}

	async _loadSetup () {
		if (UserAuthManager.isLoggedIn()) return;
		this._msg("auth-setup-message", "Checking link…");
		try {
			this._setupData = await UserAuthManager.getSetupOptions(this._setupCode);
			document.getElementById("auth-setup-username").textContent = this._setupData.username;
			this._msg("auth-setup-message", "");
		} catch (e) {
			document.getElementById("auth-setup-btn").disabled = true;
			this._msg("auth-setup-message", e.message, "error");
		}
	}

	async completeSetup () {
		await this._busy("auth-setup-btn", async () => {
			try {
				// Setup options (and their challenge) are single use and expire; fetch fresh ones on retry
				if (!this._setupData) this._setupData = await UserAuthManager.getSetupOptions(this._setupCode);
				this._msg("auth-setup-message", "Create a passkey when your browser asks…");
				const data = this._setupData;
				this._setupData = null;
				const user = await UserAuthManager.completeSetup(data);
				this._setupCode = null;
				history.replaceState(null, "", window.location.pathname); // drop the used code from the URL
				this.render();
				this._msg("auth-passkeys-message", `Passkey added — you're signed in as ${user.username}.`, "ok");
			} catch (e) {
				this._msg("auth-setup-message", e instanceof DOMException ? describeWebAuthnError(e) : e.message, "error");
			}
		});
	}

	async addPasskey () {
		await this._busy("auth-add-passkey-btn", async () => {
			this._msg("auth-passkeys-message", "Create a passkey when your browser asks…");
			try {
				await UserAuthManager.addPasskey();
				this._msg("auth-passkeys-message", "Passkey added.", "ok");
				this._renderPasskeys();
			} catch (e) {
				if (e.status === 401) return this._sessionExpired();
				this._msg("auth-passkeys-message", e instanceof DOMException ? describeWebAuthnError(e) : e.message, "error");
			}
		});
	}

	async removePasskey (pk) {
		if (!confirm(`Remove the passkey "${pk.name || "Passkey"}"? You won't be able to sign in with it any more.`)) return;
		try {
			await UserAuthManager.removePasskey(pk.id);
			this._msg("auth-passkeys-message", "Passkey removed.", "ok");
			this._renderPasskeys();
		} catch (e) {
			if (e.status === 401) return this._sessionExpired();
			this._msg("auth-passkeys-message", e.message, "error");
		}
	}

	_sessionExpired () {
		UserAuthManager.setSessionToken(null);
		UserAuthManager.setCurrentUser(null);
		this.render();
		this._msg("auth-signin-message", "Your session expired. Sign in again.", "error");
	}

	async logout () {
		await UserAuthManager.logout();
		this.render();
		this._msg("auth-signin-message", "Signed out.", "ok");
	}
}

let userManager;
window.addEventListener("load", () => {
	userManager = new UserManager();
	window.userManager = userManager;
});

window.UserAuthManager = UserAuthManager;
