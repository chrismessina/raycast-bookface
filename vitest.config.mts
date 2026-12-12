// Run with `npm exec --yes --legacy-peer-deps --package=vitest@4 -- vitest run`. Plain object, no "vitest/config" import, so it
// loads without a local install; test/ and this file stay out of the Store payload.
export default {
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    environment: "node",
  },
};
