import { DependencyLagModal } from "../../../src/modals/DependencyLagModal";
import { englishText } from "../../helpers/real-i18n";

function openLagDialog(current: ConstructorParameters<typeof DependencyLagModal>[2]) {
	const onSave = jest.fn();
	const modal = new DependencyLagModal({} as never, englishText, current, onSave);
	const close = jest.spyOn(modal, "close");
	modal.open();
	const value = modal.contentEl.querySelector("input.task-dependency-gap-value") as HTMLInputElement;
	const unit = modal.contentEl.querySelector("select.task-dependency-gap-unit") as HTMLSelectElement;
	const button = (text: string) =>
		Array.from(modal.contentEl.querySelectorAll("button")).find((el) => el.textContent === text) as HTMLButtonElement;
	return { onSave, close, value, unit, button };
}

describe("dependency lag dialog", () => {
	it("starts from the stored lag", () => {
		const { value, unit } = openLagDialog({ value: 3, unit: "weeks" });

		expect(value.value).toBe("3");
		expect(unit.value).toBe("weeks");
		expect(Array.from(unit.options).map((option) => option.text)).toEqual(["days", "weeks", "hours"]);
	});

	it("starts empty, in days, when no lag is stored", () => {
		const { value, unit } = openLagDialog(null);

		expect(value.value).toBe("");
		expect(unit.value).toBe("days");
	});

	it.each([
		["2", "days", "P2D"],
		["2", "weeks", "P2W"],
		["2", "hours", "PT2H"],
		["", "days", undefined],
		["0", "days", undefined],
	])("saves an entry of '%s' %s as %s", (entry, unitValue, gap) => {
		const { onSave, close, value, unit, button } = openLagDialog(null);

		value.value = entry;
		unit.value = unitValue;
		button("Save").click();

		expect(onSave).toHaveBeenCalledWith(gap);
		expect(close).toHaveBeenCalled();
	});

	it.each(["-3", "0.5", "100001"])("keeps the dialog open, saving nothing, for an entry of '%s'", (entry) => {
		const { onSave, close, value, button } = openLagDialog({ value: 2, unit: "days" });

		value.value = entry;
		button("Save").click();

		expect(onSave).not.toHaveBeenCalled();
		expect(close).not.toHaveBeenCalled();
		expect(value.validationMessage).toBe("Enter a whole number from 0 to 100000.");
	});

	it("saves on Enter in the value field", () => {
		const { onSave, value } = openLagDialog(null);

		value.value = "5";
		value.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

		expect(onSave).toHaveBeenCalledWith("P5D");
	});

	it("saves nothing when cancelled", () => {
		const { onSave, close, value, button } = openLagDialog({ value: 1, unit: "days" });

		value.value = "9";
		button("Cancel").click();

		expect(onSave).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalled();
	});
});
