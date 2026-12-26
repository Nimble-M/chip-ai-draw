/** Make incomplete test data fail at its origin, before optional fields are used. */
export function fixtureValue<T>(value: T | null | undefined): T {
    if (value == null) throw Error("Expected a value in the test fixture")
    return value
}
