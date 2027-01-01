import obsidian from "stylelint-config-obsidianmd";

// Use the published compatibility data, browser targets and exclusions. The rest
// of the preset includes theme formatting rules unrelated to plugin review.
const compatibility = "plugin/no-unsupported-browser-features";
export default {
	plugins: obsidian.plugins,
	rules: { [compatibility]: obsidian.rules[compatibility] },
};
