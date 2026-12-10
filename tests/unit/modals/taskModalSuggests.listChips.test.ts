import { App } from "obsidian";
import { ContextSuggest } from "../../../src/modals/taskModalSuggests";
import {
	attachTaskModalListChips,
	syncTaskModalInputValue,
} from "../../../src/modals/taskModalListChips";
import { MockObsidian } from "../../helpers/obsidian-runtime";

function setup(value: string) {
	const parent = document.body.createDiv();
	const input = parent.createEl("input");
	const onChange = jest.fn();
	const chips = attachTaskModalListChips({ input, value, removeLabel: (item) => `Remove ${item}`, onChange });
	const plugin = {
		cacheManager: { getAllContexts: jest.fn(() => ["home", "office", "errands"]) },
	};
	const suggest = new ContextSuggest(MockObsidian.createMockApp() as unknown as App, input, plugin as never);
	const suggestions = async () =>
		(
			await (suggest as unknown as {
				getSuggestions(query: string): Promise<Array<{ value: string }>>;
			}).getSuggestions(input.value)
		).map((suggestion) => suggestion.value);
	return { parent, input, onChange, chips, suggest, suggestions };
}

describe("context suggestions in a pill field", () => {
	beforeEach(() => {
		MockObsidian.reset();
		document.body.innerHTML = "";
	});

	it("leaves out contexts that are already pills", async () => {
		const { suggestions } = setup("home");

		expect(await suggestions()).toEqual(["office", "errands"]);
	});

	it("turns a picked suggestion into a pill and clears the typed filter", () => {
		const { input, chips, onChange, suggest } = setup("home");
		input.value = "of";

		suggest.selectSuggestion({ value: "office", display: "office", type: "context" } as never);

		expect(chips.getItems()).toEqual(["home", "office"]);
		expect(input.value).toBe("");
		expect(onChange).toHaveBeenLastCalledWith("home, office");
	});
});

describe("showing a form value in a field", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
	});

	it("replaces the pills when the value differs, and keeps them when it is the same", () => {
		const { parent, input, chips } = setup("home");
		const pill = parent.querySelector(".tn-list-chips__chip");

		syncTaskModalInputValue(input, "home");
		expect(parent.querySelector(".tn-list-chips__chip")).toBe(pill);

		syncTaskModalInputValue(input, "office, errands");
		expect(chips.getItems()).toEqual(["office", "errands"]);
	});

	it("sets the value of a plain input", () => {
		const input = document.body.createEl("input");

		syncTaskModalInputValue(input, "home");

		expect(input.value).toBe("home");
	});
});
