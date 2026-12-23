/**
 * `If-None-Match` matching (RFC 9110 §13.1.2): weak comparison against any
 * entity tag in a comma-separated list, or `*`. Browser-safe.
 */
export const matchesIfNoneMatch = (header, etag) => {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const opaque = (tag) => tag.replace(/^W\//, "");
  return (header.match(/(?:W\/)?"[^"]*"/g) ?? []).some((tag) => opaque(tag) === opaque(etag));
};
