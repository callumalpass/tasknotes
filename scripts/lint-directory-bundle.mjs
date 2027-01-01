import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Linter } from "eslint";

// Review the shipped JS, including dependencies. Group advisory findings
// by capability and show the first location in the minified file.
const fsModules = ["fs", "node:fs", "fs/promises", "node:fs/promises"];
const capabilities = [
	{
		selector: fsModules
			.flatMap((name) => [
				`CallExpression[callee.name="require"][arguments.0.value="${name}"]`,
				`CallExpression[callee.object.name=/^(window|globalThis)$/][callee.property.name="require"][arguments.0.value="${name}"]`,
				`ImportExpression[source.value="${name}"]`,
			])
			.join(", "),
		message: "Direct filesystem access",
	},
	{
		selector:
			'CallExpression[callee.object.property.name="vault"][callee.property.name=/^(getFiles|getMarkdownFiles|getAllLoadedFiles)$/]',
		message: "Vault enumeration",
	},
	{
		selector:
			'CallExpression[callee.object.object.name="navigator"][callee.object.property.name="clipboard"][callee.property.name=/^(read|write)(Text)?$/]',
		message: "Clipboard access",
	},
];

export function reviewBundle(source) {
	const messages = new Linter().verify(
		source,
		{
			languageOptions: { sourceType: "commonjs" },
			rules: {
				"no-eval": "warn",
				"no-new-func": "warn",
				"no-restricted-syntax": ["warn", ...capabilities],
			},
		},
		{ allowInlineConfig: false }
	);
	const findings = new Map();
	for (const { line, column, message, ruleId, severity } of messages) {
		if (severity === 2) throw new Error(`main.js:${line}:${column} ${message}`);
		const label = ruleId === "no-restricted-syntax" ? message : "Dynamic code execution";
		if (!findings.has(label)) findings.set(label, { line, column, count: 0 });
		findings.get(label).count++;
	}
	return findings;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const bundle = readFileSync("main.js");
	const findings = reviewBundle(bundle.toString("utf8"));
	for (const [label, { line, column, count }] of findings) {
		console.log(
			`main.js:${line}:${column}  ${label} (${count} call site${count === 1 ? "" : "s"})`
		);
	}

	const reference = process.argv[2];
	if (reference) {
		if (realpathSync(reference) === realpathSync("main.js")) {
			throw new Error("Use a separate copy of the release asset for comparison.");
		}
		if (bundle.equals(readFileSync(reference))) {
			console.log("main.js matches the supplied release asset byte for byte.");
		} else {
			console.error(
				"main.js differs from the supplied release asset. Check the commit, Git tags, lockfile and Node version."
			);
			process.exitCode = 1;
		}
	}
}
