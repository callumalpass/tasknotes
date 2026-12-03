import type { TaskNotesMutationContext } from "./runtime-api";

export type MutationContextPathResolver = (
	paths: readonly string[]
) => TaskNotesMutationContext | undefined;

const resolversByEmitter = new WeakMap<object, MutationContextPathResolver[]>();
const explicitEventMutationContext = new WeakMap<
	object,
	TaskNotesMutationContext | undefined
>();

export function registerMutationContextResolver(
	emitter: object | null | undefined,
	resolver: MutationContextPathResolver
): void {
	if (!emitter || typeof emitter !== "object") {
		return;
	}
	const resolvers = resolversByEmitter.get(emitter) ?? [];
	if (!resolvers.includes(resolver)) {
		resolvers.push(resolver);
		resolversByEmitter.set(emitter, resolvers);
	}
}

export function unregisterMutationContextResolver(
	emitter: object | null | undefined,
	resolver: MutationContextPathResolver
): void {
	if (!emitter || typeof emitter !== "object") {
		return;
	}
	const resolvers = resolversByEmitter.get(emitter);
	if (!resolvers) {
		return;
	}
	const index = resolvers.indexOf(resolver);
	if (index >= 0) {
		resolvers.splice(index, 1);
	}
	if (resolvers.length === 0) {
		resolversByEmitter.delete(emitter);
	}
}

export function resolveMutationContextForPaths(
	emitter: object | null | undefined,
	paths: readonly string[]
): TaskNotesMutationContext | undefined {
	if (!emitter || typeof emitter !== "object") {
		return undefined;
	}
	const resolvers = resolversByEmitter.get(emitter);
	if (!resolvers || resolvers.length === 0) {
		return undefined;
	}
	for (let index = resolvers.length - 1; index >= 0; index--) {
		const context = resolvers[index](paths);
		if (context) {
			return context;
		}
	}
	return undefined;
}

export function attachEventMutationContext<T extends object>(
	payload: T,
	context: TaskNotesMutationContext | undefined
): T {
	explicitEventMutationContext.set(payload, context);
	return payload;
}

export function getExplicitEventMutationContext(payload: unknown): {
	hasContext: boolean;
	context: TaskNotesMutationContext | undefined;
} {
	if (
		!payload ||
		typeof payload !== "object" ||
		!explicitEventMutationContext.has(payload)
	) {
		return { hasContext: false, context: undefined };
	}
	return {
		hasContext: true,
		context: explicitEventMutationContext.get(payload),
	};
}
