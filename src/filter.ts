/** A value the delivery API can compare against. Dates are sent as ISO strings. */
export type FilterValue = string | number | boolean | Date;

const format = (value: FilterValue) =>
	value instanceof Date ? value.toISOString() : String(value);

const clause = (op: string) => (field: string, value: FilterValue) =>
	`${field}:${op}:${format(value)}`;

/**
 * Builds `filter` clauses for list calls:
 *
 * ```ts
 * client.getByType("article", {
 *   filter: [filter.has("tags", "news"), filter.gte("published_at", new Date("2026-01-01"))],
 * });
 * ```
 *
 * Relations match by the linked entry's ID. `has` works only on list fields.
 */
export const filter = {
	eq: clause("eq"),
	neq: clause("neq"),
	gt: clause("gt"),
	gte: clause("gte"),
	lt: clause("lt"),
	lte: clause("lte"),
	/** Case-insensitive "contains". */
	like: clause("like"),
	/** A list field (e.g. `tags: [String]` or a list of links) contains this whole value. */
	has: clause("has"),
	/** The field equals any of these values. */
	in: (field: string, values: readonly FilterValue[]) =>
		`${field}:in:${values.map(format).join(",")}`,
};
