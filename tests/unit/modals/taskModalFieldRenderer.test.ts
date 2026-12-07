import type { ModalFieldConfigLike, ModalFieldsConfigLike } from "../../../src/modals/taskModalFieldConfig";
import {
	renderTaskModalField,
	renderTaskModalFieldGroups,
	type TaskModalFieldRendererMap,
} from "../../../src/modals/taskModalFieldRenderer";

function createConfig(): ModalFieldsConfigLike {
	return {
		groups: [
			{ id: "basic", order: 0 },
			{ id: "metadata", order: 1 },
			{ id: "custom", order: 2 },
		],
		fields: [
			{
				id: "title",
				fieldType: "core",
				group: "basic",
				order: 0,
				enabled: true,
				visibleInCreation: true,
				visibleInEdit: true,
			},
			{
				id: "contexts",
				fieldType: "core",
				group: "metadata",
				order: 0,
				enabled: true,
				visibleInCreation: true,
				visibleInEdit: true,
			},
			{
				id: "unknown-core",
				fieldType: "core",
				group: "metadata",
				order: 1,
				enabled: true,
				visibleInCreation: true,
				visibleInEdit: true,
			},
			{
				id: "custom-rating",
				fieldType: "user",
				group: "custom",
				order: 0,
				enabled: true,
				visibleInCreation: true,
				visibleInEdit: true,
			},
		] as unknown as ModalFieldConfigLike[],
	};
}

describe("taskModalFieldRenderer", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
		jest.clearAllMocks();
	});

	it("renders non-basic field groups through core and user renderers", () => {
		const container = document.createElement("div");
		const renderContexts = jest.fn((fieldContainer: HTMLElement) => {
			fieldContainer.createDiv({ text: "contexts" });
		});
		const renderUserField = jest.fn((fieldContainer: HTMLElement) => {
			fieldContainer.createDiv({ text: "user field" });
		});
		const fieldRenderers: Partial<TaskModalFieldRendererMap> = {
			contexts: renderContexts,
		};

		const result = renderTaskModalFieldGroups({
			container,
			config: createConfig(),
			isCreationMode: true,
			fieldRenderers,
			renderUserField,
		});

		const groupContainers = container.querySelectorAll(".task-modal__field-group");
		expect(groupContainers).toHaveLength(2);
		expect(container.textContent).toBe("contextsuser field");
		expect(renderContexts).toHaveBeenCalledWith(
			groupContainers[0].querySelector('[data-field-id="contexts"]'),
			expect.objectContaining({ id: "contexts" })
		);
		expect(renderUserField).toHaveBeenCalledWith(
			groupContainers[1].querySelector('[data-field-id="custom-rating"]'),
			expect.objectContaining({ id: "custom-rating" })
		);
		expect(result).toEqual({
			groupsRendered: 2,
			fieldsRendered: 2,
			ignoredFieldIds: ["unknown-core"],
		});
	});

	it("renders user fields assigned to Basic Information while leaving layout fields to the modal", () => {
		const container = document.createElement("div");
		const config = createConfig();
		config.fields?.push({
			id: "reviewed",
			fieldType: "user",
			group: "basic",
			order: 2,
			enabled: true,
			visibleInCreation: true,
			visibleInEdit: true,
		} as ModalFieldConfigLike);

		const renderUserField = jest.fn((fieldContainer: HTMLElement, fieldConfig) => {
			fieldContainer.createDiv({ text: fieldConfig.id });
		});

		const result = renderTaskModalFieldGroups({
			container,
			config,
			isCreationMode: false,
			fieldRenderers: {
				contexts: (fieldContainer) => fieldContainer.createDiv({ text: "contexts" }),
			},
			renderUserField,
		});

		const groupContainers = container.querySelectorAll(".task-modal__field-group");
		expect(groupContainers).toHaveLength(3);
		expect(groupContainers[0].textContent).toBe("reviewed");
		expect(renderUserField).toHaveBeenCalledWith(
			groupContainers[0].querySelector('[data-field-id="reviewed"]'),
			expect.objectContaining({ group: "basic", id: "reviewed" })
		);
		expect(renderUserField).not.toHaveBeenCalledWith(
			expect.any(HTMLElement),
			expect.objectContaining({ id: "title" })
		);
		expect(renderUserField).not.toHaveBeenCalledWith(
			expect.any(HTMLElement),
			expect.objectContaining({ id: "details" })
		);
		expect(result).toEqual({
			groupsRendered: 3,
			fieldsRendered: 3,
			ignoredFieldIds: ["unknown-core"],
		});
	});

	it("gives wide fields a full row and drops wrappers a renderer left empty", () => {
		const container = document.createElement("div");

		renderTaskModalFieldGroups({
			container,
			config: createConfig(),
			isCreationMode: true,
			fieldRenderers: {
				contexts: (fieldContainer) => fieldContainer.createDiv({ text: "contexts" }),
			},
			renderUserField: jest.fn(),
			isWideField: (field) => field.id === "contexts",
		});

		const fields = Array.from(container.querySelectorAll<HTMLElement>(".tn-task-modal__field"));
		expect(fields.map((field) => field.dataset.fieldId)).toEqual(["contexts"]);
		expect(fields[0].classList.contains("tn-task-modal__field--wide")).toBe(true);
	});

	it("honors modal visibility filtering before rendering groups", () => {
		const container = document.createElement("div");
		const config = createConfig();
		const contextsField = config.fields?.find((field) => field.id === "contexts");
		if (contextsField) {
			contextsField.visibleInEdit = false;
		}
		const renderContexts = jest.fn();

		const result = renderTaskModalFieldGroups({
			container,
			config,
			isCreationMode: false,
			fieldRenderers: { contexts: renderContexts },
			renderUserField: jest.fn(),
		});

		expect(renderContexts).not.toHaveBeenCalled();
		expect(container.querySelectorAll(".task-modal__field-group")).toHaveLength(2);
		expect(result.fieldsRendered).toBe(1);
		expect(result.ignoredFieldIds).toEqual(["unknown-core"]);
	});

	it("renders a single core or user field through the matching renderer", () => {
		const container = document.createElement("div");
		const renderContexts = jest.fn();
		const renderUserField = jest.fn();

		expect(
			renderTaskModalField({
				container,
				fieldConfig: { id: "contexts" },
				fieldRenderers: { contexts: renderContexts },
				renderUserField,
			})
		).toBe(true);
		expect(renderContexts).toHaveBeenCalledWith(container, { id: "contexts" });

		expect(
			renderTaskModalField({
				container,
				fieldConfig: { id: "custom-rating", fieldType: "user" },
				fieldRenderers: {},
				renderUserField,
			})
		).toBe(true);
		expect(renderUserField).toHaveBeenCalledWith(container, {
			id: "custom-rating",
			fieldType: "user",
		});
	});

	it("ignores unknown non-user fields", () => {
		const rendered = renderTaskModalField({
			container: document.createElement("div"),
			fieldConfig: { id: "unknown-core", fieldType: "core" },
			fieldRenderers: {},
			renderUserField: jest.fn(),
		});

		expect(rendered).toBe(false);
	});
});
