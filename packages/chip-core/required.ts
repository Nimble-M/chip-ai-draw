/** Validate a required piece of an imported or freshly constructed diagram. */
export function requiredValue<T>(
    value: T | null | undefined,
    field: string,
): T {
    if (value == null) throw new Error("Missing or invalid " + field)
    return value
}

/** Reject incomplete topology before a missing lookup becomes a NaN coordinate. */
export function requiredEntry<K, V>(
    table: ReadonlyMap<K, V>,
    key: K,
    field: string,
): V {
    return requiredValue(table.get(key), field)
}
