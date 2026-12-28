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
  {
    // Application variables come from src/env, where they are typed and validated.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/env/**", "src/test-setup.ts", "src/__tests__/**", "**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "no-restricted-syntax": ["error", {
        // The bundler replaces these three at build time, so they have to stay literal.
        selector: ":not(MemberExpression[computed=false][property.name=/^(NODE_ENV|NEXT_RUNTIME|NEXT_PHASE)$/]) > MemberExpression[object.name='process'][property.name='env']",
        message: "Read application variables through @/env/server or @/env/client.",
      }, {
        selector: "Program:has(ExpressionStatement[directive='use client']) ImportDeclaration[source.value=/^@\\/(env\\/server|lib\\/auth\\/turnstile)$/]",
        message: "Client components read @/env/client. Pass single public values from the server as props.",
      }],
    },
  },
];

export default config;