import { readFileSync, writeFileSync, readdirSync } from "fs";

// Read current version from manifest.json
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const currentVersion = manifest.version;

// Parse semantic version (supports pre-release versions like 4.0.0-beta.0)
function parseVersion(version) {
	const match = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-[\w.]+)?$/);
	if (!match) return null;
	return {
		major: parseInt(match[1]),
		minor: parseInt(match[2]),
		patch: parseInt(match[3]),
		full: version
	};
}

// Directory rebuilds may have no .git directory. Only use committed metadata.
const releaseDates = JSON.parse(readFileSync("release-dates.json", "utf8"));

// Get all release note files and bundle versions from the current major series (includes pre-release versions)
const releaseFiles = readdirSync("docs/releases")
	.filter(f => f.match(/^\d+\.\d+\.\d+(?:-[\w.]+)?\.md$/))
	.map(f => f.replace('.md', ''))
	.map(v => parseVersion(v))
	.filter(v => v !== null)
	.sort((a, b) => {
		if (a.major !== b.major) return b.major - a.major;
		if (a.minor !== b.minor) return b.minor - a.minor;
		if (a.patch !== b.patch) return b.patch - a.patch;
		// Deterministic tie-breaker for prereleases with the same timestamp.
		return a.full < b.full ? 1 : a.full > b.full ? -1 : 0;
	});

const current = parseVersion(currentVersion);
if (!current) {
	console.error(`Invalid version format: ${currentVersion}`);
	process.exit(1);
}

// Bundle all patches from the current major series.
const versionsToBundle = releaseFiles
	.filter(v => v.major === current.major)
	.map(v => v.full);

// Keep the current release first, followed by the most recent entries.
const versionsWithDates = versionsToBundle.map(version => ({
	version,
	date: releaseDates[version] ?? null
})).sort((a, b) => {
	const currentOrder = Number(b.version === currentVersion) - Number(a.version === currentVersion);
	if (currentOrder) return currentOrder;
	// Other versions without dates go to the end
	if (!a.date && !b.date) return 0;
	if (!a.date) return 1;
	if (!b.date) return -1;
	// Sort by date descending (newest first)
	return new Date(b.date).getTime() - new Date(a.date).getTime();
});
const bundledVersionList = versionsWithDates.map(({ version }) => version);

// Generate imports and metadata
const imports = versionsWithDates.map(({ version }, index) =>
	`import releaseNotes${index} from "../docs/releases/${version}.md";`
).join('\n');

const releaseNotesArray = versionsWithDates.map(({ version, date }, index) => {
	return `	{
		version: "${version}",
		content: releaseNotes${index},
		date: ${JSON.stringify(date)},
		isCurrent: ${version === currentVersion}
	}`;
}).join(',\n');

// Generate the TypeScript file
const content = `// Auto-generated file - do not edit manually
// This file is regenerated during the build process to bundle release notes

${imports}

export interface ReleaseNoteVersion {
	version: string;
	content: string;
	date: string | null;
	isCurrent: boolean;
}

export const CURRENT_VERSION = "${currentVersion}";
export const RELEASE_NOTES_BUNDLE: ReleaseNoteVersion[] = [
${releaseNotesArray}
];
`;

// Write to src/releaseNotes.ts
writeFileSync("src/releaseNotes.ts", content);

console.log(`✓ Generated release notes bundle for version ${currentVersion}`);
console.log(`  Bundled versions: ${bundledVersionList.join(', ')}`);
