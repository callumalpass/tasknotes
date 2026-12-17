export type BasesVisiblePropertyMapper = {
	mapVisibleProperties(basesPropertyIds: string[]): string[];
	basesToTaskCardProperty(basesPropertyId: string): string | null | undefined;
};

export type BuildBasesVisiblePropertiesOptions = {
	basesPropertyIds: readonly string[];
	propertyMapper: Pick<BasesVisiblePropertyMapper, "mapVisibleProperties">;
	fallbackInternalProperties: readonly string[];
	toUserProperties: (properties: readonly string[]) => string[];
	/**
	 * Internal properties the generated Bases files always put in the view
	 * order so their values load (recurrence, complete_instances,
	 * checklistProgress). Being in the order is not a request to display
	 * them: they are shown only when also selected in the default visible
	 * properties (#2855).
	 */
	essentialInternalProperties?: readonly string[];
};

export type BuildBasesVisiblePropertyLabelsOptions = {
	basesPropertyIds: readonly string[];
	propertyMapper: Pick<BasesVisiblePropertyMapper, "basesToTaskCardProperty">;
	getDisplayName: (basesPropertyId: string) => unknown;
};

export function buildBasesVisibleProperties({
	basesPropertyIds,
	propertyMapper,
	fallbackInternalProperties,
	toUserProperties,
	essentialInternalProperties,
}: BuildBasesVisiblePropertiesOptions): string[] {
	const visibleProperties = propertyMapper.mapVisibleProperties([...basesPropertyIds]);
	if (visibleProperties.length > 0) {
		if (!essentialInternalProperties?.length) {
			return visibleProperties;
		}
		const selected = new Set(toUserProperties(fallbackInternalProperties));
		const dataOnly = new Set(
			toUserProperties(essentialInternalProperties).filter(
				(property) => !selected.has(property)
			)
		);
		return visibleProperties.filter((property) => !dataOnly.has(property));
	}

	return toUserProperties(fallbackInternalProperties);
}

export function buildBasesVisiblePropertyLabels({
	basesPropertyIds,
	propertyMapper,
	getDisplayName,
}: BuildBasesVisiblePropertyLabelsOptions): Record<string, string> {
	const labels: Record<string, string> = {};

	for (const basesPropertyId of basesPropertyIds) {
		const taskCardPropertyId = propertyMapper.basesToTaskCardProperty(basesPropertyId);
		const displayName = getDisplayName(basesPropertyId);
		if (
			taskCardPropertyId &&
			typeof displayName === "string" &&
			displayName.trim() !== "" &&
			displayName !== basesPropertyId.replace(/^(note\.|task\.)/, "")
		) {
			labels[taskCardPropertyId] = displayName;
		}
	}

	return labels;
}
