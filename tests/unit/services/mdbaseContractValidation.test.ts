import { buildTaskNotesMdbaseResources } from "@tasknotes/model/mdbase";
import {
	canonicalTaskNotesResources,
	TASKNOTES_TASK_CONTRACT_VERSION,
} from "../../../src/services/canonicalTaskNotesPack";

const bindingSchemaPath = `schemas/tasknotes.task.binding/${TASKNOTES_TASK_CONTRACT_VERSION}.schema.json`;
const bindingSchema = JSON.parse(
	canonicalTaskNotesResources.find(({ source }) => source === bindingSchemaPath)!.document
) as unknown;

const cases = {
	record: {
		valid: { status: "open", dateCreated: "2026-12-12T09:30" },
		invalid: { status: "", dateCreated: "2026-02-30T09:30" },
	},
	binding: {
		valid: buildTaskNotesMdbaseResources().type.implements[0].binding,
		invalid: { profiles: ["unknown"], title: { storage: "unknown" } },
	},
};

it.each([
	["record", "binding"],
	["binding", "record"],
] as const)("defers compilation and matches eager validation with %s used first", async (first, second) => {
	await jest.isolateModulesAsync(async () => {
		const { default: Ajv2020 } = await import("ajv/dist/2020");
		const compile = jest.spyOn(Ajv2020.prototype, "compile");
		try {
			const {
				compileRecordSchema, taskRecordSchema, validateTaskRecord, validateTaskBinding, validationIssues,
			} = await import("../../../src/services/mdbase/contractValidation");
			expect(compile).not.toHaveBeenCalled();

			const lazy = { record: validateTaskRecord, binding: validateTaskBinding };
			const eager = {
				record: compileRecordSchema(taskRecordSchema),
				binding: compileRecordSchema(bindingSchema),
			};
			compile.mockClear();

			for (const [index, kind] of [first, second].entries()) {
				const validate = lazy[kind];
				const reference = eager[kind];
				expect(validate.errors).toBe(reference.errors);
				expect(validationIssues(validate)).toEqual([]);
				for (const { data, valid } of [
					{ data: cases[kind].invalid, valid: false },
					{ data: cases[kind].valid, valid: true },
				]) {
					expect(reference(data)).toBe(valid);
					expect(validate(data)).toBe(valid);
					expect(validate.errors).toEqual(reference.errors);
					expect(validationIssues(validate)).toEqual(validationIssues(reference));
					expect(compile).toHaveBeenCalledTimes(index + 1);
				}
			}
		} finally {
			compile.mockRestore();
		}
	});
});
