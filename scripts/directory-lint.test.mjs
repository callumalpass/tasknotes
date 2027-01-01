import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import stylelint from "stylelint";
import config from "../stylelint.directory.config.mjs";
import { reviewBundle } from "./lint-directory-bundle.mjs";

test("Obsidian compatibility checks cover declarations and style queries", async () => {
	const {
		results: [result],
	} = await stylelint.lint({
		config,
		code: `.card { clip-path: inset(50%); text-decoration-color: red; }
			@container list style(--layout: auto) { .card { display: grid; } }
			@container list (width < 640px) { .card { display: flex; } }`,
	});
	assert.equal(result.warnings.length, 3);
	for (const feature of ["css-clip-path", "text-decoration", "css-container-queries-style"]) {
		assert.ok(
			result.warnings.some((w) => w.severity === "warning" && w.text.includes(feature))
		);
	}
});

test("the bundle summary groups executable calls and ignores lookalikes", () => {
	const findings = reviewBundle(`
		window.require("node:fs/promises"); require("fs"); import("node:fs");
		this.app.vault.getFiles(); this.app.vault.getMarkdownFiles();
		navigator.clipboard.writeText("text");
		new Function("return 1"); (0, eval)("1");
	`);
	assert.deepEqual(
		Array.from(findings, ([label, info]) => [label, info.count]),
		[
			["Direct filesystem access", 3],
			["Vault enumeration", 2],
			["Clipboard access", 1],
			["Dynamic code execution", 2],
		]
	);
	assert.equal(
		reviewBundle(`
		// new Function("x")
		const example = "navigator.clipboard.readText()";
		model.getFiles(); require("fs-extra"); other.require("fs");
	`).size,
		0
	);
	assert.throws(() => reviewBundle("const ="), /Parsing error/);
});

test("artifact comparison detects even a one-byte difference", (t) => {
	const cwd = mkdtempSync(join(process.cwd(), ".directory-lint-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const script = fileURLToPath(new URL("./lint-directory-bundle.mjs", import.meta.url));
	const compare = () =>
		spawnSync(process.execPath, [script, "release.js"], { cwd, encoding: "utf8" });
	writeFileSync(join(cwd, "main.js"), "const a = 1;");
	writeFileSync(join(cwd, "release.js"), "const a = 1;");
	assert.equal(compare().status, 0);
	writeFileSync(join(cwd, "release.js"), "const a = 1;\n");
	const mismatch = compare();
	assert.equal(mismatch.status, 1);
	assert.match(mismatch.stderr, /differs from the supplied release asset/);
});
