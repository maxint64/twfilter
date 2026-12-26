export default [
  { ignores: ["dist/**", "node_modules/**"] },
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: {
      "no-debugger": "error",
      "no-constant-condition": "error",
      "constructor-super": "error",
      "no-dupe-keys": "error",
      "valid-typeof": "error",
    },
  },
];
