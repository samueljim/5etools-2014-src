import {injectManifest} from "workbox-build";
import esbuild from "esbuild";
import fs from "fs";
import {spawnSync} from "child_process";
import {Command} from "commander";

const program = new Command()
	.option("--prod", "Build for production")

	.option("--skip-prerelease", "Skip caching prerelease data")
	.option("--skip-homebrew", "Skip caching homebrew data")

	.option("--dbg-force", "Force a service worker update on next reload")
;

program.parse(process.argv);
const params = program.opts();

if (params.dbgForce) console.warn("Forcing service worker update on next reload!");

// Refresh external image URL list used by the runtime manifest
const imageUrlGen = spawnSync(process.execPath, ["node/generate-image-urls.mjs"], {
	stdio: "inherit",
});
if (imageUrlGen.status !== 0) {
	console.warn("⚠️  Failed to regenerate image-urls.json; continuing with existing file if present.");
}

/**
 * convert from bytes to mb and label the units
 * @param {number} bytes
 * @returns String of the mb conversion with label
 */
const bytesToMb = (bytes) => `${(bytes / 1e6).toPrecision(3)} mb`;

const buildResultLog = (label, buildResult) => {
	console.log(`\n${label}:`);
	console.log(buildResult);
};

// we need to build the injector first so the glob matches and hashes the newest file
const esbuildBuildResultSwInjector = await esbuild.build({
	entryPoints: ["sw-injector-template.js"],
	bundle: true,
	minify: params.prod,
	drop: params.prod ? ["console"] : undefined,
	allowOverwrite: true,
	outfile: "sw-injector.js",
});

buildResultLog("esbuild bundling sw-injector-template.js", esbuildBuildResultSwInjector);

const workboxPrecacheBuildResult = await injectManifest({
	swSrc: "sw-template.js",
	swDest: "sw.js",
	injectionPoint: "self.__WB_PRECACHE_MANIFEST",
	maximumFileSizeToCacheInBytes: 5 /* mb */ * 1e6,
	globDirectory: "", // use the current directory - run this script from project root.
	globPatterns: [
		"js/**/*.js", // all js needs to be loaded
		"lib/**/*.js", // js in lib needs to be loaded
		"css/**/*.css", // all css needs to be loaded
		...params.skipHomebrew ? [] : ["homebrew/**/*.json"], // presumably if there is homebrew data it should also be loaded
		...params.skipPrerelease ? [] : ["prerelease/**/*.json"], // as above
		// we want to match all data unless its for an adventure
		"data/*.json", // root level data
		"data/**/!(adventure)/*.json", // matches all json in data unless it is a file inside a directory called adventure
		"*.html", // all html pages need to be loaded
		"search/*.json", // search data is needed
		"manifest.webmanifest", // we should make sure we have the manifest, although its not strictly needed...
		// we want to store fonts to make things styled nicely
		"fonts/glyphicons-halflings-regular.woff2",
		"fonts/Convergence-Regular.woff2",
		"fonts/Roboto-Regular.woff2",
		// dice-box 3D dice assets for offline support
		"lib/dice-box-assets/**/*.js", // dice-box JavaScript files
		"lib/dice-box-assets/**/*.json", // dice-box theme configurations
		"lib/dice-box-assets/**/*.wasm", // WebAssembly physics engine
		"lib/dice-box-assets/**/*.css", // dice-box styles
		// dice-box textures and models; ~5mb total, and the dice fail to render without them
		"lib/dice-box-assets/**/*.jpg",
		"lib/dice-box-assets/**/*.png",
		"lib/dice-box-assets/**/*.webp",
		"lib/dice-box-assets/**/*.gltf",
		"lib/dice-box-assets/**/*.glb",
		// we need to cache the sw-injector or we won't be injected
		"sw-injector.js",
	],
	globIgnores: [
		"**/node_modules/**/*",
		// dev-only harnesses; no reason to ship them to users' offline caches
		"test-*.html",
		"test_*.html",
	],
});

buildResultLog(
	`workbox manifest "self.__WB_PRECACHE_MANIFEST" injection`,
	{...workboxPrecacheBuildResult, size: bytesToMb(workboxPrecacheBuildResult.size)},
);

const workboxRuntimeBuildResult = await injectManifest({
	swSrc: "sw.js",
	swDest: "sw.js",
	injectionPoint: "self.__WB_RUNTIME_MANIFEST",
	maximumFileSizeToCacheInBytes: 50 /* mb */ * 1e6,
	globDirectory: "", // use the current directory - run this script from project root.
	/*
	it is less then ideal for these globs to match files that were already matched for pre-caching, but it wont break anything
	route precedence goes to pre-cache, so they won't fight and double cache the file
	however, doubly included files bloat the manifest, so ideal to avoid
	*/
	globPatterns: [
		"data/adventure/**/*.json", // matches all adventure json
		"icon/*.png", // all icons
		"*.png", // root images
		"*.svg", // root svg
	],
	manifestTransforms: [
		(manifest) => {
			// Load external image URLs and add them to the manifest
			let externalImageUrls = [];
			try {
				const imageUrlsFile = "image-urls.json";
				if (fs.existsSync(imageUrlsFile)) {
					const imageUrlsData = JSON.parse(fs.readFileSync(imageUrlsFile, "utf8"));
					externalImageUrls = imageUrlsData.urls || [];
					console.log(`📸 Adding ${externalImageUrls.length} external image URLs to runtime cache manifest`);
				} else {
					console.warn("⚠️  image-urls.json not found. Run 'node node/generate-image-urls.mjs' first to generate external image URLs.");
				}
			} catch (error) {
				console.error("Failed to load external image URLs:", error.message);
			}

			// Process the existing manifest entries
			const processedManifest = manifest.map(entry => [
				entry.url
					// sanitize spaces
					.replaceAll(" ", "%20"),
				entry.revision,
			]);

			// Add external image URLs to the manifest
			// These get a simple revision hash based on the URL
			const externalImageEntries = externalImageUrls.map(url => {
				// Normalize spaces / unsafe chars so keys match browser request URLs
				let normalized = url;
				try {
					const parsed = new URL(url);
					parsed.pathname = parsed.pathname
						.split("/")
						.map(seg => encodeURIComponent(decodeURIComponent(seg)))
						.join("/");
					normalized = parsed.href;
				} catch {
					normalized = url.replaceAll(" ", "%20");
				}
				return [
					normalized,
					// Use a simple hash of the URL as revision for external images
					// This ensures they get cached but can be updated if needed
					encodeURIComponent(normalized).slice(-8), // Use last 8 chars of encoded URL as revision
				];
			});

			return {
				manifest: [...processedManifest, ...externalImageEntries],
			};
		},
	],
});

buildResultLog(
	`workbox manifest "self.__WB_RUNTIME_MANIFEST" injection`,
	{...workboxRuntimeBuildResult, size: bytesToMb(workboxRuntimeBuildResult.size)},
);

const esbuildBuildResultSw = await esbuild.build({
	entryPoints: ["sw.js"],
	bundle: true,
	minify: params.prod,
	drop: params.prod ? ["console"] : undefined,
	banner: params.dbgForce ? {js: `/* Force-update timestamp: ${Date.now()} */`} : undefined,
	allowOverwrite: true,
	outfile: "sw.js",
});

buildResultLog("esbuild bundling sw-template.js", esbuildBuildResultSw);
