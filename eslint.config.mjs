import { registerHooks } from "node:module";

// typescript-eslint has no TypeScript 7 support yet (typescript-eslint#10940): give the linter the TS 6 API.
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(specifier === "typescript" ? "@typescript/typescript6" : specifier, context),
});

const { default: nextConfig } = await import("eslint-config-next");

/** @type {import("eslint").Linter.Config[]} */
const config = [
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/out/**",
      "**/build/**",
      "**/coverage/**",
      "**/public/**",
      "**/src/generated/**",
      "next-env.d.ts",
    ],
  },
  ...nextConfig,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
        ignoreRestSiblings: true,
      }],
    },
  },
];

export default config;