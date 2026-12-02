type SearchInputLike = {
	value: string;
};

type ObsidianSearchViewLike = {
	setQuery?: (query: string) => void;
	searchComponent?: {
		setValue?: (query: string) => void;
	};
	searchInputEl?: SearchInputLike;
	startSearch?: () => void;
};

function formatObsidianSearchToken(term: string): string {
	if (
		term.length === 0 ||
		/[\s"\\[\]():<>]/.test(term) ||
		term.startsWith("-") ||
		term.startsWith("/") ||
		term.startsWith("#") ||
		term === "OR" ||
		term.toLowerCase() === "null"
	) {
		return `"${term.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
	}
	return term;
}

/**
 * Build an Obsidian property search query (`[field:value]`), quoting and escaping
 * field names or values that contain spaces or Obsidian search syntax characters.
 */
export function buildPropertySearchQuery(field: string, value: string): string {
	return `[${formatObsidianSearchToken(field)}:${formatObsidianSearchToken(value)}]`;
}

export function applySearchQueryToView(view: unknown, query: string): boolean {
	const searchView = view as ObsidianSearchViewLike;

	if (typeof searchView.setQuery === "function") {
		searchView.setQuery(query);
		return true;
	}

	if (typeof searchView.searchComponent?.setValue === "function") {
		searchView.searchComponent.setValue(query);
		return true;
	}

	if (searchView.searchInputEl) {
		searchView.searchInputEl.value = query;
		if (typeof searchView.startSearch === "function") {
			searchView.startSearch();
		}
		return true;
	}

	return false;
}
