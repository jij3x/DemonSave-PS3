/**
 * Shared type-escape helpers for negative tests.
 *
 * This is the single sanctioned location for the `@type {never}` escape in
 * the test suite. `npm run lint:types` should show zero `@type {never}`
 * outside this module — test call sites use `bad()` / `setBad()` instead.
 */

/**
 * Mark a value as intentionally wrong-typed for negative tests (bad
 * arguments, bad literal property values). Returns `never`, which is
 * assignable to every type, so the value can be used anywhere the type
 * system would otherwise reject it.
 * @param {unknown} v
 * @returns {never}
 */
export function bad(v) {
  return /** @type {never} */ (v);
}

/**
 * Read arr[i] with an assertion that the element is defined, for
 * fixture/model accesses in tests (e.g. `defined(m.spells, 0).itemId`).
 *
 * noUncheckedIndexedAccess types indexed reads as `T | undefined`; routing
 * fixture accesses through this helper satisfies the checker AND fails the
 * test loudly when a fixture produces fewer elements than the test expects
 * (instead of poisoning assertions with undefined).
 *
 * @template T
 * @param {ArrayLike<T> | undefined | null} arr
 * @param {number} [i]
 * @returns {T}
 */
export function defined(arr, i = 0) {
  const v = arr?.[i];
  if (v === undefined) {
    throw new Error(
      `defined(): no element at index ${i} (array length ${arr?.length ?? 0}) — fixture setup is incomplete`,
    );
  }
  return v;
}

/**
 * Intentionally assign a wrong-typed value to an object field for
 * sanitization tests. Widens the object to a string-keyed record so the
 * assignment typechecks without per-site casts.
 * @param {unknown} model  the object to mutate
 * @param {string} key     field name to overwrite
 * @param {unknown} value  intentionally bad-typed value
 */
export function setBad(model, key, value) {
  /** @type {Record<string, unknown>} */ (model)[key] = value;
}
